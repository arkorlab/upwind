import type * as fsPromises from 'node:fs/promises';
import { link, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  prepareRustRoutes,
  readRustSourcePages,
  RUST_ROUTE_ENTRY,
} from '../src/rust-routes/entries.ts';

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const fs = await importOriginal();
  return { ...fs, link: vi.fn(fs.link), rename: vi.fn(fs.rename) };
});

vi.mock(import('../src/rust-routes/compiler.ts'), () => {
  return {
    compileRustRoute: async ({ sourcePath, outputDir }) => {
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [await readFile(sourcePath, 'utf8')],
        inputs: [sourcePath],
      };
    },
  };
});

const realFs = () => vi.importActual<typeof fsPromises>('node:fs/promises');

describe('rust wrapper publication', () => {
  let project: string;
  let source: string;
  let entry: string;
  const prepare = () => prepareRustRoutes(project, ['js'], false);

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-rust-publication-'));
    const app = path.join(project, 'app');
    await mkdir(app);
    source = path.join(app, 'route.rs');
    entry = path.join(app, RUST_ROUTE_ENTRY);
    await writeFile(source, 'GET');
  });

  afterEach(async () => {
    vi.mocked(link).mockClear();
    vi.mocked(rename).mockClear();
    await rm(project, { recursive: true, force: true });
  });

  it('removes only its stale wrapper when the source disappears during its first link', async () => {
    const fs = await realFs();
    vi.mocked(link).mockImplementationOnce(async (temporary, file) => {
      await fs.link(temporary, file);
      await rm(source);
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual([]);
    await expect(stat(entry)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readRustSourcePages(project)).resolves.toStrictEqual(new Set());
  });

  it('compiles the latest source after a replacement races its atomic rename', async () => {
    await prepare();
    await writeFile(source, 'POST');
    const fs = await realFs();
    vi.mocked(rename).mockImplementationOnce(async (temporary, file) => {
      await fs.rename(temporary, file);
      await writeFile(source, 'PATCH');
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual(['/route']);

    const wrapper = await readFile(entry, 'utf8');

    expect(wrapper).toContain('export async function PATCH(');
    expect(wrapper).not.toContain('export async function POST(');
  });

  it.each(['authored', 'another generated inode'])(
    'preserves a replacement from %s',
    async (kind) => {
      const fs = await realFs();
      let replacement = '';
      vi.mocked(link).mockImplementationOnce(async (temporary, file) => {
        await fs.link(temporary, file);
        await rm(source);
        replacement =
          kind === 'authored' ? 'export function POST() {}' : await readFile(file, 'utf8');
        const sibling = path.join(project, 'replacement');
        await writeFile(sibling, replacement);
        await fs.rename(sibling, file);
      });

      await expect(prepare()).rejects.toThrow(/reserved|replaced/u);
      await expect(readFile(entry, 'utf8')).resolves.toBe(replacement);
    },
  );

  it('restores a file authored while cleanup is claiming the stale route name', async () => {
    const fs = await realFs();
    vi.mocked(link).mockImplementationOnce(async (temporary, file) => {
      await fs.link(temporary, file);
      await rm(source);
    });
    const authored = 'export function OPTIONS() {}';
    vi.mocked(rename).mockImplementationOnce(async (file, detached) => {
      const sibling = path.join(project, 'authored');
      await writeFile(sibling, authored);
      await fs.rename(sibling, file);
      await fs.rename(file, detached);
    });

    await expect(prepare()).rejects.toThrow('replaced');
    await expect(readFile(entry, 'utf8')).resolves.toBe(authored);
  });
});
