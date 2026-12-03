import type * as fsPromises from 'node:fs/promises';
import {
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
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
  return {
    ...fs,
    link: vi.fn(fs.link),
    // Vitest infers only the last overload of the real function it wraps.
    readFile: vi.fn(fs.readFile) as typeof fs.readFile,
    rename: vi.fn(fs.rename),
  };
});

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
    vi.mocked(link).mockReset();
    vi.mocked(readFile).mockReset();
    vi.mocked(rename).mockReset();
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

  async function competingFile(content: string) {
    const file = path.join(project, 'editor-save');
    await writeFile(file, content);
    const { dev, ino } = await stat(file, { bigint: true });
    return { file, identity: { dev, ino } };
  }

  it('keeps an editor save between wrapper validation and replacement', async () => {
    await prepare();
    await writeFile(source, 'POST');
    const authored = 'export function OPTIONS() {}';
    const editor = await competingFile(authored);
    const fs = await realFs();
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await fs.rename(editor.file, entry);
      await fs.rename(from, to);
    });

    await expect(prepare()).rejects.toThrow(/reserved|replaced|changed/u);
    await expect(readFile(entry, 'utf8')).resolves.toBe(authored);
    await expect(stat(entry, { bigint: true })).resolves.toMatchObject(editor.identity);
  });

  it('never replaces a file that claims the route name while the old wrapper is detached', async () => {
    await prepare();
    await writeFile(source, 'POST');
    const authored = 'export function OPTIONS() {}';
    const editor = await competingFile(authored);
    const fs = await realFs();
    vi.mocked(link).mockImplementationOnce(async (from, to) => {
      await fs.link(editor.file, entry);
      await fs.link(from, to);
    });

    await expect(prepare()).rejects.toThrow(/reserved|replaced|changed/u);
    await expect(readFile(entry, 'utf8')).resolves.toBe(authored);
    await expect(stat(entry, { bigint: true })).resolves.toMatchObject(editor.identity);
  });

  it('restores an open descriptor edited while publishing the new wrapper', async () => {
    await prepare();
    await writeFile(source, 'POST');
    const fs = await realFs();
    const editor = await fs.open(entry, 'r+');
    const authored = 'export function OPTIONS() {}';
    try {
      const { dev, ino } = await editor.stat({ bigint: true });
      vi.mocked(link).mockImplementationOnce(async (from, to) => {
        await editor.truncate(0);
        await editor.writeFile(authored);
        await fs.link(from, to);
      });

      await expect(prepare()).rejects.toThrow('not an unmodified generated entry');
      await expect(readFile(entry, 'utf8')).resolves.toBe(authored);
      await expect(stat(entry, { bigint: true })).resolves.toMatchObject({ dev, ino });
    } finally {
      await editor.close();
    }
  });

  it.each(['competing before link', 'competing after link', 'edited in place'] as const)(
    'preserves both edits when rollback encounters a wrapper %s',
    async (race) => {
      await prepare();
      await writeFile(source, 'POST');
      const fs = await realFs();
      const editor = await fs.open(entry, 'r+');
      const authored = 'export function OPTIONS() {}';
      const secondEdit = 'export function PUT() {}';
      try {
        const previous = await editor.stat({ bigint: true });
        let competingIdentity: { dev: bigint; ino: bigint } | undefined;
        let competingContent: string;
        vi.mocked(link).mockImplementationOnce(async (from, to) => {
          await editor.truncate(0);
          await editor.writeFile(authored);
          competingContent = await fs.readFile(from, 'utf8');
          if (race !== 'competing before link') await fs.link(from, to);
          if (race === 'edited in place') {
            competingContent = secondEdit;
            await fs.writeFile(to, competingContent);
          } else {
            const competing = await competingFile(competingContent);
            await fs.rename(competing.file, to);
          }
          competingIdentity = await fs.stat(to, { bigint: true });
          if (race === 'competing before link') await fs.link(from, to);
        });

        await expect(prepare()).rejects.toThrow('preserved the displaced entry');
        await expect(readFile(entry, 'utf8')).resolves.toBe(competingContent!);
        await expect(stat(entry, { bigint: true })).resolves.toMatchObject({
          dev: competingIdentity!.dev,
          ino: competingIdentity!.ino,
        });

        const directory = path.dirname(entry);
        const recovery = (await readdir(directory)).filter((name) =>
          name.startsWith('_upwind-recovery-'),
        );

        expect(recovery).toHaveLength(1);

        const preserved = path.join(directory, recovery[0]!);

        await expect(readFile(preserved, 'utf8')).resolves.toBe(authored);
        await expect(stat(preserved, { bigint: true })).resolves.toMatchObject({
          dev: previous.dev,
          ino: previous.ino,
        });
      } finally {
        await editor.close();
      }
    },
  );

  it('rediscovers a restored source without removing its byte-identical new wrapper', async () => {
    await prepare();
    await rm(source);
    const bytes = await readFile(entry, 'utf8');
    const newer = await competingFile(bytes);
    const fs = await realFs();
    let installed = false;
    async function restoreRoute() {
      if (installed) return;
      installed = true;
      await writeFile(source, 'GET');
      await fs.rename(newer.file, entry);
    }
    // An old path-based read could capture the old bytes and then stat the new inode.
    // A handle pins the snapshot. Race its first detach after that snapshot instead.
    vi.mocked(readFile).mockImplementation(async (file, options) => {
      const value = await fs.readFile(file, options);
      if (file === entry) await restoreRoute();
      return value;
    });
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await restoreRoute();
      await fs.rename(from, to);
    });
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual(['/route']);
    await expect(stat(entry, { bigint: true })).resolves.toMatchObject(newer.identity);
    await expect(readRustSourcePages(project)).resolves.toStrictEqual(new Set(['/route']));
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

  const content = 'export default function Page() {return null}';
  async function replaceWithDirectory() {
    await rm(entry);
    await mkdir(entry);
    await writeFile(path.join(entry, 'page.js'), content);
  }

  async function expectOriginalDirectory() {
    await expect(readFile(path.join(entry, 'page.js'), 'utf8')).resolves.toBe(content);
    await expect(readdir(path.dirname(entry))).resolves.toStrictEqual([RUST_ROUTE_ENTRY]);
    await expect(readRustSourcePages(project)).resolves.toStrictEqual(new Set());
  }

  it('keeps a directory that replaced a wrapper before discovery', async () => {
    await prepare();
    await rm(source);
    await replaceWithDirectory();
    const scan = await prepare();

    expect(scan.sourcePages).toStrictEqual([]);

    await expectOriginalDirectory();
  });

  it.skipIf(process.platform === 'win32')(
    'keeps a directory in place when POSIX rename refuses to replace a reserved file',
    async () => {
      const fs = await realFs();
      await prepare();
      await rm(source);
      vi.mocked(rename).mockImplementationOnce(async (file, detached) => {
        await replaceWithDirectory();
        await fs.rename(file, detached);
      });
      const scan = await prepare();

      expect(scan.sourcePages).toStrictEqual([]);

      await expectOriginalDirectory();
    },
  );

  async function allowDirectoryRename(installReplacement?: () => Promise<void>) {
    const fs = await realFs();
    await prepare();
    await rm(source);
    const original = path.join(project, 'incoming-directory');
    await mkdir(original);
    await writeFile(path.join(original, 'page.js'), content);
    const { dev, ino } = await stat(original, { bigint: true });
    vi.mocked(rename).mockImplementationOnce(async (file, detached) => {
      await rm(entry);
      await fs.rename(original, entry);
      // Win32 allows a directory to replace the reserved file. Reproduce this on POSIX too.
      await rm(detached);
      await fs.rename(file, detached);
      await installReplacement?.();
    });
    return { dev, ino };
  }

  it('restores access to the exact directory on a filesystem that moves it over a file', async () => {
    const original = await allowDirectoryRename();

    await expect(prepare()).rejects.toThrow('remove the recovery junction');
    await expect(stat(entry, { bigint: true })).resolves.toMatchObject(original);
    await expect(readFile(path.join(entry, 'page.js'), 'utf8')).resolves.toBe(content);
  });

  it('retains both versions if a third writer occupies the displaced directory name', async () => {
    const latest = 'export function POST() {}';
    await allowDirectoryRename(() => writeFile(entry, latest));

    await expect(prepare()).rejects.toThrow('Check');
    await expect(readFile(entry, 'utf8')).resolves.toBe(latest);

    const parent = path.dirname(entry);
    const siblings = await readdir(parent);
    const preserved = siblings.find((name) => name.startsWith('_upwind-recovery-'));

    expect(preserved).toBeDefined();

    const page = path.join(parent, preserved!, 'page.js');

    await expect(readFile(page, 'utf8')).resolves.toBe(content);
  });
});
