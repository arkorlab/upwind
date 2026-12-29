import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type FunctionModule,
  type ManifestHead,
  manifestHead,
  type SourceMapRef,
  type WorkerCompatibilityFlag,
  type WorkerFunctionSpec,
} from '@stayingupwind/core/bundle';

import { blobModuleName, type BlobStore, contentTypeFor } from './blobs.ts';
import { buildCache, COMPILED_FILES } from './build-cache.ts';
import { functionWarnings } from './build-warnings.ts';
import {
  auditTracedFiles,
  AuditError,
  auditFunction,
  auditFunctionSize,
  auditModuleNames,
  auditNativePlacement,
  bundleDependencies,
  type FunctionDependencies,
  functionDependencies,
  type FunctionSources,
  type FunctionWeight,
  MAX_FUNCTION_BYTES,
  outputNameOf,
  type CompiledWasmModule,
} from './dependencies.ts';
import type { EdgeInstrumentation } from './edge-instrumentation.ts';
import type { EdgeEntry } from './edge.ts';
import { holdersIn } from './external-importers.ts';
import { nameOf } from './function-code-input.ts';
import { type BundledCode, type FunctionCode, functionCode, sourceOf } from './function-code.ts';
import { functionSize, uncompressedBytes } from './function-size.ts';
import type { KeptMaps } from './kept-maps.ts';
import type { TextModule } from './manifests.ts';
import type { NativeAddonEntryTrace } from './native-addons.ts';
import { NativeFunctionRequiredError } from './native-loads.ts';
import {
  certainFailures,
  nativeRefusal,
  type NativeUse,
  placeableLoads,
} from './native-packages.ts';
import { modulesOf, withRoom } from './package-files.ts';
import {
  OG_FONT_FILE,
  OG_FONT_MODULE,
  type PatchContext,
  type RecordedPatch,
} from './patches/index.ts';
import type { PrerenderedEntries } from './prerendered-entries.ts';
import { bundleRuntimeModule } from './runtime-bundle.ts';
import type { RustStatusFiles } from './rust-routes/status-files.ts';
import { codeModules, type SourceMapsOption } from './source-maps.ts';
import type { FilesRead } from './stray-declarations.ts';
import type { TracedFile } from './traced-files.ts';
import { WASM_ENTRY_MODULE, type WasmCollector, wasmEntrySource } from './wasm.ts';

/**
 * The runtime the user Function is uploaded against. Pinned rather than following the platform's own
 * Functions: a deployment's semantics must not shift underneath it when the platform moves its date.
 */
export const FUNCTION_COMPATIBILITY_DATE = '2026-09-15';
/**
 * `global_fetch_strictly_public`: a `fetch()` to the application's own hostname goes out the front
 * door, as it does from `next start` or any other host, and reaches the application. Without it a
 * request to a hostname on the zone the Function serves goes to the zone's origin, past every Worker
 * routed there — for a Function served by a Worker on that zone's route, nothing — and fails at once
 * (`522`). Next.js makes such requests itself: a Server Action forwarded to the page that has it, the
 * RSC payload of the page an action redirects to; and applications make them to their own API routes.
 *
 * The flag is the zone's, not the hostname's: every `fetch()` to any hostname of that zone goes out the
 * front door, through whatever Workers and security the zone has, and none goes to its origin. It is
 * given to every Function the adapter builds, the middleware's as well as the application's.
 *
 * `fetch_redirect_error`: `redirect: 'error'` fails a request that a redirect answers, as on Node.js.
 * Without it workerd throws as the request is made, whatever would have answered, up to the
 * compatibility date 2026-12-22, from which it is the default.
 *
 * `enable_request_signal`: `request.signal` aborts when the client leaves before its answer, as the
 * socket that closes aborts it under `next start`. Without it the signal never fires, up to the
 * compatibility date 2026-11-17, from which it is the default.
 */
export const FUNCTION_COMPATIBILITY_FLAGS: readonly WorkerCompatibilityFlag[] = [
  'nodejs_compat',
  'global_fetch_strictly_public',
  'fetch_redirect_error',
  'enable_request_signal',
];

const RUNTIME_MODULE = 'index.mjs';
const RUNTIME_MANIFEST_MODULE = 'runtime.json';

export interface EntryModule {
  /** Key the runtime asks for (`/[locale]`, `/api/auth/[...all]`, `/_middleware`). */
  readonly id: string;
  /** Absolute path of the built module (`.next/server/app/[locale]/page.js`). */
  readonly filePath: string;
  /** Absolute path of the module to register the instrumentation hook through before this one loads. */
  readonly registration?: string | undefined;
}

