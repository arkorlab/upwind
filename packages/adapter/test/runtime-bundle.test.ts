import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { InputOptions } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bundleRuntimeModule } from '../src/runtime-bundle.ts';

/** How often Rolldown has read a runtime's modules: once for each bundle made of them. */
const passes = vi.hoisted(() => ({ count: 0 }));

vi.mock(import('rolldown'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    rolldown: (options: InputOptions) => {
      const counting = {
        name: 'test-count',
        buildStart() {
          passes.count += 1;
        },
      };
      return original.rolldown({ ...options, plugins: [options.plugins, counting] });
    },
  };
});

const NAMED = `
const everyoneIsGreetedAs = 'hello';
export default function greet(whoIsGreeted) {
  return everyoneIsGreetedAs + ' ' + whoIsGreeted;
}
`;

/** Renamed, `key` in the pattern is the `key` of the block, read before it is initialized. */
const RENAMED_WRONGLY = `
export default function read(thrown) {
  const key = 'message';
  try {
    throw thrown;
  } catch ({ [key]: value }) {
    let key = value + '!';
    return key;
  }
}
`;

/** The same where nothing reaches it, as a branch for development is written. */
const RENAMED_WRONGLY_UNREACHED = `
import { MODE } from './mode.mjs';
export default function read(whatWasThrown) {
  if (MODE !== 'production') {
    const key = 'message';
    try {
      throw whatWasThrown;
    } catch ({ [key]: value }) {
      let key = value + '!';
      return key;
    }
  }
  return 'as in ' + MODE;
}
`;

describe('the module of a runtime', () => {
  let dir: string;
  let outFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-runtime-bundle-'));
    outFile = path.join(dir, 'index.mjs');
    passes.count = 0;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function bundle(source: string): Promise<string> {
    const entry = path.join(dir, 'entry.mjs');
    await writeFile(entry, source);
    await bundleRuntimeModule({
      entry,
      outFile,
      moduleName: 'index.mjs',
      kind: 'app',
      name: 'app',
      workflowSdk: false,
      modules: { app: 'app.cjs', edge: 'edge.cjs' },
      edge: false,
      cacheHostModule: undefined,
    });
    return readFile(outFile, 'utf8');
  }

  async function run(argument: unknown): Promise<unknown> {
    const module = (await import(pathToFileURL(outFile).href)) as {
      default: (argument: unknown) => unknown;
    };
    return module.default(argument);
  }

  it('carries the edge header matcher only where Pages handlers need it', async () => {
    const input = {
      entry: fileURLToPath(import.meta.resolve('@stayingupwind/runtime/function')),
      outFile,
      moduleName: 'index.mjs',
      kind: 'app',
      name: 'app',
      workflowSdk: false,
      modules: { app: 'app.cjs', edge: 'edge.cjs' },
      edge: false,
      cacheHostModule: undefined,
      distDir: dir,
    };
    await bundleRuntimeModule({ ...input, edgePagesHeaders: true });

    await expect(readFile(outFile, 'utf8')).resolves.toContain('judgedHeaderRulesOf');

    await bundleRuntimeModule({ ...input, edgePagesHeaders: false });

    await expect(readFile(outFile, 'utf8')).resolves.not.toContain('judgedHeaderRulesOf');
  }, 120_000);

  it('is made in one pass, with its variables renamed and its functions not', async () => {
    const code = await bundle(NAMED);

    expect(code).not.toMatch(/everyoneIsGreetedAs|whoIsGreeted/u);
    expect(code).toContain('function greet(');
    await expect(run('you')).resolves.toBe('hello you');
    // Made twice, it kept every build of every application waiting.
    expect(passes.count).toBe(1);
  });

  it('keeps the names of one the mangler would rename wrongly', async () => {
    const code = await bundle(RENAMED_WRONGLY);

    expect(code).toContain('thrown');
    await expect(run(new Error('read'))).resolves.toBe('read!');
  });

  it('is renamed all the same where nothing reaches what would be renamed wrongly', async () => {
    await writeFile(path.join(dir, 'mode.mjs'), "export const MODE = 'production';\n");
    const code = await bundle(RENAMED_WRONGLY_UNREACHED);

    expect(code).not.toMatch(/catch|whatWasThrown/u);
    await expect(run(new Error('read'))).resolves.toBe('as in production');
  });

  it('is not written where it imports what is not there', async () => {
    await expect(bundle("export { missing as default } from 'no-such-package';")).rejects.toThrow(
      /^@stayingupwind\/adapter: the runtime imports what it cannot resolve\n.*no-such-package/u,
    );
    expect(existsSync(outFile)).toBe(false);
  });
});
