import { watch } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watchRustRoutes } from '../src/rust-routes/development.ts';
import { prepareRustRoutes, RUST_ROUTE_ENTRY } from '../src/rust-routes/entries.ts';
import type { FixtureCompiler } from './fixtures/rust-compiler-output.ts';

const compiler = vi.hoisted(() => vi.fn<FixtureCompiler>());
vi.mock(import('../src/rust-routes/compiler.ts'), async () => {
  const { withCompilerOutput } = await import('./fixtures/rust-compiler-output.ts');
  return { compileRustRoute: withCompilerOutput(compiler) };
});

vi.mock(import('node:fs'), { spy: true });

describe('rust route source and dependency edits', () => {
  const extensions = ['js'];
  let project: string;
  let app: string;
  let source: string;
  let close: ReturnType<typeof watchRustRoutes> | undefined;

  beforeEach(async () => {
    compiler.mockReset();
    vi.mocked(watch).mockClear();
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    project = await mkdtemp(path.join(tmpdir(), 'upwind-rust-source-edits-'));
    app = path.join(project, 'app');
    source = path.join(app, 'route.rs');
    await mkdir(app);
    await writeFile(source, 'broken');
  });

  afterEach(async () => {
    await close?.();
    close = undefined;
    vi.restoreAllMocks();
    await rm(project, { recursive: true, force: true });
  });

  async function start(): Promise<void> {
    const scan = await prepareRustRoutes(project, extensions, true);
    close = watchRustRoutes(project, extensions, scan);
  }

  async function expectMethod(method: string): Promise<void> {
    await vi.waitFor(
      async () => {
        await expect(readFile(path.join(app, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
          `function ${method}(request, context)`,
        );
      },
      { timeout: 5000 },
    );
  }

  it('builds an exact Cargo input supplied as a symlink and follows its replacement', async () => {
    const settings = path.join(project, 'config', 'settings.json');
    await mkdir(path.dirname(settings));
    const first = path.join(project, 'first');
    const second = path.join(project, 'second');
    await writeFile(first, 'POST');
    await writeFile(second, 'PUT');
    compiler.mockImplementation(async ({ outputDir }) => {
      let method;
      try {
        method = await readFile(settings, 'utf8');
      } catch {
        throw Object.assign(new Error('missing settings'), { inputs: [settings] });
      }
      return {
        methods: [method],
        inputs: [settings],
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
      };
    });
    await start();
    await vi.waitFor(() => {
      expect(compiler).toHaveBeenCalledTimes(2);
    });
    await delay(120);
    await symlink(first, settings);
    await expectMethod('POST');
    const replacement = path.join(project, 'replacement');
    await symlink(second, replacement);
    await rename(replacement, settings);
    await expectMethod('PUT');
  }, 12_000);

  it.each(['identical bytes', 'changing bytes'])(
    'stops a failed build that rewrites a Cargo target with %s and recovers after an idle edit',
    async (contents) => {
      const target = path.join(project, 'src', 'bin', 'schema_tool.rs');
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, '// generated');
      const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      let generate = false;
      let rewrites = 0;
      compiler.mockImplementation(async ({ outputDir }) => {
        if ((await readFile(source, 'utf8')) === 'POST') {
          return {
            methods: ['POST'],
            inputs: [target],
            sourceInputs: [target],
            modulePath: path.join(outputDir, 'route.mjs'),
            wasmPath: path.join(outputDir, 'route.wasm'),
          };
        }
        if (generate) {
          rewrites += 1;
          await writeFile(
            target,
            contents === 'identical bytes' ? '// generated' : String(rewrites),
          );
        }
        throw Object.assign(new Error('missing schema'), {
          inputs: [target],
          sourceInputs: [target],
        });
      });
      await start();
      await vi.waitFor(() => {
        expect(compiler).toHaveBeenCalledTimes(2);
      });
      await delay(100);
      generate = true;
      await writeFile(source, 'start');
      await vi.waitFor(
        () => {
          expect(warn).toHaveBeenCalledWith(expect.stringContaining('OUT_DIR'));
        },
        { timeout: 10_000 },
      );
      const stopped = rewrites;
      await delay(200);

      expect(rewrites).toBe(stopped);
      expect(stopped).toBeGreaterThanOrEqual(16);
      expect(stopped).toBeLessThanOrEqual(17);
      expect(warn).toHaveBeenCalledTimes(1);

      await writeFile(source, 'POST');
      await expectMethod('POST');
    },
    15_000,
  );

  it('publishes a healthy route edited as another route exhausts its source retries', async () => {
    const target = path.join(project, 'build.rs');
    const other = path.join(app, 'other', 'route.rs');
    await mkdir(path.dirname(other));
    await writeFile(other, 'broken');
    await writeFile(target, '');
    await writeFile(source, 'GET');
    const savedSource = path.join(project, 'editor', 'saved-route');
    await mkdir(path.dirname(savedSource));
    await writeFile(savedSource, 'POST');
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    const finalAttempt = 17;
    const finishAttempt = Promise.withResolvers<undefined>();
    let armed = false;
    let rewrites = 0;
    compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
      if (sourcePath === other) {
        if (armed) {
          rewrites += 1;
          await writeFile(target, String(rewrites));
          if (rewrites === finalAttempt) await finishAttempt.promise;
          await delay(20);
        }
        throw Object.assign(new Error('rewrote build source'), {
          // The failed route also consumes the saved file, so a plain path-based refresh
          // would invoke its self-rewriting producer yet again.
          inputs: [target, source],
          sourceInputs: [target],
        });
      }
      return {
        methods: [await readFile(source, 'utf8')],
        inputs: [source],
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
      };
    });
    const initial = await prepareRustRoutes(project, extensions, true);
    // Arming before watch registration makes its first check the start of the retry sequence.
    // An edit racing that initial check could instead count as the first source retry.
    armed = true;
    close = watchRustRoutes(project, extensions, initial);
    try {
      // Wait for the failing sibling to reach its last Cargo call before saving the healthy route.
      // Its publication timeout should cover that save, independently of the preceding builds.
      await vi.waitFor(
        () => {
          expect(rewrites).toBe(finalAttempt);
        },
        { timeout: 20_000 },
      );
      // Observe the very same FSWatcher that queues the save. An independent watcher
      // could deliver its notification first and release the Cargo call too early.
      const calls = vi.mocked(watch).mock;
      const result = calls.results[calls.calls.findLastIndex(([directory]) => directory === app)];
      if (result?.type !== 'return') throw new Error('missing app directory watcher');
      const saved = vi.fn();
      result.value.on('change', saved);
      await rename(savedSource, source);
      await vi.waitFor(() => {
        expect(saved).toHaveBeenCalledWith('rename', path.basename(source));
      });
    } finally {
      finishAttempt.resolve(undefined);
    }
    await expectMethod('POST');
    await delay(200);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(rewrites).toBe(finalAttempt);
  }, 30_000);

  it('bounds a newly discovered route that rewrites itself before Cargo can publish its metadata', async () => {
    await rm(source);
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    let rewrites = 0;
    compiler.mockImplementation(async ({ outputDir }) => {
      if ((await readFile(source, 'utf8')) === 'POST') {
        return {
          methods: ['POST'],
          inputs: [source],
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
        };
      }
      rewrites += 1;
      await writeFile(source, String(rewrites));
      throw new Error('rewrote source');
    });
    await start();
    await writeFile(source, 'start');
    await vi.waitFor(
      () => {
        expect(warn, `source rewrites: ${rewrites}`).toHaveBeenCalledTimes(1);
      },
      { timeout: 10_000 },
    );
    const stopped = rewrites;
    await delay(200);

    expect(rewrites).toBe(stopped);

    await writeFile(source, 'POST');
    await expectMethod('POST');
  }, 15_000);

  it('keeps a series of successful builds responsive beyond the failed-build limit', async () => {
    const script = path.join(project, 'build.rs');
    await writeFile(script, 'GET');
    let editing = false;
    let saves = 0;
    compiler.mockImplementation(async ({ outputDir }) => {
      const method = await readFile(script, 'utf8');
      if (editing && saves < 20) {
        saves += 1;
        await writeFile(script, saves === 20 ? 'POST' : String(saves));
        await delay(10);
      }
      return {
        methods: [method === 'POST' ? 'POST' : 'GET'],
        inputs: [script],
        sourceInputs: [script],
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
      };
    });
    await start();
    await vi.waitFor(() => {
      expect(compiler).toHaveBeenCalledTimes(2);
    });
    editing = true;
    await writeFile(script, 'start');
    await expectMethod('POST');

    expect(saves).toBe(20);
  }, 12_000);

  it.each(['route.rs', 'Cargo.toml', 'custom-build.rs'])(
    'keeps the last of a series of %s saves during another route’s failing builds',
    async (filename) => {
      const saved = filename === 'route.rs' ? source : path.join(project, filename);
      await writeFile(saved, 'broken');
      const other = path.join(app, 'other', 'route.rs');
      await mkdir(path.dirname(other));
      await writeFile(other, 'broken');
      let editing = false;
      let saves = 0;
      const last = 10;
      compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
        if (sourcePath === other) {
          if (editing && saves < last) {
            saves += 1;
            // Discovery compiles app/route.rs before app/other/route.rs. This edit lands
            // after the first route has published, while the second route's Cargo call is active.
            await writeFile(saved, saves === last ? 'POST' : String(saves));
            await delay(30);
          }
          throw new Error('second route still broken');
        }
        const method = await readFile(saved, 'utf8');
        if (method !== 'POST')
          throw Object.assign(new Error('first route still broken'), {
            inputs: [saved],
            sourceInputs: [saved],
          });
        return {
          methods: [method],
          inputs: [saved],
          sourceInputs: [saved],
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
        };
      });
      await start();
      await delay(200);
      editing = true;
      await writeFile(saved, 'start');
      await expectMethod('POST');

      expect(saves).toBe(last);
    },
    12_000,
  );
});
