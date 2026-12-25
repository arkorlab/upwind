import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
import { buildCache } from './build-cache.ts';
import {
  auditTracedFiles,
  AuditError,
  auditNativePlacement,
  auditFunctionSize,
  auditModuleNames,
  bundleDependencies,
  type FunctionDependencies,
  functionDependencies,
  type FunctionWeight,
  MAX_FUNCTION_BYTES,
  outputNameOf,
} from './dependencies.ts';
import type { EdgeInstrumentation } from './edge-instrumentation.ts';
import type { EdgeEntry } from './edge.ts';
import {
  type BundledCode,
  type FunctionCode,
  functionCode,
  nameOf,
  sourceOf,
} from './function-code.ts';
import { functionSize, uncompressedBytes } from './function-size.ts';
import type { KeptMaps } from './kept-maps.ts';
import type { TextModule } from './manifests.ts';
import { auditNativeFunction, type NativeAddonEntryTrace } from './native-addons.ts';
import { NativeFunctionRequiredError } from './native-loads.ts';
import { loadNotice } from './package-limits.ts';
import { vmNotice } from './package-vm.ts';
import {
  type AppliedPatch,
  OG_FONT_FILE,
  OG_FONT_MODULE,
  type PatchContext,
} from './patches/index.ts';
import { bundleRuntimeModule } from './runtime-bundle.ts';
import type { RustStatusFiles } from './rust-routes/status-files.ts';
import { codeModules, type SourceMapsOption } from './source-maps.ts';
import type { TracedFile } from './traced-files.ts';
import { WASM_ENTRY_MODULE, type WasmCollector } from './wasm.ts';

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
 */
export const FUNCTION_COMPATIBILITY_FLAGS: readonly WorkerCompatibilityFlag[] = [
  'nodejs_compat',
  'global_fetch_strictly_public',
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

export interface BuildFunctionInput {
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
  /** The files the entries read through `node:fs`, at their paths in the project (`traced-files.ts`). */
  readonly files: readonly TracedFile[];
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

/**
 * The runtime, made to import `wasm.mjs`: for a Function whose only WebAssembly is what its code turned
 * out to hold (`embedded-wasm.ts`), once the runtime was bundled beside that code with nothing to
 * import. First, where the runtime's own import of it is: before the code that asks for a module.
 */
async function importWasm(runtimeFile: string): Promise<void> {
  const source = await readFile(runtimeFile, 'utf8');
  await writeFile(runtimeFile, `import"./${WASM_ENTRY_MODULE}";${source}`);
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
    wasm: input.wasm.hasCandidates,
    cacheHostModule: input.cacheHostModule,
    requireBundleBlobReader: input.requireBundleBlobReader,
    cache: buildCache(input.patch.distDir),
  });
  return outFile;
}

