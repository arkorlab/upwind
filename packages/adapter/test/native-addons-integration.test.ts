import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appFunctionInput, buildAppFunction, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, RouteCode } from '../src/collect.ts';
import { buildFunction, type FunctionKind } from '../src/function.ts';
import { NativeFunctionRequiredError } from '../src/native-loads.ts';
import { bundleRuntimeModule, type RuntimeBundleInput } from '../src/runtime-bundle.ts';

/**
 * Keep the real app bundler, Function assembler and audit. Only the unrelated runtime module is
 * inert, so this small fixture needs neither a Next.js build nor a native binary to be compiled.
 */
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: vi.fn((input: RuntimeBundleInput) =>
      writeFile(input.outFile, 'export default {};\n'),
    ),
  };
});

const ROUTE = '/native';
const NATIVE_ASSET = 'node_modules/native-addon/build/Release/addon.node';

/** A load the bundler cannot follow, which nothing in the application's trace says is of an addon. */
const ENTRY_SOURCE = 'module.exports = function load(binary) { return require(binary); };\n';

async function contextOf(directory: string, native: boolean): Promise<FunctionsContext> {
  const outDir = path.join(directory, '.upwind');
  const blobs = new BlobStore(outDir);
  await blobs.init();
  const filePath = path.join(directory, 'entry.cjs');
  await writeFile(filePath, ENTRY_SOURCE);
  const module = { id: ROUTE, filePath };
  const assets = native ? { [NATIVE_ASSET]: path.join(directory, 'addon.node') } : {};
  const route: RouteCode = {
    id: ROUTE,
    kind: 'app-page',
    module,
    edge: undefined,
    chunks: [],
    wasm: [],
    assets,
  };
  return {
    // This entry-level fixture supplies only the BuildContext fields the real assembly reads.
    ctx: {
      projectDir: directory,
      repoRoot: directory,
      distDir: path.join(directory, '.next'),
      config: { basePath: '' },
    } as unknown as BuildContext,
    outDir,
    blobs,
    cacheHostModule: undefined,
    sourceMaps: undefined,
    keptMaps: undefined,
    manifests: [],
    hook: { file: undefined, chunks: [], wasm: [], assets: {} },
    cacheHandlers: undefined,
    middleware: { output: undefined, node: [], edge: [], chunks: [], wasm: [] },
    modules: [module],
    chunks: [],
    wasm: [],
    edgeEntries: [],
    routes: [route],
    shipped: [],
    staticBlobs: [],
    files: { app: { files: [] }, middleware: { files: [] } },
    workflowSdk: false,
    previewData: false,
  };
}

async function placementInput(directory: string, kind: FunctionKind, fallbackOnly = false) {
  const context = await contextOf(directory, true);
  const filePath = context.modules[0]?.filePath;
  if (filePath === undefined) throw new Error('Expected the authored entry');
  const binary = path.join(directory, 'addon.node');
  await writeFile(binary, new Uint8Array([0, 1, 2]));
  const nativeSource = fallbackOnly
    ? "const {Worker}=require('node:worker_threads');try{exports.handler=new Worker('source',{eval:true});}catch{exports.handler=()=>42;}"
    : "const addon=require('./addon.node');exports.handler=()=>addon;";
  await writeFile(filePath, nativeSource);
  const input = await appFunctionInput(context, '{}', undefined, false);
  const nativeTrace = { id: ROUTE, assets: { entry: filePath, binary } };
  if (fallbackOnly) return { ...input, kind, entryTraces: [nativeTrace] };
  const worker = path.join(directory, 'worker.cjs');
  await writeFile(
    worker,
    "const {Worker}=require('node:worker_threads');exports.handler=()=>new Worker('source',{eval:true});",
  );
  return {
    ...input,
    kind,
    entries: [...input.entries, { id: '/worker', filePath: worker }],
    entryTraces: [nativeTrace, { id: '/worker', assets: { entry: worker } }],
  };
}

describe('native addons through the assembly of a real app Function', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-native-trace-integration-'));
    vi.mocked(bundleRuntimeModule).mockClear();
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([true, false])(
    'builds an application that loads what it is handed, and records it (an addon in its trace: %s)',
    async (native) => {
      const context = await contextOf(directory, native);
      const built = await buildAppFunction(context, '{}', undefined, false);

      expect(built.dependencies.warnings).toStrictEqual([
        {
          what: 'modules loaded by a name worked out at run time',
          at: ['entry.cjs:1: require(binary)'],
        },
      ]);
      expect(bundleRuntimeModule).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: 'app', name: 'app', edge: false }),
      );
    },
  );

  it('returns a native placement error before publishing an aggregate app Worker artifact', async () => {
    const input = await placementInput(directory, 'app');

    await expect(buildFunction(input)).rejects.toBeInstanceOf(NativeFunctionRequiredError);
  });

  it.each(['middleware', 'workflow'] as const)(
    'refuses the addon in the %s Function, which no Node.js server takes on',
    async (kind) => {
      const input = await placementInput(directory, kind);

      await expect(buildFunction(input)).rejects.toThrow(
        `the ${kind} Function loads native Node.js addons, which Workers cannot run`,
      );
    },
  );

  it('publishes a marker-free ordinary Worker for a plain fallback with build-only native assets', async () => {
    const input = await placementInput(directory, 'app', true);
    const built = await buildFunction(input);
    const appFile = path.join(input.outDir, 'work', 'app-app.cjs');
    const code = await readFile(appFile, 'utf8');

    expect(built.spec.mainModule).toBe('index.mjs');
    expect(built.spec.compatibilityFlags).toContain('enable_request_signal');
    expect(built.spec.compatibilityFlags).not.toContain('request_signal_passthrough');
    expect(code).not.toContain('__UPWIND_NATIVE_');
    expect(code).toContain('Worker');
  });

  it.each(['app', 'middleware'] as const)(
    'propagates requests to the private Go Proxy from %s Workers',
    async (kind) => {
      const input = await placementInput(directory, kind, true);
      const built = await buildFunction({ ...input, goProxy: true });

      expect(built.spec.compatibilityFlags).toContain('enable_request_signal');
      expect(built.spec.compatibilityFlags).toContain('request_signal_passthrough');
    },
  );

  it('enables request signals for app Workers in a build with Go routes', async () => {
    const input = await placementInput(directory, 'app', true);
    const built = await buildFunction({ ...input, goRoutes: true });

    expect(built.spec.compatibilityFlags).toContain('enable_request_signal');
  });
});