/**
 * The Functions a deployment may have: `app` always, `middleware` when the project has a proxy, and
 * `workflow` when it uses the Workflow SDK (`workflow.ts`).
 */
export type FunctionKind = 'app' | 'middleware' | 'workflow';

export interface BuildFunctionInput extends FilesRead {
  readonly goRoutes?: boolean | undefined;
  readonly pythonRoutes?: boolean | undefined;
  readonly rustStatusFiles?: RustStatusFiles | undefined;
  readonly goProxy?: boolean | undefined;
  readonly kind: FunctionKind;
  /**
   * The Function's own name, where it is not its kind: `app-2`, `app-3`… for the app Functions
   * after the first of a build that split its routes across several (`split.ts`). It names the
   * Function's code modules, its source maps and everything the build writes for it, so that no two
   * Functions of one deployment name one thing alike.
   */
  readonly name?: string | undefined;
  readonly projectDir: string;
  /** The trusted repository root Next.js used to name explicitly traced declarations. */
  readonly repoRoot?: string | undefined;
  /** Trusted normalized build config, computed with Next.js's client asset-prefix rule. */
  readonly clientAssetPrefix?: string | undefined;
  readonly outDir: string;
  readonly patch: PatchContext;
  readonly entries: readonly EntryModule[];
  /** Owned route traces; native admission additionally requires a retained, proved load site. */
  readonly entryTraces?: readonly NativeAddonEntryTrace[] | undefined;
  /**
   * The entries whose every page was made as the application was built, by id: nothing loads what they
   * need as a request comes in, but for one that asks for a page anew (`native-packages.ts`).
   */
  readonly prerendered?: PrerenderedEntries | undefined;
  /** Whether the host runs a Function that loads native addons in a Node Container; `true` where left out. */
  readonly nodeContainers?: boolean | undefined;
  /** The entrypoints `next build` put on the edge runtime; they go into a bundle of their own. */
  readonly edgeEntries: readonly EdgeEntry[];
  readonly edgeInstrumentation?: EdgeInstrumentation | undefined;
  /** The WebAssembly this Function carries, one module per distinct file (see `wasm.ts`). */
  readonly wasm: WasmCollector;
  readonly manifests: readonly TextModule[];
  /** Contents of `runtime.json`: what the runtime needs to know about the deployment. */
  readonly runtimeManifest: string;
  /** The module `arkor:cache-host` resolves to; a build given none gets no runtime cache. */
  readonly cacheHostModule: string | undefined;
  readonly requireBundleBlobReader?: boolean | undefined;
  /** Blobs to ship inside the Function (prerendered bodies and postponed states). */
  readonly blobs: readonly { sha256: string; bytes: Uint8Array }[];
  readonly blobStore: BlobStore;
  /**
   * Carry a map from this Function's bundle back to the sources it was built from; `'project'`, to
   * the project's own files only (`projectOnly`).
   */
  readonly sourceMaps?: SourceMapsOption;
  /** The maps that came through the build's `runAfterProductionCompile` (`kept-maps.ts`). */
  readonly keptMaps?: KeptMaps | undefined;
  /**
   * Leave the Function's size to the caller to judge: a build that may yet split its routes builds
   * one Function first to weigh, and a Function too large is then a reason to split it rather than
   * a failure. Whatever is finally uploaded is held to the limit all the same, and only that is
   * compressed to be measured (`appFunctionsOf`).
   */
  readonly deferSizeAudit?: boolean | undefined;
  /** Whether the build carries the Workflow SDK, in any of its Functions (`workflow.ts`). */
  readonly workflowSdk?: boolean | undefined;
  /**
   * Whether a request may carry preview data this build signed (`FunctionsContext.previewData`).
   * Unsaid, it may: the library that verifies it is carried.
   */
  readonly previewData?: boolean | undefined;
  /** The code this build has bundled so far, where a Function of it may be built again. */
  readonly bundled?: BundledCode | undefined;
}

/**
 * The runtime manifest as the middleware Function is given it: which deployment and build it is,
 * and its configuration — none of the routes, prerenders and files the app Function answers by.
 *
 * The middleware Function answers the middleware alone, run ahead of a shell the edge serves, and
 * reads the base path of the manifest to do it (`deploymentConfig`, in the runtime). The rest would
 * be parsed all the same on its first request — the manifest of an application with a few thousand
 * prerenders runs to megabytes — on the Function whose cold start that shell waits on. The runtime
 * reads it by the same list of fields (`MANIFEST_HEAD_KEYS`).
 */
