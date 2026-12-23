import { existsSync, watch } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureRustRoutes, watchRustRoutes } from '../src/rust-routes/development.ts';
import {
  prepareRustRoutes,
  RUST_ROUTE_ENTRY,
  RUST_ROUTE_EXTENSION,
} from '../src/rust-routes/entries.ts';
import type { FixtureCompiler } from './fixtures/rust-compiler-output.ts';

const compiler = vi.hoisted(() => vi.fn<FixtureCompiler>());
vi.mock(import('../src/rust-routes/compiler.ts'), async () => {
  const { withCompilerOutput } = await import('./fixtures/rust-compiler-output.ts');
  return { compileRustRoute: withCompilerOutput(compiler) };
});
vi.mock(import('node:fs'), { spy: true });

async function output(sourcePath: string, outputDir: string) {
  return {
    methods: [await readFile(sourcePath, 'utf8')],
    inputs: [sourcePath],
    modulePath: path.join(outputDir, 'route.mjs'),
    wasmPath: path.join(outputDir, 'route.wasm'),
  };
}

describe('rust App Router directory discovery', () => {
  const extensions = ['js'];
  let project: string;
  let close: ReturnType<typeof watchRustRoutes> | undefined;

  beforeEach(async () => {
    vi.mocked(watch).mockClear();
    compiler.mockReset();
    project = await mkdtemp(path.join(tmpdir(), 'upwind-rust-app-discovery-'));
  });

  afterEach(async () => {
    await close?.();
    close = undefined;
    vi.restoreAllMocks();
    await rm(project, { recursive: true, force: true });
  });

  it.each(['app', 'src/app'])(
    'registers and discovers the first %s in a Pages Router project',
    async (appDir) => {
      await mkdir(path.join(project, 'pages'));
      await writeFile(path.join(project, 'pages', 'index.js'), 'export default () => null');
      compiler.mockImplementation(async ({ sourcePath, outputDir }) =>
        output(sourcePath, outputDir),
      );
      const config = { pageExtensions: extensions };
      await configureRustRoutes(config, 'phase-production-build', project);

      expect(config.pageExtensions).toStrictEqual(['js']);

      await configureRustRoutes(config, 'phase-development-server', project);
      try {
        expect(config.pageExtensions).toStrictEqual(['js', RUST_ROUTE_EXTENSION]);

        const route = path.join(project, appDir, 'api');
        await mkdir(route, { recursive: true });
        await writeFile(path.join(route, 'route.rs'), 'GET');
        await vi.waitFor(
          async () => {
            await expect(readFile(path.join(route, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
              'function GET(',
            );
          },
          { timeout: 5000 },
        );
      } finally {
        // Replacing the configured session disposes its watchers.
        close = watchRustRoutes(
          project,
          extensions,
          await prepareRustRoutes(project, extensions, true),
        );
      }
    },
  );

  it.each(['added', 'retired'])(
    'discovers a route %s while a failed build reaches its retry cap',
    async (operation) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      const app = path.join(project, 'app');
      const staged = path.join(project, 'staged');
      await mkdir(staged);
      await writeFile(path.join(staged, 'route.rs'), 'POST');
      const old = path.join(app, 'old');
      await mkdir(old, { recursive: true });
      await writeFile(path.join(old, 'route.rs'), 'PUT');
      const broken = path.join(app, 'z-broken', 'route.rs');
      await mkdir(path.dirname(broken));
      await writeFile(broken, 'broken');
      const build = path.join(project, 'build.rs');
      await writeFile(build, '');
      const last = 17;
      const finish = Promise.withResolvers<undefined>();
      let armed = false;
      let attempts = 0;
      compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
        if (sourcePath !== broken) return output(sourcePath, outputDir);
        if (armed) {
          attempts += 1;
          await writeFile(build, String(attempts));
          if (attempts === last) await finish.promise;
        }
        throw Object.assign(new Error('self-rewriting source'), {
          inputs: [build],
          sourceInputs: [build],
        });
      });
      const scan = await prepareRustRoutes(project, extensions, true);
      armed = true;
      close = watchRustRoutes(project, extensions, scan);
      const destination = path.join(app, 'added');
      try {
        await vi.waitFor(
          () => {
            expect(attempts).toBe(last);
          },
          { timeout: 20_000 },
        );
        const calls = vi.mocked(watch).mock;
        const installed = calls.results[calls.calls.findLastIndex(([dir]) => dir === app)];
        if (installed?.type !== 'return') throw new Error('missing app watcher');
        const seen = new Set<string>();
        installed.value.on('change', (_event, name) => seen.add(String(name)));
        const [from, to] =
          operation === 'added' ? [staged, destination] : [old, path.join(project, 'retired')];
        await rename(from, to);
        await vi.waitFor(() => {
          expect(seen.has(operation === 'added' ? 'added' : 'old')).toBe(true);
        });
      } finally {
        finish.resolve(undefined);
      }
      await vi.waitFor(
        () => {
          const published = ['added', 'old', 'z-broken'].filter((name) =>
            existsSync(path.join(app, name, RUST_ROUTE_ENTRY)),
          );

          expect(published).toStrictEqual(
            operation === 'added' ? ['added', 'old', 'z-broken'] : ['z-broken'],
          );
          expect(warn).toHaveBeenCalledTimes(1);
        },
        { timeout: 5000 },
      );

      expect(attempts).toBe(last);
    },
    30_000,
  );
});
