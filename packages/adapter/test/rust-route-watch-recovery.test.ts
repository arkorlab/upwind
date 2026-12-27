import { existsSync, type FSWatcher, watch } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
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

describe('rust route input watches', () => {
  let project: string;
  let app: string;
  let source: string;
  let input: string;
  let close: ReturnType<typeof watchRustRoutes> | undefined;
  const extensions = ['js'];

  beforeEach(async () => {
    vi.mocked(watch).mockClear();
    project = await mkdtemp(path.join(tmpdir(), 'upwind-watch-recovery-'));
    app = path.join(project, 'app');
    source = path.join(app, 'route.rs');
    input = path.join(project, 'shared', 'message');
    for (const file of [source, input]) {
      await mkdir(path.dirname(file));
      await writeFile(file, 'GET');
    }
    compiler.mockReset().mockImplementation(async ({ outputDir }) => {
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [await readFile(input, 'utf8')],
        inputs: [input],
      };
    });
  });

  afterEach(async () => {
    await close?.();
    close = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(project, { force: true, recursive: true });
  });

  function inputWatches(directory = path.dirname(input)): FSWatcher[] {
    const calls = vi.mocked(watch).mock;
    return calls.results.flatMap((result, index) => {
      return calls.calls[index]?.[0] === directory && result.type === 'return'
        ? [result.value]
        : [];
    });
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

  it('rechecks an external file edited after Cargo reads it and before its parent is watched', async () => {
    const initial = await prepareRustRoutes(project, extensions, true);
    await writeFile(input, 'POST');
    close = watchRustRoutes(project, extensions, initial);
    await expectMethod('POST');
    await delay(150);

    expect(compiler).toHaveBeenCalledTimes(2);
  });

  it('detects a route.rs edit between publication and initial watch attachment', async () => {
    compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [await readFile(sourcePath, 'utf8')],
        inputs: [sourcePath],
      };
    });
    const initial = await prepareRustRoutes(project, extensions, true);
    await writeFile(source, 'POST');
    close = watchRustRoutes(project, extensions, initial);
    await expectMethod('POST');

    expect(compiler).toHaveBeenCalledTimes(2);
  });

  it('reattaches an extant input directory after a transient error and picks up in-place edits', async () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const initial = await prepareRustRoutes(project, extensions, true);
    close = watchRustRoutes(project, extensions, initial);
    inputWatches()[0]?.emit('error', new Error('temporary watch failure'));
    await writeFile(input, 'POST');
    await vi.waitFor(() => {
      expect(inputWatches()).toHaveLength(2);
    });
    await expectMethod('POST');
    await writeFile(input, 'PATCH');
    await expectMethod('PATCH');
  });

  it('bounds persistent watch errors and cancels pending recovery when a session closes', async () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const initial = await prepareRustRoutes(project, extensions, true);
    vi.useFakeTimers();
    close = watchRustRoutes(project, extensions, initial);
    for (const backoff of [200, 800, 3200]) {
      const before = inputWatches();
      before.at(-1)?.emit('error', new Error('persistent watch failure'));
      await vi.advanceTimersByTimeAsync(backoff);

      expect(inputWatches()).toHaveLength(before.length + 1);
    }
    inputWatches().at(-1)?.emit('error', new Error('persistent watch failure'));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(inputWatches()).toHaveLength(4);

    await close();
    close = watchRustRoutes(project, extensions, initial);
    const timersBeforeError = vi.getTimerCount();
    inputWatches().at(-1)?.emit('error', new Error('closing session'));

    expect(vi.getTimerCount()).toBeGreaterThan(timersBeforeError);

    const beforeClose = inputWatches().length;
    await close();

    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(inputWatches()).toHaveLength(beforeClose);
  });

  it('watches missing Rust sources and config files without treating their parent as a crate', async () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const parent = path.dirname(input);
    const missingSource = path.join(parent, 'missing.rs');
    const config = path.join(parent, 'config.toml');
    await mkdir(path.join(parent, 'unrelated'));
    compiler.mockRejectedValue(
      Object.assign(new Error('missing source'), { inputs: [missingSource, config] }),
    );
    const initial = await prepareRustRoutes(project, extensions, true);

    expect(initial.recoveryDirectories.has(parent)).toBe(false);

    close = watchRustRoutes(project, extensions, initial);
    // Watching starts with one more check, for what changed before the watches were in place.
    await vi.waitFor(
      () => {
        expect(compiler).toHaveBeenCalledTimes(2);
      },
      { timeout: 5000 },
    );
    await delay(200);
    await writeFile(path.join(parent, '.global-cache-journal'), '');
    await rm(path.join(parent, '.global-cache-journal'));
    await writeFile(path.join(parent, 'unrelated.rs'), '');
    await delay(200);

    expect(compiler).toHaveBeenCalledTimes(2);

    await writeFile(config, '');
    await vi.waitFor(() => {
      expect(compiler.mock.calls.length).toBeGreaterThan(2);
    });
  });

  it.each(['last successful build', 'first failed build'])(
    'recovers a build script when a new file appears beside an asset from its %s',
    async (trace) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const script = path.join(project, 'crate', 'build.rs');
      const config = path.join(project, 'cargo-home', 'config.toml');
      const banner = path.join(path.dirname(input), 'banner.txt');
      await mkdir(path.dirname(script));
      await mkdir(path.dirname(config));
      await writeFile(config, '');
      await writeFile(script, trace === 'first failed build' ? 'banner' : 'base');
      let failures = 0;
      compiler.mockImplementation(async ({ outputDir }) => {
        const needsBanner = (await readFile(script, 'utf8')) === 'banner';
        const inputs = [source, script, input, config];
        let method;
        try {
          method = await readFile(needsBanner ? banner : input, 'utf8');
        } catch {
          failures += 1;
          const error = new Error('build script is missing the banner');
          if (trace === 'first failed build')
            Object.assign(error, { inputs, assetInputs: [input] });
          throw error;
        }
        return {
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
          methods: [method],
          inputs: needsBanner ? [...inputs, banner] : inputs,
          assetInputs: needsBanner ? [input, banner] : [input],
        };
      });
      const initial = await prepareRustRoutes(project, extensions, true);
      close = watchRustRoutes(project, extensions, initial);
      await writeFile(script, 'banner');
      await vi.waitFor(async () => {
        await expect(readFile(path.join(app, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
          'build script is missing the banner',
        );
      });
      await vi.waitFor(() => {
        expect(failures).toBeGreaterThanOrEqual(2);
      });
      await delay(150);
      const before = compiler.mock.calls.length;
      await writeFile(path.join(path.dirname(config), '.global-cache-journal'), '');
      await delay(150);

      expect(compiler).toHaveBeenCalledTimes(before);

      await writeFile(banner, 'POST');
      await expectMethod('POST');
    },
  );

  it.each(['asset', 'app', 'crate'] as const)(
    'bounds failed builds that write untracked files in the %s directory and observes a later repair',
    async (location) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const preparations = vi.spyOn(
        await import('../src/rust-routes/entries.ts'),
        'prepareRustRoutes',
      );
      async function waitForIdle(): Promise<void> {
        await vi.waitFor(
          async () => {
            const pass = preparations.mock.results.at(-1);
            if (pass?.type !== 'return') throw new Error('missing Rust route preparation');
            await pass.value;
            // Allow a queued debounce to start its next pass. A slow Cargo or publication
            // cannot look idle just because the compiler's invocation count is unchanged.
            await delay(250);

            expect(preparations.mock.results.at(-1)).toBe(pass);
          },
          { timeout: 5000 },
        );
      }
      const crate = path.join(project, 'crate');
      const script = path.join(crate, 'build.rs');
      const locations = { app, asset: path.dirname(input), crate };
      const directory = locations[location];
      const repair = path.join(directory, 'missing.txt');
      await mkdir(crate);
      await writeFile(script, 'healthy');
      let failedRuns = 0;
      let editTrackedAt = Infinity;
      let repairReads: number | undefined;
      const probing = Promise.withResolvers<undefined>();
      const releaseProbe = Promise.withResolvers<undefined>();
      const lastRun = path.join(directory, 'last-run.txt');
      compiler.mockImplementation(async ({ outputDir }) => {
        let method = 'GET';
        if ((await readFile(script, 'utf8')) === 'repair') {
          try {
            method = await readFile(repair, 'utf8');
          } catch {
            failedRuns += 1;
            if (repairReads !== undefined) {
              repairReads += 1;
              // The first failed read installs recovery watches. Hold their confirmation
              // probe after its own failed read so it can observe the editor's new file.
              if (repairReads === 2) {
                probing.resolve(undefined);
                await releaseProbe.promise;
              }
              throw new Error('missing build input');
            }
            const temporary = path.join(directory, `output-${failedRuns}.tmp`);
            await writeFile(temporary, String(failedRuns));
            await rename(temporary, lastRun);
            await writeFile(
              path.join(directory, `output-${failedRuns % 2}.log`),
              String(failedRuns),
            );
            if (failedRuns === editTrackedAt) {
              await writeFile(script, 'healthy');
              await delay(80);
            }
            throw new Error('missing build input');
          }
        }
        return {
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
          inputs: [source, input, script],
          assetInputs: [input, script],
          methods: [method],
        };
      });
      const initial = await prepareRustRoutes(project, extensions, true);
      close = watchRustRoutes(project, extensions, initial);
      await writeFile(script, 'repair');
      await vi.waitFor(() => {
        expect(failedRuns).toBeGreaterThanOrEqual(2);
      });
      await waitForIdle();
      const settled = failedRuns;

      expect(settled).toBeLessThanOrEqual(4);

      // An idle edit to the very same path must work. During the follow-up it causes, a tracked
      // input changes and must invalidate the route despite the build script's own output.
      editTrackedAt = settled + 2;
      await writeFile(lastRun, 'retry');
      await expectMethod('GET');
      await waitForIdle();
      repairReads = 0;
      try {
        await writeFile(script, 'repair');
        await probing.promise;
        const watcher = inputWatches(directory).at(-1);
        if (watcher === undefined) throw new Error(`missing recovery watcher for ${directory}`);
        const delivered = vi.fn();
        watcher.on('change', (_event, filename) => {
          if (filename === path.basename(repair)) delivered();
        });
        await writeFile(repair, 'POST');
        await vi.waitFor(() => {
          expect(delivered).toHaveBeenCalledWith();
        });
      } finally {
        releaseProbe.resolve(undefined);
      }
      await expectMethod('POST');
    },
    12_000,
  );

  it.each(['ordinary removal', 'probe removal', 'probe restoration'] as const)(
    'observes a repair by %s without an additional edit',
    async (scenario) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const flag = path.join(path.dirname(input), 'build-flag');
      await writeFile(flag, 'blocked');
      let attempt = 0;
      let armed = false;
      compiler.mockImplementation(async ({ outputDir }) => {
        let contents;
        try {
          contents = await readFile(flag, 'utf8');
        } catch {
          contents = undefined;
        }
        const ready =
          scenario === 'probe restoration' ? contents === 'ready' : contents === undefined;
        if (!ready) {
          if (armed) {
            attempt += 1;
            // These edits arrive after this build read the old flag state.
            if (attempt === 1 && scenario !== 'ordinary removal')
              await writeFile(flag, 'still blocked');
            else if (attempt === 3) await writeFile(flag, 'ready');
            else await rm(flag, { force: true });
            await delay(80);
          }
          throw Object.assign(new Error('flag blocked the build'), {
            inputs: [input],
            assetInputs: [input],
          });
        }
        return {
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
          inputs: [source, input],
          assetInputs: [input],
          methods: ['POST'],
        };
      });
      const initial = await prepareRustRoutes(project, extensions, true);
      close = watchRustRoutes(project, extensions, initial);
      await delay(200);
      armed = true;
      await writeFile(input, 'trigger');
      await expectMethod('POST');

      expect(attempt).toBeGreaterThan(0);
    },
  );

  it('discovers new app directories without repeatedly compiling a failing producer of scratch directories', async () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    let failures = 0;
    compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
      if (sourcePath === source) {
        failures += 1;
        await mkdir(path.join(app, `scratch-${failures}`));
        throw new Error('build failed');
      }
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        inputs: [sourcePath],
        methods: ['POST'],
      };
    });
    const initial = await prepareRustRoutes(project, extensions, true);
    close = watchRustRoutes(project, extensions, initial);
    await writeFile(source, 'ordinary edit');
    await vi.waitFor(() => {
      expect(failures).toBeGreaterThanOrEqual(2);
    });
    await delay(250);
    const settled = failures;
    const segment = path.join(app, 'later');
    await mkdir(segment);
    await delay(250);

    expect(failures).toBe(settled);

    await writeFile(path.join(segment, 'route.rs'), 'POST');
    await vi.waitFor(async () => {
      await expect(readFile(path.join(segment, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
        'function POST(',
      );
    });
  });

  it.each(['regular file', 'Rust file', 'populated directory', 'external crate directory'])(
    'limits automatic retries when every failed build leaves a fresh %s, then accepts another edit',
    async (output) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const missing = path.join(app, 'data', 'nested', 'banner.txt');
      const crate = path.join(project, 'crate');
      const script = path.join(crate, 'build.rs');
      const root = output === 'external crate directory' ? crate : app;
      await mkdir(crate);
      await writeFile(script, '');
      let failures = 0;
      let armed = false;
      compiler.mockImplementation(async ({ outputDir }) => {
        let method;
        try {
          method = await readFile(missing, 'utf8');
        } catch {
          if (!armed) throw Object.assign(new Error('missing banner'), { inputs: [script] });
          failures += 1;
          const scratch = path.join(root, `scratch-${failures}`);
          await mkdir(scratch);
          const parent = output.endsWith('directory') ? scratch : root;
          const extension = output === 'Rust file' ? 'rs' : 'log';
          await writeFile(path.join(parent, `failure-${failures}.${extension}`), 'failed');
          throw Object.assign(new Error('missing banner'), { inputs: [script] });
        }
        return {
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
          inputs: [source, missing],
          methods: [method],
        };
      });
      const initial = await prepareRustRoutes(project, extensions, true);
      close = watchRustRoutes(project, extensions, initial);
      await vi.waitFor(() => {
        expect(compiler).toHaveBeenCalledTimes(2);
      });
      await delay(150);
      armed = true;
      for (const edit of ['first edit', 'second edit']) {
        const before = failures;
        await writeFile(source, edit);
        // Wait for the final attempt's completed directory registration before the next user edit.
        await vi.waitFor(
          () => {
            expect(
              vi
                .mocked(watch)
                .mock.calls.some(([dir]) => dir === path.join(root, `scratch-${before + 4}`)),
            ).toBe(true);
          },
          { timeout: 5000 },
        );
        await delay(250);

        expect(failures).toBe(before + 4);
      }

      const staged = path.join(project, 'staged');
      await mkdir(path.join(staged, 'nested'), { recursive: true });
      await writeFile(path.join(staged, 'nested', 'banner.txt'), 'POST');
      await rename(staged, path.join(app, 'data'));
      await expectMethod('POST');
    },
    12_000,
  );

  it.each(
    ['new file', 'same file', 'new directory', 'missing parent'].flatMap((output) =>
      ['banner', 'format'].map((repair) => ({ output, repair })),
    ),
  )(
    'bounds a failing build that declares a $output each run and observes a final $repair repair',
    async ({ output, repair }) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const directory = path.dirname(input);
      const banner = path.join(directory, 'banner');
      const format = path.join(directory, 'format');
      const editingBanner = repair === 'banner';
      await writeFile(editingBanner ? format : banner, editingBanner ? 'ready' : 'POST');
      const finalPath = editingBanner ? banner : format;
      const finalValue = editingBanner ? 'POST' : 'ready';
      // A .rs extension alone does not make a declared data file a Cargo target.
      const stable = path.join(directory, 'last-build.rs');
      await writeFile(stable, '');
      const baseline = [source, banner, format, ...(output === 'same file' ? [stable] : [])];
      let armed = false;
      let failures = 0;
      let successes = 0;
      let repairAt = Infinity;
      compiler.mockImplementation(async ({ outputDir }) => {
        if (existsSync(finalPath) && (await readFile(format, 'utf8')) === 'ready') {
          successes += 1;
          return {
            modulePath: path.join(outputDir, 'route.mjs'),
            wasmPath: path.join(outputDir, 'route.wasm'),
            inputs: baseline,
            methods: [await readFile(banner, 'utf8')],
          };
        }
        const inputs = [...baseline];
        if (armed) {
          failures += 1;
          const fresh = path.join(directory, `build-${failures}`);
          const declared = output === 'same file' ? stable : fresh;
          if (output === 'new directory') await mkdir(fresh);
          else if (output !== 'missing parent') await writeFile(declared, String(failures));
          inputs.push(output === 'missing parent' ? path.join(fresh, 'data') : declared);
          if (failures === repairAt) {
            // Only the input under test changes after the final probe reads the broken state.
            await writeFile(finalPath, finalValue);
            await delay(80);
          }
        }
        throw Object.assign(new Error('missing project configuration'), { inputs });
      });
      const initial = await prepareRustRoutes(project, extensions, true);
      close = watchRustRoutes(project, extensions, initial);
      await vi.waitFor(() => {
        expect(compiler).toHaveBeenCalledTimes(2);
      });
      await delay(150);
      armed = true;
      await writeFile(source, 'start');
      const attempts = output === 'same file' ? 5 : 4;
      await vi.waitFor(
        () => {
          expect(failures).toBe(attempts);
        },
        { timeout: 5000 },
      );
      await delay(350);

      expect(failures).toBe(attempts);

      repairAt = failures + attempts;
      await writeFile(source, 'restart');
      await expectMethod('POST');
      await delay(200);

      expect(failures).toBe(repairAt);
      expect(successes).toBe(1);
    },
    12_000,
  );

  it('confirms the final repair of a known input also saved during an earlier failed build', async () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const log = path.join(path.dirname(input), 'last-build');
    await writeFile(log, '');
    let armed = false;
    let failures = 0;
    compiler.mockImplementation(async ({ outputDir }) => {
      if ((await readFile(input, 'utf8')) === 'POST') {
        return {
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
          methods: ['POST'],
          inputs: [input, log],
        };
      }
      if (armed) {
        failures += 1;
        await writeFile(log, String(failures));
        if (failures === 1 || failures === 5) {
          // Both saves land after this Cargo invocation read the old contents.
          await writeFile(input, failures === 1 ? 'intermediate' : 'POST');
          await delay(20);
        }
      }
      throw Object.assign(new Error('invalid input'), { inputs: [input, log] });
    });
    close = watchRustRoutes(
      project,
      extensions,
      await prepareRustRoutes(project, extensions, true),
    );
    await vi.waitFor(() => {
      expect(compiler).toHaveBeenCalledTimes(2);
    });
    await delay(120);
    armed = true;
    await writeFile(source, 'start');
    await expectMethod('POST');
    await delay(200);

    expect(failures).toBe(5);
    expect(compiler).toHaveBeenCalledTimes(8);
  });

  it('recompiles consumers when a moved app subtree replaces their regular input', async () => {
    const assets = path.join(app, 'data');
    const staged = path.join(project, 'staged');
    input = path.join(assets, 'method.txt');
    await mkdir(assets);
    await mkdir(staged);
    await writeFile(input, 'GET');
    await writeFile(path.join(staged, 'method.txt'), 'POST');
    const initial = await prepareRustRoutes(project, extensions, true);
    close = watchRustRoutes(project, extensions, initial);
    await delay(200);
    await rename(assets, path.join(project, 'previous'));
    await rename(staged, assets);
    await expectMethod('POST');

    expect(compiler.mock.calls.length).toBeGreaterThan(1);
  });
});
