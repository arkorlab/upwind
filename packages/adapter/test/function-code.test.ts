import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appFunctionsOf, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, ShippedBlob } from '../src/collect.ts';
import { MAX_FUNCTION_BYTES } from '../src/dependencies.ts';
import type { BundledCode } from '../src/function-code.ts';
import { buildFunction, type BuildFunctionInput, type EntryModule } from '../src/function.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { WasmCollector } from '../src/wasm.ts';

/**
 * A Function past the size limit is built again with fewer page bodies beside its code. The code is
 * the same then, and bundling it is most of what a build of such an application waited for.
 */

// The bundler of the code as it is, counted. The runtime's is not in the count, and answers what
// the runtime of each Function is told apart by here.
vi.mock(import('rolldown'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, rolldown: vi.fn(original.rolldown) };
});
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async ({ outFile, requireBundleBlobReader }: RuntimeBundleInput) => {
      await writeFile(outFile, `export default ${String(requireBundleBlobReader)};\n`);
    },
  };
});

const KIB = 1024;
/** The least a module of WebAssembly can be: its magic number and its version. */
const EMPTY_WASM = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
/** One of the size a package holds in its own source: the same, and a section nothing reads. */
const HELD_WASM = Uint8Array.of(...EMPTY_WASM, 0, 130, 8, 1, 112, ...new Uint8Array(KIB));

function body(character: string, byteLength: number): ShippedBlob {
  const bytes = Buffer.alloc(byteLength, character);
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes, routes: ['/one'] };
}

/** Whether there are bytes anywhere in a value, rather than what they are stored as. */
function holdsBytes(value: unknown): boolean {
  return (
    ArrayBuffer.isView(value) ||
    (typeof value === 'object' &&
      value !== null &&
      Object.values(value).some((each) => holdsBytes(each)))
  );
}

