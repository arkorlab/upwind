import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { compileRustRoute } from '../src/rust-routes/compiler.ts';
import { prepareRustRoutes } from '../src/rust-routes/entries.ts';
import { completeGeneration, publishGeneration } from '../src/rust-routes/generation.ts';

const snippet = 'snippets/glue/nested.js';
const files = new Map([
  ['bindings.js', 'import "./snippets/glue/nested.js";'],
  ['bindings_bg.wasm', 'wasm'],
  ['route.mjs', 'export * from "./bindings.js";'],
  [snippet, 'export const value = 1;'],
]);

async function stage(output: string): Promise<string> {
  await mkdir(output, { recursive: true });
  const staging = await mkdtemp(path.join(output, 'bindgen-'));
  await mkdir(path.join(staging, path.dirname(snippet)), { recursive: true });
  for (const [name, content] of files) await writeFile(path.join(staging, name), content);
  return staging;
}

vi.mock(import('../src/rust-routes/compiler.ts'), () => {
  return {
    compileRustRoute: vi.fn<typeof compileRustRoute>(async ({ sourcePath, outputDir }) => {
      const staging = await stage(outputDir);
      const { directory, inventory } = await publishGeneration(staging, outputDir);
      return {
        modulePath: path.join(directory, 'route.mjs'),
        wasmPath: path.join(directory, 'bindings_bg.wasm'),
        inventory,
        methods: ['GET'],
        inputs: [sourcePath],
      };
    }),
  };
});

describe('rust route generations', () => {
  let project: string;

  beforeEach(async () => {
    const temp = await realpath(tmpdir());
    project = await mkdtemp(path.join(temp, 'upwind-generation-'));
    vi.mocked(compileRustRoute).mockClear();
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('reuses an intact route and recompiles when only a dependency of its module is missing', async () => {
    const app = path.join(project, 'app');
    const source = path.join(app, 'route.rs');
    await mkdir(app);
    await writeFile(source, '');
    const previous = await prepareRustRoutes(project, ['js'], true);
    const refresh = { previous, changedPaths: new Set<string>() };
    const module = previous.entries.get(source)!.modulePath!;
    const bindings = path.join(path.dirname(module), 'bindings.js');
    await prepareRustRoutes(project, ['js'], true, { refresh });

    expect(compileRustRoute).toHaveBeenCalledTimes(1);

    await rm(bindings);
    const repaired = await prepareRustRoutes(project, ['js'], true, { refresh });

    expect(compileRustRoute).toHaveBeenCalledTimes(2);
    expect(repaired.entries.get(source)?.modulePath).toBe(module);
    await expect(readFile(bindings, 'utf8')).resolves.toBe(files.get('bindings.js'));
  });

  it('repairs missing nested and top-level outputs during two colliding publishes', async () => {
    const { directory, inventory } = await publishGeneration(await stage(project), project);
    const module = path.join(directory, 'route.mjs');
    const before = await lstat(module, { bigint: true });
    await rm(path.join(directory, 'snippets'), { recursive: true });
    await rm(path.join(directory, 'bindings_bg.wasm'));

    await expect(completeGeneration(directory, inventory)).resolves.toBe(false);

    const staging = await Promise.all([stage(project), stage(project)]);
    const published = await Promise.all(staging.map((dir) => publishGeneration(dir, project)));

    expect(published.map((item) => item.directory)).toStrictEqual([directory, directory]);
    await expect(completeGeneration(directory, inventory)).resolves.toBe(true);
    await expect(readFile(path.join(directory, snippet), 'utf8')).resolves.toBe(files.get(snippet));
    await expect(readFile(path.join(directory, 'bindings_bg.wasm'), 'utf8')).resolves.toBe('wasm');
    await expect(lstat(module, { bigint: true })).resolves.toMatchObject({
      ino: before.ino,
      mtimeNs: before.mtimeNs,
    });
  });

  it('rejects a redirected snippet directory when inspecting or repairing a generation', async () => {
    const { directory, inventory } = await publishGeneration(await stage(project), project);
    const redirect = path.join(project, 'other');
    const nested = path.join(directory, 'snippets', 'glue');
    await mkdir(redirect);
    await rm(nested, { recursive: true });
    await symlink(redirect, nested, 'dir');

    await expect(completeGeneration(directory, inventory)).resolves.toBe(false);

    const staging = await stage(project);

    await expect(publishGeneration(staging, project)).rejects.toMatchObject({ code: 'EEXIST' });
    await expect(lstat(path.join(redirect, 'nested.js'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