export function middlewareManifest<T extends Readonly<Record<keyof ManifestHead, unknown>>>(
  manifest: T,
): Pick<T, keyof ManifestHead> {
  return manifestHead(manifest);
}

function runtimeEntry(): string {
  return fileURLToPath(import.meta.resolve('@stayingupwind/runtime/function'));
}

async function bundleRuntime(input: BuildFunctionInput, workDir: string): Promise<string> {
  const outFile = path.join(workDir, `${nameOf(input)}-${RUNTIME_MODULE}`);
  await bundleRuntimeModule({
    entry: runtimeEntry(),
    outFile,
    moduleName: RUNTIME_MODULE,
    kind: input.kind,
    name: nameOf(input),
    workflowSdk: input.workflowSdk === true,
    goRoutes: input.goRoutes === true,
    pythonRoutes: input.pythonRoutes === true,
    rustStatusFiles: input.rustStatusFiles,
    goProxy: input.goProxy === true,
    modules: codeModules(nameOf(input)),
    edge: input.edgeEntries.length > 0,
    cacheHostModule: input.cacheHostModule,
    requireBundleBlobReader: input.requireBundleBlobReader,
    cache: buildCache(input.patch.distDir),
    distDir: input.patch.distDir,
  });
  return outFile;
}

export interface BuiltFunction {
  readonly spec: WorkerFunctionSpec;
  /** Without what it compresses to, where the Function was only weighed (`deferSizeAudit`). */
  readonly dependencies: FunctionDependencies<FunctionWeight>;
  /** The maps of this Function's own modules; empty unless the host asked for them. */
  readonly sourceMaps: SourceMapRef[];
  /**
   * What each file put into the Function's code, by the path the bundler read it at: `app.cjs`'s
   * and `edge.cjs`'s modules. What a plan weighs a route's code with (`split.ts`).
   */
  readonly inputs: readonly {
    readonly file: string;
    readonly bytes: number;
    /** Bundled into `edge.cjs` rather than `app.cjs`: a file both bundle is in each, weighed twice. */
    readonly edge?: true | undefined;
  }[];
  /**
   * The WebAssembly each file is, or has in its code: those files, the packages linked beside them,
   * and each `.wasm` a trace names. One that nothing reads is here, and no module of the Function.
   */
  readonly wasm: readonly CompiledWasmModule[];
  /** The files its packages read from their own directories (`package-files.ts`). */
  readonly packageFiles: readonly TracedFile[];
  /** The modules it has for those alone, which it is built without past the limit (`withRoom`). */
  readonly packageModules: ReadonlySet<string>;
}

/**
 * The two patches that can be the Turbopack WebAssembly loader, one per shape Next.js has shipped:
 * a module of its own from 16.3, and the Turbopack runtime itself in 16.2 (`wasm-loader.ts`). A
 * build reaches exactly one of them, and which is the version's business rather than this audit's.
 */
const WASM_LOADER_PATCHES: ReadonlySet<string> = new Set(['runtime-wasm-loader', 'wasm-loader']);
const OG_FONT_PATCH = 'vercel-og-font';

/**
 * The bytes of `next/og`'s fallback font, read from the very file the patch was applied to, or
 * `undefined` when this bundle carries no `@vercel/og` at all. Reading it off the patched file's
 * own directory is what keeps the two in step: the font that travels is the one that library
 * would have read.
 */
async function ogFallbackFont(applied: readonly RecordedPatch[]): Promise<Uint8Array | undefined> {
  const patched = applied.find((item) => item.patch === OG_FONT_PATCH);
  if (patched === undefined) {
    return undefined;
  }
  const font = path.join(path.dirname(patched.file), OG_FONT_FILE);
  return new Uint8Array(await readFile(font));
}

/**
 * The one patch that finds its file by what is in it rather than by its name, held to the same
 * word as the others: a build whose Node.js entrypoints bundle WebAssembly must have rewritten
 * Turbopack's loader. Without this, a loader that moved somewhere the patch does not look leaves
 * a Function that reads a `.wasm` off a file system it does not have, and says so on the first
 * request rather than here.
 *
 * The other way round is not a mismatch: a Function may bundle the loader from a chunk it shares
 * with something else while none of its own entrypoints reaches WebAssembly, and the table the
 * patch leaves is then empty and never asked.
 */