describe('the code of a Function', () => {
  let projectDir: string;
  let distDir: string;
  let outDir: string;
  let blobStore: BlobStore;
  let one: EntryModule;
  let two: EntryModule;

  /** A route's module as the build wrote it, with a chunk and WebAssembly it reads. */
  async function route(id: string): Promise<EntryModule> {
    const filePath = path.join(distDir, 'server/app', id, 'route.js');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      `module.exports = { id: '${id}', engine: () => import('./engine.wasm?module') };\n`,
    );
    await writeFile(path.join(path.dirname(filePath), 'engine.wasm'), EMPTY_WASM);
    return { id, filePath };
  }

  /** WebAssembly as a build offers it to a Function, which ships what its code is found to read. */
  async function offered(): Promise<WasmCollector> {
    const wasm = new WasmCollector();
    for (const { filePath } of [one, two]) {
      await wasm.offer(path.join(path.dirname(filePath), 'engine.wasm'));
    }
    return wasm;
  }

  async function functionOf(given: Partial<BuildFunctionInput>): Promise<BuildFunctionInput> {
    return {
      kind: 'app',
      projectDir,
      outDir,
      patch: { projectDir, distDir, chunks: [], instrumentation: undefined, wasm: [] },
      entries: [one],
      entryTraces: [{ id: one.id, assets: {} }],
      edgeEntries: [],
      wasm: await offered(),
      manifests: [{ name: 'manifests/routes.json', contents: '{"layout":1}' }],
      runtimeManifest: '{"layout":1}',
      cacheHostModule: undefined,
      blobs: [body('a', KIB), body('b', KIB)],
      files: [],
      blobStore,
      sourceMaps: true,
      ...given,
    };
  }

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-function-code-'));
    projectDir = await realpath(temporary);
    distDir = path.join(projectDir, '.next');
    outDir = path.join(projectDir, '.arkor');
    await writeFile(path.join(projectDir, 'package.json'), '{"name":"upwind-code-fixture"}\n');
    one = await route('/one');
    two = await route('/two');
    blobStore = new BlobStore(outDir);
    await blobStore.init();
    vi.mocked(rolldown).mockClear();
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  it('is bundled once for a Function built again with other data', async () => {
    const bundled: BundledCode = new Map();
    const other = {
      blobs: [body('a', KIB)],
      manifests: [{ name: 'manifests/routes.json', contents: '{"layout":2}' }],
      requireBundleBlobReader: true,
      runtimeManifest: '{"layout":2}',
    };
    const first = await buildFunction(await functionOf({ bundled }));
    const bundles = vi.mocked(rolldown).mock.calls.length;
    const again = await buildFunction(await functionOf({ ...other, bundled }));

    expect(rolldown).toHaveBeenCalledTimes(bundles);
    // The Function it would have been all the same, with its maps and the WebAssembly it reads.
    expect(again).toStrictEqual(await buildFunction(await functionOf(other)));
    expect(again.spec.modules).not.toStrictEqual(first.spec.modules);
    expect(again.sourceMaps).not.toHaveLength(0);
    expect(again.spec.modules.map(({ type }) => type)).toContain('wasm');

    // Kept until the last Function of the build is built, it has the names of the modules that the
    // store holds, and no bytes: WebAssembly that sixteen Functions read is not in memory for each.
    const [kept] = await Promise.all(bundled.values());

    expect(kept?.wasm).toStrictEqual(
      first.spec.modules.filter(({ name }) => name.startsWith('wasm')),
    );
    expect(holdsBytes(kept)).toBe(false);
  });

  it.each([
    ['another route', () => ({ entries: [two], entryTraces: [{ id: two.id, assets: {} }] })],
    [
      'other traces for its code',
      () => {
        return {
          entryTraces: [
            { id: one.id, assets: {} },
            { id: two.id, assets: {} },
          ],
        };
      },
    ],
    [
      'other chunks',
      () => {
        const chunks = [two.filePath];
        return { patch: { projectDir, distDir, chunks, instrumentation: undefined, wasm: [] } };
      },
    ],
    ['a name of its own', () => ({ name: 'app-2' })],
    ['no maps', () => ({ sourceMaps: undefined })],
  ] as const)(
    'is bundled for a Function with %s, and leaves the first its own',
    async (_what, given) => {
      const bundled: BundledCode = new Map();
      const first = await buildFunction(await functionOf({ bundled }));
      const bundles = vi.mocked(rolldown).mock.calls.length;
      const other = await buildFunction(await functionOf({ ...given(), bundled }));

      expect(vi.mocked(rolldown).mock.calls.length).toBeGreaterThan(bundles);

      const anew = await buildFunction(await functionOf(given()));
      // Their files are of one name in the build's directory, where the last to be bundled stays.
      const again = await buildFunction(await functionOf({ bundled }));

      expect(other).toStrictEqual(anew);
      expect(again).toStrictEqual(first);
    },
  );

  it('carries what its packages read, as far as there is room, and says what it cannot do', async () => {
    const names = ['data/courier.afm', 'data/every-font.dat', 'engine.wasm', 'index.js'];
    const [metrics, every, engine, code] = names.map((name) =>
      path.join(projectDir, 'node_modules/metrics', name),
    ) as [string, string, string, string];
    await mkdir(path.dirname(metrics), { recursive: true });
    await writeFile(metrics, 'the widths of Courier');
    await writeFile(every, '');
    await truncate(every, MAX_FUNCTION_BYTES);
    await writeFile(engine, HELD_WASM);
    await writeFile(code, "exports.vm = require('vm'); exports.directory = __dirname;\n");
    await writeFile(one.filePath, "module.exports = require('metrics');\n");
    const assets = Object.fromEntries([metrics, every, engine, code].map((file) => [file, file]));
    const { notices, spec } = await buildFunction(
      await functionOf({
        entryTraces: [{ id: one.id, assets }],
        sourceMaps: undefined,
        wasm: new WasmCollector(),
      }),
    );
    const carried = spec.modules.filter(({ name }) => name.startsWith('node_modules/'));
    const compiled = spec.modules.filter(({ type }) => type === 'wasm');
    const app = spec.modules.find(({ name }) => name === 'app.cjs');

    expect(carried.map(({ name, type }) => [name, type])).toStrictEqual([
      ['node_modules/metrics/data/courier.afm', 'data'],
      ['node_modules/metrics/engine.wasm', 'data'],
    ]);
    // Compiled as well: a request that reads its bytes may not compile them.
    expect(compiled.map(({ blob }) => blob.sha256)).toStrictEqual([carried[1]?.blob.sha256]);
    expect(app && blobStore.text(app.blob)).toContain('/bundle/node_modules/metrics`');
    expect(notices).toStrictEqual([
      '@stayingupwind/adapter: the app Function has no room for node_modules/metrics/data/every-font.dat: a request that reads one fails',
      expect.stringContaining('metrics imports node:vm'),
    ]);
  });

  it('carries the WebAssembly it holds, which the runtime was bundled without knowing of', async () => {
    const digest = createHash('sha256').update(HELD_WASM).digest('hex');
    const text = Buffer.from(HELD_WASM).toString('base64');
    const bundled: BundledCode = new Map();
    /** The names of a Function's modules of WebAssembly, and whether its runtime imports them. */
    const built = async (): Promise<{ wasm: string[]; imported: boolean }> => {
      const { spec } = await buildFunction(
        await functionOf({ bundled, sourceMaps: undefined, wasm: new WasmCollector() }),
      );
      const [runtime] = spec.modules;
      return {
        wasm: spec.modules.map(({ name }) => name).filter((name) => name.startsWith('wasm')),
        imported:
          runtime !== undefined &&
          blobStore.text(runtime.blob).startsWith('import"./wasm.mjs";export default'),
      };
    };
    const carrying = { wasm: ['wasm.mjs', `wasm/${digest}.wasm`], imported: true };
    await writeFile(one.filePath, `module.exports = { engine: "${text}" };\n`);

    await expect(built()).resolves.toStrictEqual(carrying);
    // Built again with other data, from the code there is: that this one holds any was found out then.
    await expect(built()).resolves.toStrictEqual(carrying);

    bundled.clear();
    await writeFile(one.filePath, 'module.exports = { engine: "none" };\n');

    await expect(built()).resolves.toStrictEqual({ wasm: [], imported: false });
  });

  it('is bundled once where page bodies are left out to fit the limit', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const small = body('a', KIB);
    const context: FunctionsContext = {
      ctx: {
        projectDir,
        distDir,
        repoRoot: projectDir,
        config: { basePath: '' },
      } as unknown as BuildContext,
      outDir,
      blobs: blobStore,
      cacheHostModule: undefined,
      sourceMaps: undefined,
      keptMaps: undefined,
      manifests: [],
      hook: { file: undefined, chunks: [], wasm: [], assets: {} },
      cacheHandlers: undefined,
      middleware: { output: undefined, node: [], edge: [], chunks: [], wasm: [] },
      modules: [],
      chunks: [],
      wasm: [],
      edgeEntries: [],
      routes: [],
      shipped: [small, body('b', 256 * KIB)],
      shippedOverLimit: () => Promise.resolve([small]),
      limitBytes: 128 * KIB,
      staticBlobs: [],
      files: { app: [], middleware: [] },
      workflowSdk: false,
      previewData: false,
    };
    const manifest = { v: 1, entrypoints: [], prerenders: [] };
    const functions = await appFunctionsOf(context, manifest, undefined);

    expect(functions.bodiesLeftOut).toStrictEqual({ count: 1, bytes: 256 * KIB });
    expect(rolldown).toHaveBeenCalledTimes(1);

    log.mockRestore();
  });
});
