import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { compileRustRoute } from '../src/rust-routes/compiler.ts';
import { watchRustRoutes } from '../src/rust-routes/development.ts';
import { prepareRustRoutes, RUST_ROUTE_ENTRY } from '../src/rust-routes/entries.ts';

const compiler = vi.hoisted(() => vi.fn<typeof compileRustRoute>());
vi.mock(import('../src/rust-routes/compiler.ts'), () => ({ compileRustRoute: compiler }));

describe('rust route source and dependency edits', () => {
  const extensions = ['js'];
  let project: string;
  let app: string;
  let source: string;
  let close: ReturnType<typeof watchRustRoutes> | undefined;

  beforeEach(async () => {
    compiler.mockReset();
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
