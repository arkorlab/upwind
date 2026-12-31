import { constants } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appFunctionsOf, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, ShippedBlob } from '../src/collect.ts';
import { type BundledCode, sourceOf } from '../src/function-code.ts';
import { buildFunction, type BuildFunctionInput, type EntryModule } from '../src/function.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { WasmCollector, wasmModuleName } from '../src/wasm.ts';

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
/** One that has a memory, which it exports as `m`, and nothing else. */
const MEMORY_WASM = Uint8Array.of(...EMPTY_WASM, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0);

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function body(character: string, byteLength: number): ShippedBlob {
  const bytes = Buffer.alloc(byteLength, character);
  return { sha256: sha256(bytes), bytes, routes: ['/one'] };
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

  it('reuses collected bodies across layouts, storing new ones only once', async () => {
    const collected = body('a', KIB);
    const fresh = body('b', KIB);
    await blobStore.put(collected.bytes, 'text/html');
    const put = vi.spyOn(blobStore, 'put');
    const bundled: BundledCode = new Map();
    await buildFunction(await functionOf({ bundled, blobs: [collected, fresh] }));
    const again = await buildFunction(await functionOf({ bundled, blobs: [fresh] }));

    expect(put.mock.calls.filter(([bytes]) => bytes === collected.bytes)).toHaveLength(0);
    expect(put.mock.calls.filter(([bytes]) => bytes === fresh.bytes)).toHaveLength(1);
    expect(again.spec.modules.map(({ blob }) => blob)).toContainEqual({
      sha256: fresh.sha256,
      byteLength: KIB,
      contentType: 'application/octet-stream',
    });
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

    expect(kept?.wasm.map(({ module }) => module)).toStrictEqual(
      first.spec.modules.filter(({ type }) => type === 'wasm'),
    );
    expect(holdsBytes(kept)).toBe(false);
  });

  /** What a plan weighs the WebAssembly of a route with (`split.ts`). */
  it('names the file each module of WebAssembly came from: its own, or the code it was in', async () => {
    const filePath = path.join(distDir, 'server/app/three/route.js');
    const written = Buffer.from(MEMORY_WASM).toString('base64');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `module.exports = { engine: atob('${written}') };\n`);

    const { wasm } = await buildFunction(
      await functionOf({ entries: [one, { id: '/three', filePath }] }),
    );
    const files = [one, two].map((entry) => {
      const file = path.join(path.dirname(entry.filePath), 'engine.wasm');
      return { file, module: wasmModuleName(sha256(EMPTY_WASM)) };
    });

    expect(wasm).toStrictEqual([
      ...files,
      { file: filePath, module: wasmModuleName(sha256(MEMORY_WASM)) },
    ]);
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

  it('is read for the audit unless it is longer than a string may be', async () => {
    const blob = await blobStore.putText('exports.one = 1;', 'text/javascript');
    const sourceOfLength = (byteLength: number): string | undefined => {
      const module = { name: 'app.cjs', type: 'commonjs' as const, blob: { ...blob, byteLength } };
      return sourceOf(blobStore, { modules: [module] });
    };

    expect(sourceOfLength(constants.MAX_STRING_LENGTH)).toBe('exports.one = 1;');
    expect(sourceOfLength(constants.MAX_STRING_LENGTH + 1)).toBeUndefined();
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
      files: { app: { files: [] }, middleware: { files: [] } },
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
