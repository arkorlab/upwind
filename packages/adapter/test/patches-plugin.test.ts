import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { patchesPlugin } from '../src/patches/rolldown.ts';
import type { Patch, PatchContext } from '../src/patches/types.ts';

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

async function load(id: string) {
  const applied = vi.fn();
  const plugin = patchesPlugin([PATCH], CTX, applied);
  const hook = plugin.load;
  assert.ok(hook !== undefined && typeof hook !== 'function');
  const result = await hook.handler.call({} as never, id, { rawId: id, attributes: {} });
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

    const { result, applied } = await load(id);

    expect(result).toStrictEqual({ code: 'module.exports = {};\n// patched', moduleType: 'js' });
    expect(applied).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ patch: 'directories', file: id }),
    );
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