function auditWasmLoader(
  kind: string,
  patch: PatchContext,
  applied: readonly RecordedPatch[],
): void {
  if (patch.wasm.length === 0) {
    return;
  }
  if (applied.every((item) => !WASM_LOADER_PATCHES.has(item.patch))) {
    throw new Error(
      `@stayingupwind/adapter: the ${kind} Function's entrypoints bundle WebAssembly (${patch.wasm
        .map((item) => item.chunkPath)
        .join(', ')}) but no Turbopack WebAssembly loader was found to rewrite`,
    );
  }
}

/** The module that publishes the WebAssembly the others read, which is ahead of them all. */
async function wasmEntry(
  blobStore: BlobStore,
  wasm: FunctionCode['wasm'],
): Promise<FunctionModule> {
  const blob = await blobStore.putText(wasmEntrySource(wasm), 'text/javascript');
  return { name: WASM_ENTRY_MODULE, type: 'esm', blob };
}

/** Register each traced data module in its original order before the Function audit. */
async function addFunctionData(
  input: BuildFunctionInput,
  modules: FunctionModule[],
  code: FunctionCode,
): Promise<void> {
  const name = nameOf(input);
  for (const manifest of input.manifests) {
    modules.push({
      name: manifest.name,
      type: 'text',
      blob: await input.blobStore.putText(manifest.contents, contentTypeFor(manifest.name)),
    });
  }
  // Prerenders and static files are already in this build's store. A split or a layout with fewer
  // bodies must not hash every byte again. Standalone Function builds may supply new blobs instead.
  const contentType = 'application/octet-stream';
  for (const blob of input.blobs) {
    modules.push({
      name: blobModuleName(blob.sha256),
      type: 'data',
      blob:
        input.blobStore.reference(blob.sha256, contentType) ??
        (await input.blobStore.put(blob.bytes, contentType)),
    });
  }
  modules.push(
    await wasmEntry(input.blobStore, code.wasm),
    ...code.wasm.map(({ module }) => module),
  );
  // `next/og`'s fallback font, when the bundle carries the library that reads it. Only then: it
  // is 126 KiB an application that renders no image never has to carry.
  const font = await ogFallbackFont(code.app.trace.patches);
  if (font !== undefined) {
    modules.push({
      name: OG_FONT_MODULE,
      type: 'data',
      blob: await input.blobStore.put(font, 'font/ttf'),
    });
  }
  // A file the application reads is found at its path in the project, which no module of the
  // Function's own may hold as well (`auditTracedFiles`).
  auditTracedFiles(name, modules, code.files);
  modules.push(...code.files);
}

/** The modules of `loaded` a Function has room for, and the packages whose files it does without. */
async function modulesWithRoom(
  input: BuildFunctionInput,
  loaded: FunctionModule[],
  code: FunctionCode,
): Promise<Pick<ReturnType<typeof withRoom>, 'leftOut' | 'modules'>> {
  // One the caller is still weighing (`deferSizeAudit`) may yet lose page bodies, or routes, instead.
  if (input.deferSizeAudit === true) return { modules: loaded, leftOut: [] };
  const { modules, wasm, leftOut } = withRoom(loaded, code);
  if (leftOut.length === 0) return { modules, leftOut };
  // What is published is what is there.
  const entry = await wasmEntry(input.blobStore, wasm);
  return { modules: modules.map((each) => (each.name === entry.name ? entry : each)), leftOut };
}

/** Why a Function would not run in a Node Container, for more than its addons; nothing where it would. */
function placementFailure(...audited: Parameters<typeof auditNativePlacement>): unknown {
  try {
    auditNativePlacement(...audited);
    return undefined;
  } catch (error) {
    if (error instanceof AuditError) return error;
    throw error;
  }
}

/**
 * Stops a build whose routes would fail on a native addon. A host with Containers takes the Function
 * on instead, where the analysis knows every load and the rest of it runs in Node.js: with the routes
 * whose pages were all made as well, which draft mode and a revalidation render again.
 */
