import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watchRustRoutes } from '../src/rust-routes/development.ts';
import {
  prepareRustRoutes,
  RUST_ROUTE_ENTRY,
  RUST_ROUTES_DIR,
} from '../src/rust-routes/entries.ts';
import { collectDependencyDirectories } from '../src/rust-routes/watch-paths.ts';

vi.mock(import('../src/rust-routes/compiler.ts'), async () => {
  const { withCompilerOutput } = await import('./fixtures/rust-compiler-output.ts');
  return {
    compileRustRoute: withCompilerOutput(async ({ outputDir, sourcePath }) => {
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [await readFile(sourcePath, 'utf8')],
        inputs: [sourcePath],
      };
    }),
  };
});
vi.mock(import('../src/rust-routes/watch-paths.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    collectDependencyDirectories: vi.fn(original.collectDependencyDirectories),
  };
});

const execute = promisify(execFile);
const extensions = ['js', 'ts'];
const entriesModule = new URL('../src/rust-routes/entries.ts', import.meta.url).href;

describe('rust route ownership across preparations', () => {
  let project: string;
  let app: string;

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-concurrent-rust-'));
    app = path.join(project, 'app');
    await mkdir(app);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(project, { recursive: true, force: true });
  });

  async function source(segment: string): Promise<string> {
    const dir = path.join(app, segment);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'route.rs'), 'GET');
    return dir;
  }

  it('refreshes a healthy route and restores its sibling after a dev route conflict', async () => {
    const collision = await source('a-conflict');
    const healthy = await source('z-healthy');
    const js = path.join(collision, 'route.ts');
    await writeFile(js, 'export function GET() {}');
    const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const scan = await prepareRustRoutes(project, extensions, true);
    const close = watchRustRoutes(project, extensions, scan);
    try {
      expect(scan.sourcePages).toStrictEqual(['/z-healthy/route']);

      const conflicts = report.mock.calls.filter(
        ([, error]) => error instanceof Error && error.message.includes('conflicts with route.ts'),
      );

      expect(conflicts).not.toHaveLength(0);
      await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow(
        'conflicts with route.ts',
      );

      await writeFile(path.join(healthy, 'route.rs'), 'POST');
      await vi.waitFor(async () => {
        await expect(readFile(path.join(healthy, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
          'function POST(',
        );
      });

      await rm(js);
      await vi.waitFor(async () => {
        await expect(readFile(path.join(collision, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
          'function GET(',
        );
      });
    } finally {
      await close();
    }
  });

  it('keeps ownership current when an older dev scan finishes after an independent build', async () => {
    const route = await source('example');
    const published = Promise.withResolvers<undefined>();
    const resume = Promise.withResolvers<undefined>();
    vi.mocked(collectDependencyDirectories).mockImplementationOnce(async () => {
      published.resolve(undefined);
      await resume.promise;
    });
    const old = prepareRustRoutes(project, extensions, true);
    try {
      await published.promise;
      await rm(path.join(route, 'route.rs'));
      // A separate Node process retires the wrapper while the dev process still holds its old list.
      await execute(process.execPath, [
        '--input-type=module',
        '-e',
        'const { prepareRustRoutes } = await import(process.argv[1]); await prepareRustRoutes(process.argv[2], ["js","ts"], false);',
        entriesModule,
        project,
      ]);
    } finally {
      resume.resolve(undefined);
      await old;
    }

    await expect(lstat(path.join(route, RUST_ROUTE_ENTRY))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(lstat(path.join(project, RUST_ROUTES_DIR, 'entries.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('ignores a legacy manifest and excludes custom output directories and conflicted wrappers', async () => {
    const route = await source('%5Fitem');
    const dist = await source('build');
    await prepareRustRoutes(project, extensions, false);
    await writeFile(path.join(project, RUST_ROUTES_DIR, 'entries.json'), '["/obsolete/route"]');

    const scan = await prepareRustRoutes(project, extensions, false, { distDir: dist });

    expect(scan.sourcePages).toStrictEqual(['/_item/route']);

    await rm(path.join(project, RUST_ROUTES_DIR), { recursive: true });
    const rebuilt = await prepareRustRoutes(project, extensions, false, { distDir: dist });

    expect(rebuilt.sourcePages).toStrictEqual(scan.sourcePages);

    const conflict = path.join(route, 'page.custom');
    await writeFile(conflict, 'export default () => null');

    await expect(
      prepareRustRoutes(project, [...extensions, 'custom'], false, { distDir: dist }),
    ).rejects.toThrow('conflicts with page.custom');
  });
});
