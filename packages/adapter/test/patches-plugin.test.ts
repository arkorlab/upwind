import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { patchesPlugin } from '../src/patches/rolldown.ts';
import { type Patch, type PatchContext, targets } from '../src/patches/types.ts';

const CTX: PatchContext = {
  projectDir: '/workspace/apps/web',
  distDir: '/workspace/apps/web/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

/** A patch whose target names directories, as most of the adapter's do. */
const PATCH: Patch = {
  name: 'directories',
  target: /\/next\/dist\/server\/load-manifest\.external\.js$/u,
  reaches: ['module'],
  apply: (source) => ({ contents: `${source}\n// patched`, edits: 1, notes: [] }),
};

async function load(id: string, patch: Patch = PATCH) {
  const applied = vi.fn();
  const plugin = patchesPlugin([patch], CTX, applied);
  const hook = plugin.load;
  assert.ok(hook !== undefined && typeof hook !== 'function');
  const result = await hook.handler.call({} as never, id, {
    rawId: id,
    attributes: {},
    phase: 'evaluation',
  });
  return { result, applied };
}

describe('patchesPlugin', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'upwind-patches-plugin-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('patches a file whose id uses `/` separators', async () => {
    const id = path.posix.join(
      root.replaceAll('\\', '/'),
      'node_modules/next/dist/server/load-manifest.external.js',
    );
    await mkdir(path.dirname(id), { recursive: true });
    await writeFile(id, 'module.exports = {};');

    const { result, applied } = await load(id);

    expect(result).toStrictEqual({ code: 'module.exports = {};\n// patched', moduleType: 'js' });
    expect(applied).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ patch: 'directories', file: id }),
    );
  });

  it('patches the same file when a Windows build gives its id with `\\` separators', async () => {
    // Rolldown hands `load` the id as the platform writes it; the targets name directories with
    // `/`. On Windows this id names the file in its directories; elsewhere it names one file in
    // `root` whose name holds the `\`s, which the plugin has to read the same way.
    const id = `${root}${path.sep}${['node_modules', 'next', 'dist', 'server', 'load-manifest.external.js'].join('\\')}`;
    await mkdir(path.dirname(id), { recursive: true });
    await writeFile(id, 'module.exports = {};');
    const handed: string[] = [];

    const { result, applied } = await load(id, {
      ...PATCH,
      matchesFile: (file) => {
        handed.push(file);
        return true;
      },
      apply: (source, file, ctx) => {
        handed.push(file);
        return PATCH.apply(source, file, ctx);
      },
    });

    expect(result).toStrictEqual({ code: 'module.exports = {};\n// patched', moduleType: 'js' });
    expect(applied).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ patch: 'directories', file: id }),
    );
    // Only the target reads the id with `/`: `matchesFile` and `apply` are handed it as it came.
    expect(handed).toStrictEqual([id, id]);
  });

  it('leaves a file no target names unpatched', async () => {
    const id = path.join(root, 'node_modules', 'next', 'dist', 'server', 'other.js');
    await mkdir(path.dirname(id), { recursive: true });
    await writeFile(id, 'module.exports = {};');

    const { result, applied } = await load(id);

    expect(result).toBeNull();
    expect(applied).not.toHaveBeenCalled();
  });
});

describe('targets', () => {
  it.each([
    '/app/node_modules/next/dist/server/load-manifest.external.js',
    String.raw`C:\app\node_modules\next\dist\server\load-manifest.external.js`,
  ])('reads %s as the target names it', (file) => {
    expect(targets(PATCH, file)).toBe(true);
  });

  it('claims no file the target does not name, whatever its separators', () => {
    expect(targets(PATCH, String.raw`C:\app\node_modules\next\dist\server\other.js`)).toBe(false);
  });
});
