import type * as fsPromises from 'node:fs/promises';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareRustRoutes, RUST_ROUTE_ENTRY } from '../src/rust-routes/entries.ts';

vi.mock(import('node:fs/promises'), { spy: true });
vi.mock(import('../src/rust-routes/compiler.ts'), () => {
  return {
    compileRustRoute: async ({ sourcePath, outputDir }) => {
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        inventory: { directories: [], files: ['route.mjs'] },
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [await readFile(sourcePath, 'utf8')],
        inputs: [sourcePath],
      };
    },
  };
});

const realFs = () => vi.importActual<typeof fsPromises>('node:fs/promises');

describe('rust route rediscovery', () => {
  let project: string;
  let app: string;
  let route: string;
  let source: string;
  let entry: string;
  const prepare = () => prepareRustRoutes(project, ['js'], false);

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-rescan-'));
    app = path.join(project, 'app');
    route = path.join(app, 'example');
    source = path.join(route, 'route.rs');
    entry = path.join(route, RUST_ROUTE_ENTRY);
    await mkdir(route, { recursive: true });
    await writeFile(source, 'GET');
  });

  afterEach(async () => {
    vi.mocked(lstat).mockReset();
    vi.mocked(readdir).mockReset();
    vi.mocked(rename).mockReset();
    await rm(project, { recursive: true, force: true });
  });

  it('skips a directory replaced by a link after its parent listing', async () => {
    const fs = await realFs();
    const outside = path.join(project, 'outside-app');
    await mkdir(outside);
    await writeFile(path.join(outside, 'route.rs'), 'POST');
    vi.mocked(readdir).mockImplementationOnce(async (directory, options) => {
      const listed = await fs.readdir(directory, options);
      await fs.rename(route, path.join(project, 'moved'));
      await symlink(outside, route, 'junction');
      return listed;
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual([]);
    expect([...scan.directories]).toStrictEqual([app]);
    await expect(readdir(outside)).resolves.toStrictEqual(['route.rs']);
  });

  it('cleans up an unchanged wrapper when the source disappears before publication', async () => {
    await prepare();
    const fs = await realFs();
    let observations = 0;
    vi.mocked(lstat).mockImplementation(async (file, options) => {
      const snapshot = await fs.lstat(file, options);
      if (file === source) {
        observations += 1;
        if (observations === 2) await rm(source);
      }
      return snapshot;
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual([]);
    await expect(lstat(entry)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reuses the existing wrapper when its source returns before cleanup', async () => {
    await prepare();
    const fs = await realFs();
    const original = await lstat(entry, { bigint: true });
    await rm(source);
    vi.mocked(readdir).mockImplementation(async (directory, options) => {
      const listed = await fs.readdir(directory, options);
      if (directory === route) await writeFile(source, 'GET');
      return listed;
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual(['/example/route']);
    await expect(lstat(entry, { bigint: true })).resolves.toMatchObject({
      dev: original.dev,
      ino: original.ino,
    });
  });

  it('rebuilds a route restored while its old wrapper is detached', async () => {
    await prepare();
    const fs = await realFs();
    await rm(source);
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await writeFile(source, 'GET');
      await fs.rename(from, to);
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual(['/example/route']);
    await expect(readFile(entry, 'utf8')).resolves.toContain('function GET(');
  });
});