function auditNativeAddons(
  input: BuildFunctionInput,
  native: NativeUse,
  audited: {
    readonly sources: Parameters<typeof auditNativePlacement>[1];
    readonly dependencies: BuiltFunction['dependencies'];
  },
): void {
  const name = nameOf(input);
  const inContainers = input.kind === 'app' && input.nodeContainers !== false;
  const loads = inContainers ? placeableLoads(native, certainFailures(native)) : [];
  const output = outputNameOf(input.projectDir, input.patch.distDir);
  const cause =
    loads.length === 0
      ? undefined
      : placementFailure(name, audited.sources, audited.dependencies, output);
  if (cause === undefined && loads.length > 0) throw new NativeFunctionRequiredError(loads);
  const refused = certainFailures(native, input.prerendered);
  if (refused.length > 0) {
    throw new AuditError(nativeRefusal(name, refused), cause === undefined ? {} : { cause });
  }
}

/**
 * Bundle one Function and register its modules as blobs: the upload specification, and the record
 * of what went into it — audited, so a Function that would not run fails the build.
 */
export async function buildFunction(input: BuildFunctionInput): Promise<BuiltFunction> {
  const workDir = path.join(input.outDir, 'work');
  await mkdir(workDir, { recursive: true });
  const name = nameOf(input);
  const [code, runtimeFile] = await Promise.all([
    functionCode(input, workDir),
    bundleRuntime(input, workDir),
  ]);
  const { app, edge, linked } = code;
  const { distDir } = input.patch;
  const loaded: FunctionModule[] = [
    {
      name: RUNTIME_MODULE,
      type: 'esm',
      blob: await input.blobStore.putFile(runtimeFile, contentTypeFor(runtimeFile)),
    },
    ...app.modules,
    ...(edge?.modules ?? []),
    {
      name: RUNTIME_MANIFEST_MODULE,
      type: 'text',
      blob: await input.blobStore.putText(input.runtimeManifest, 'application/json'),
    },
    ...(linked?.modules ?? []),
  ];
  await addFunctionData(input, loaded, code);
  const { modules, leftOut } = await modulesWithRoom(input, loaded, code);
  const bytes = uncompressedBytes(modules);
  // One past the limit is refused below for what it weighs uncompressed, and compressing it is the
  // longest thing left to do.
  const size: FunctionWeight =
    input.deferSizeAudit === true || bytes > MAX_FUNCTION_BYTES
      ? { bytes }
      : await functionSize(input.outDir, modules, buildCache(distDir, COMPILED_FILES));
  const recorded: BuiltFunction['dependencies'] = {
    ...functionDependencies(input.projectDir, distDir, app.trace, { modules, size }),
    ...(edge !== undefined && {
      edge: bundleDependencies(input.projectDir, distDir, edge.trace),
    }),
    ...(linked !== undefined && {
      linked: bundleDependencies(input.projectDir, distDir, linked.trace),
    }),
  };
  auditWasmLoader(name, input.patch, app.trace.patches);
  const sources: FunctionSources = {
    get app() {
      return sourceOf(input.blobStore, app);
    },
    get edge() {
      return edge && sourceOf(input.blobStore, edge);
    },
    get linked() {
      return linked && sourceOf(input.blobStore, linked);
    },
    holdersOf: holdersIn(input.projectDir, recorded),
  };
  auditNativeAddons(input, code.native, { sources, dependencies: recorded });
  const warnings = functionWarnings({
    projectDir: input.projectDir,
    audited: auditFunction(name, sources, recorded, outputNameOf(input.projectDir, distDir)),
    native: code.native,
    prerendered: input.prerendered,
    tooLarge: [...code.tooLarge, ...leftOut],
  });
  auditFunctionSize(name, { modules, size, contents: recorded }, input.deferSizeAudit === true);
  auditModuleNames(name, modules, input.deferSizeAudit === true);
  return {
    spec: {
      mainModule: RUNTIME_MODULE,
      modules,
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [
        ...FUNCTION_COMPATIBILITY_FLAGS,
        ...(input.goProxy === true ? ['request_signal_passthrough' as const] : []),
      ],
    },
    dependencies: { ...recorded, ...(warnings.length > 0 && { warnings }) },
    sourceMaps: code.sourceMaps,
    inputs: [
      ...app.trace.inputs,
      ...(edge === undefined
        ? []
        : edge.trace.inputs.map((each) => ({ ...each, edge: true as const }))),
    ],
    wasm: [
      ...input.wasm.files,
      ...[app, edge, linked].flatMap((bundle) => bundle?.trace.compiledWasmModules ?? []),
    ],
    packageFiles: code.packageFiles,
    packageModules: modulesOf(new Set(code.packageFiles.map((file) => file.name)), code.wasm),
  };
}