export interface BuiltFunction {
  readonly spec: WorkerFunctionSpec;
  /** Without what it compresses to, where the Function was only weighed (`deferSizeAudit`). */
  readonly dependencies: FunctionDependencies<FunctionWeight>;
  /** What the build says of it once it is written (`reportNotices`). */
  readonly notices?: readonly string[] | undefined;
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
async function ogFallbackFont(applied: readonly AppliedPatch[]): Promise<Uint8Array | undefined> {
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
  applied: readonly AppliedPatch[],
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
  for (const blob of input.blobs) {
    modules.push({
      name: blobModuleName(blob.sha256),
      type: 'data',
      blob: await input.blobStore.put(blob.bytes, 'application/octet-stream'),
    });
  }
  modules.push(...code.wasm);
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
  auditTracedFiles(name, modules, input.files);
  for (const file of input.files) {
    modules.push({
      name: file.name,
      type: 'data',
      blob: await input.blobStore.putFile(file.filePath, contentTypeFor(file.filePath)),
    });
  }
}

/**
 * What the packages in the Function read beside their code (`package-files.ts`), as far as Cloudflare's
 * limit leaves room for it. A route that reads what was left out fails, as every such route did when
 * no package's file travelled; refused instead, a build that is good for all its other routes would
 * not be deployed at all. Answers with the names left out.
 */
async function addPackageFiles(
  input: BuildFunctionInput,
  modules: FunctionModule[],
  files: readonly TracedFile[],
): Promise<string[]> {
  const taken = new Set(modules.map((module) => module.name));
  let left = MAX_FUNCTION_BYTES - uncompressedBytes(modules);
  const leftOut: string[] = [];
  for (const file of files) {
    if (taken.has(file.name)) continue;
    const blob = await input.blobStore.putFile(file.filePath, contentTypeFor(file.filePath));
    if (blob.byteLength > left) {
      leftOut.push(file.name);
      continue;
    }
    left -= blob.byteLength;
    modules.push({ name: file.name, type: 'data', blob });
  }
  return leftOut;
}

/** What the build is to say of a Function that was made, but may not do all it was asked for. */
function noticesOf(name: string, code: FunctionCode, leftOut: readonly string[]): string[] {
  const told = [
    vmNotice(code.vmImporters),
    loadNotice([...code.app.trace.dynamicLoads, ...(code.linked?.trace.dynamicLoads ?? [])]),
  ];
  return [
    ...(leftOut.length === 0
      ? []
      : [
          `@stayingupwind/adapter: the ${name} Function has no room for ${leftOut.join(', ')}: a request that reads one fails`,
        ]),
    ...told.filter((notice) => notice !== undefined),
  ];
}

/**
 * Bundle one Function and register its modules as blobs: the upload specification, and the record
 * of what went into it — audited, so a Function that would not run fails the build.
 */
export async function buildFunction(input: BuildFunctionInput): Promise<BuiltFunction> {
  const workDir = path.join(input.outDir, 'work');
  await mkdir(workDir, { recursive: true });
  const name = nameOf(input);
  // Asked before the code is bundled, as the runtime's bundle asks it.
  const importsWasm = input.wasm.hasCandidates;
  const [code, runtimeFile] = await Promise.all([
    functionCode(input, workDir),
    bundleRuntime(input, workDir),
  ]);
  if (!importsWasm && code.wasm.length > 0) {
    await importWasm(runtimeFile);
  }
  const { app, edge, linked } = code;
  const { distDir } = input.patch;
  const modules: FunctionModule[] = [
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
  await addFunctionData(input, modules, code);
  const leftOut = await addPackageFiles(input, modules, code.packageFiles);
  const size: FunctionWeight =
    input.deferSizeAudit === true
      ? { bytes: uncompressedBytes(modules) }
      : await functionSize(input.outDir, modules);
  const dependencies: BuiltFunction['dependencies'] = {
    ...functionDependencies(input.projectDir, distDir, app.trace, { modules, size }),
    ...(edge !== undefined && {
      edge: bundleDependencies(input.projectDir, distDir, edge.trace),
    }),
    ...(linked !== undefined && {
      linked: bundleDependencies(input.projectDir, distDir, linked.trace),
    }),
  };
  auditWasmLoader(name, input.patch, app.trace.patches);
  const sources = {
    app: sourceOf(input.blobStore, app),
    ...(edge !== undefined && { edge: sourceOf(input.blobStore, edge) }),
    ...(linked !== undefined && { linked: sourceOf(input.blobStore, linked) }),
  };
  if (code.native.length > 0) {
    auditNativePlacement(name, sources, dependencies, outputNameOf(input.projectDir, distDir));
    if (input.kind !== 'app')
      throw new AuditError(
        `Native Node.js addons are unsupported in the ${input.kind} Function; automatic Container placement is limited to app Functions`,
      );
    throw new NativeFunctionRequiredError(code.native);
  }
  auditNativeFunction({
    name,
    sources,
    dependencies,
    output: outputNameOf(input.projectDir, distDir),
    entryTraces: input.entryTraces ?? [],
  });
  auditFunctionSize(name, { modules, size }, input.deferSizeAudit === true);
  auditModuleNames(name, modules, input.deferSizeAudit === true);
  return {
    spec: {
      mainModule: RUNTIME_MODULE,
      modules,
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [
        ...FUNCTION_COMPATIBILITY_FLAGS,
        ...(input.goRoutes === true || input.goProxy === true
          ? ['enable_request_signal' as const]
          : []),
        ...(input.goProxy === true ? ['request_signal_passthrough' as const] : []),
      ],
    },
    dependencies,
    notices: noticesOf(name, code, leftOut),
    sourceMaps: code.sourceMaps,
    inputs: [
      ...app.trace.inputs,
      ...(edge === undefined
        ? []
        : edge.trace.inputs.map((each) => ({ ...each, edge: true as const }))),
    ],
  };
}
