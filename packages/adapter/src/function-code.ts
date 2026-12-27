import { constants } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { FunctionModule, SourceMapRef } from '@stayingupwind/core/bundle';
import { type OutputChunk, type OutputOptions, rolldown } from 'rolldown';

import { type AppBundleSinks, appBundleOptions, type ReportedByFile } from './app-bundle.ts';
import { appEntrySource } from './app-entry.ts';
import { type BlobStore, contentTypeFor } from './blobs.ts';
import { buildCache, COMPILED_FILES } from './build-cache.ts';
import { buildPaths } from './build-paths.ts';
import {
  apartFrom,
  assembled,
  type CompiledFile,
  FilesApart,
  type Reports,
} from './compiled-files.ts';
import { composedMap } from './composed-map.ts';
import { bundled, type RecordedTrace } from './dependencies.ts';
import { dynamicLoadsInChunk } from './dynamic-loads.ts';
import { bundleEdge } from './edge.ts';
import { carried } from './embedded-wasm.ts';
import { forbiddenInChunks } from './forbidden-code.ts';
import { uncompressedBytes } from './function-size.ts';
import type { BuildFunctionInput } from './function.ts';
import { APP_MODULE } from './generated-modules.ts';
import { KeptFiles, type Reported } from './kept-files.ts';
import { bundleLinkedExternals, type LinkedExternals } from './linked-externals.ts';
import { type NativeLoad, nativeLoadsPlugin } from './native-loads.ts';
import { tracerApiModulesOnce } from './otel-chunks.ts';
import { type PageRuntimeRequire, withPageRuntimeAsReact } from './page-runtime-react.ts';
import { auditExternalPagesApiDist } from './patches/external-pages-api-dist.ts';
import { FUNCTION_BANNER, type PatchContext } from './patches/index.ts';
import { runtimesOf, tracedRuntimes } from './route-runtimes.ts';
import {
  carriesMaps,
  codeModules,
  functionSourceMaps,
  inputMapOf,
  SOURCE_MAP_SUFFIX,
  sourcemapOutput,
} from './source-maps.ts';
import { namesDeclaration } from './stray-declarations.ts';
import { WASM_ENTRY_MODULE, type WasmCollector, wasmEntrySource, wasmModuleName } from './wasm.ts';

/**
 * What a Function is given beside its code: data that goes into modules of its own, where the runtime
 * reads a page's body (`requireBundleBlobReader`), and what is done about its size once it is built.
 */
const BESIDE_THE_CODE = [
  'blobs',
  'deferSizeAudit',
  'manifests',
  'requireBundleBlobReader',
  'runtimeManifest',
] as const satisfies readonly (keyof BuildFunctionInput)[];

/** What a Function's code is bundled from, which is all the rest. */
type FunctionCodeInput = Omit<BuildFunctionInput, (typeof BESIDE_THE_CODE)[number]>;

/** One bundle of a Function's code: the modules it is uploaded as, and what went into it. */
interface CodeBundle {
  readonly modules: readonly FunctionModule[];
  readonly trace: RecordedTrace;
  /** Whether it names a declaration file, which the strays of a trace are for (`carriedFiles`). */
  readonly namesDeclarations: boolean;
}

/** A Function's code as it was bundled, whatever data goes beside it. */
export interface FunctionCode {
  readonly app: CodeBundle;
  readonly edge: CodeBundle | undefined;
  /** The packages the chunks import from `.next/node_modules`. */
  readonly linked: CodeBundle | undefined;
  readonly native: readonly NativeLoad[];
  /** The WebAssembly its bundles read, after the module that publishes it to them. */
  readonly wasm: readonly FunctionModule[];
  readonly sourceMaps: SourceMapRef[];
}

/**
 * The code of each app Function a build has bundled, by what it was bundled from (`codeKey`).
 *
 * A Function may be built again with the code it had: past the size limit, with fewer page bodies
 * beside it (`withinTheLimit`), or next to a Container, with a manifest that says which routes went
 * there (`nativeFunctionLayout`). Bundling is most of what building one takes, and what it is bundled
 * from is the build's own files, which nothing changes while its Functions are laid out.
 */
export type BundledCode = Map<string, Promise<FunctionCode>>;

export function nameOf(input: Pick<BuildFunctionInput, 'kind' | 'name'>): string {
  return input.name ?? input.kind;
}

/**
 * The app Function's code: Next.js's CommonJS output, bundled by Rolldown into one CommonJS module
 * with the patches applied as each file is loaded. Rolldown's output is 5% smaller than esbuild's
 * for the same graph and comes 40% sooner; the runtime bundle is
 * Rolldown's as well (`bundleRuntime`). Whitespace and syntax are minified, and the local names of
 * the CommonJS modules bundled from a package's own files, one module at a time
 * (`manglePackagesPlugin`); no function or class is renamed, and nothing of Turbopack's: the audit
 * reads it by its names.
 */
async function bundleApp(
  input: FunctionCodeInput,
  workDir: string,
): Promise<{
  outFile: string;
  trace: RecordedTrace;
  namesDeclarations: boolean;
  linked: ReadonlySet<string>;
  native: readonly NativeLoad[];
}> {
  const entryFile = path.join(workDir, `${nameOf(input)}-entry.cjs`);
  const outFile = path.join(workDir, `${nameOf(input)}-${APP_MODULE}`);
  await writeFile(
    entryFile,
    appEntrySource(input.entries, buildPaths(input.projectDir, input.patch.distDir)),
  );
  // The middleware's Function, with the page runtime as React alone where that is enough.
  const native = nativeLoadsPlugin(input.entryTraces ?? [], {
    placementProbe: input.kind === 'app',
  });
  const { chunk, sinks, apart } =
    input.kind === 'middleware'
      ? await withPageRuntimeAsReact(
          (reactOnly) => writeAppBundle(input, entryFile, outFile, { reactOnly, native }),
          input.patch.chunks,
        )
      : await writeAppBundle(input, entryFile, outFile, { reactOnly: false, native });
  // The bundle lists a file compiled apart by what stands in for it: what it is of the Function is
  // what it was compiled to.
  const compiled = new Map(apart.map((file) => [file.file, file]));
  const forbidden = new Set(apart.flatMap((file) => file.forbidden));
  for (const each of forbiddenInChunks([chunk])) forbidden.add(each);
  return {
    outFile,
    trace: {
      inputs: Object.entries(chunk.modules).map(
        ([file, module]) => compiled.get(file)?.input ?? bundled(file, module),
      ),
      externals: [...sinks.externals],
      patches: sinks.patches,
      stubs: sinks.stubs,
      wasmModules: sinks.wasm,
      ...carried(input.wasm, sinks.embedded),
      dynamicLoads: [...apart.flatMap((file) => file.dynamicLoads), ...dynamicLoadsInChunk(chunk)],
      forbidden: [...forbidden],
    },
    namesDeclarations: namesDeclaration(chunk.code) || apart.some((file) => file.namesDeclarations),
    linked: sinks.linked,
    native: await native.retained(
      chunk,
      apart.map(({ code }) => code),
    ),
  };
}

/** Takes what was reported of `file` out of `reported`, which the plugins of a bundle add to. */
function forgetIn(reported: { readonly file: string }[], file: string): void {
  const kept = reported.filter((each) => each.file !== file);
  reported.splice(0, reported.length, ...kept);
}

/**
 * One bundle of the app Function's code, written to `outFile`: with the page runtime as React alone
 * (`reactOnly`), every require of it then kept in `pageRuntime` for `bundleApp` to judge. The files
 * the build wrote are compiled apart from it (`compiled-files.ts`), and are in `outFile` with it; not
 * the middleware's, of which there are few, and whose requires of the page runtime are judged in
 * the bundle that follows them.
 */
async function writeAppBundle(
  input: FunctionCodeInput,
  entryFile: string,
  outFile: string,
  options: { readonly reactOnly: boolean; readonly native: ReturnType<typeof nativeLoadsPlugin> },
): Promise<{
  readonly chunk: OutputChunk;
  readonly apart: readonly CompiledFile[];
  readonly sinks: AppBundleSinks;
  readonly pageRuntime: readonly PageRuntimeRequire[];
}> {
  const { reactOnly, native } = options;
  const { patch } = input;
  const maps = carriesMaps(input.sourceMaps);
  const otelModules = tracerApiModulesOnce(patch.chunks);
  const pageRuntime: PageRuntimeRequire[] = [];
  /** The options of a bundle of this code, with what its plugins report kept to itself. */
  const compiling = () => {
    const byFile: ReportedByFile = { linked: [], read: [], unresolved: [] };
    const sinks: AppBundleSinks = {
      patches: [],
      stubs: [],
      externals: new Set(),
      wasm: [],
      embedded: [],
      linked: new Set(),
      byFile,
    };
    const context = {
      patch,
      otelModules,
      nativeCapabilities: native.plugin,
      wasm: input.wasm,
      ...(maps && { sourceMaps: true, keptMaps: input.keptMaps }),
      ...(input.kind === 'workflow' && { workflowFunction: true }),
      ...(input.previewData === false && { previewData: false }),
      ...(reactOnly && { pageRuntime }),
    };
    return {
      sinks,
      input: appBundleOptions(input.projectDir, entryFile, context, sinks),
      reports: reportsIn(sinks, byFile, native.analysed),
    };
  };
  const { sinks, input: bundleOptions, reports } = compiling();
  const written = {
    format: 'cjs',
    // Not mangled as a whole: most of it was minified by the build already, under names a
    // prerender's postponed state is read back by (`manglePackagesPlugin`, which renames what is
    // worth renaming one module at a time).
    minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
    charset: 'ascii',
    comments: { legal: false },
    ...sourcemapOutput(maps),
  } as const satisfies OutputOptions;
  const entries = input.entries.map(({ filePath }) => filePath);
  // Where a map's sources are is written from where the map is.
  const mapped = maps && path.relative(path.dirname(outFile), patch.distDir);
  const kept = new KeptFiles(buildCache(patch.distDir, COMPILED_FILES), {
    distDir: patch.distDir,
    options: JSON.stringify([
      written,
      bundleOptions.transform,
      compiledFor(input),
      mapped,
      native.analyses,
    ]),
    otelModules,
    mapOf: async (file, source) => (maps ? inputMapOf(file, source, input.keptMaps) : undefined),
  });
  const runtimes = tracedRuntimes(input.entryTraces ?? []);
  const files = await FilesApart.of(
    input.kind === 'middleware' ? [] : [...apartFrom(patch, entries), ...runtimes],
    patch.distDir,
    {
      input: bundleOptions,
      output: { ...written, dir: path.dirname(outFile) },
      reports,
      kept,
    },
  );
  await using bundle = await rolldown({
    ...bundleOptions,
    plugins: [files.plugin, bundleOptions.plugins],
  });
  const [{ output }] = await Promise.all([
    bundle.generate({
      ...written,
      file: outFile,
      // One file, so an `import()` the bundler can follow — `@vercel/og`'s edge build, which the
      // `vercel-og` patch turns Turbopack's external into — is inlined into it rather than split
      // out into a chunk the Function would have to load. It stays lazy: the module it names is
      // wrapped in an initializer the `import()` runs, so the library is evaluated by the first
      // request that renders an image and by no other.
      codeSplitting: false,
      banner: FUNCTION_BANNER,
    }),
    files.startWith(runtimesOf(entries, patch.distDir, runtimes), compiling()),
  ]);
  const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
  if (chunk === undefined) {
    throw new Error(`@stayingupwind/adapter: the ${nameOf(input)} Function bundled to no chunk`);
  }
  const compiled = files.askedForBy(chunk);
  const pieces = [...assembled(compiled, { text: chunk.code, map: chunk.map?.toString() })];
  await writeFile(
    outFile,
    pieces.map(({ text }) => text),
  );
  const map = maps ? composedMap(pieces, path.basename(outFile)) : undefined;
  if (map !== undefined) await writeFile(`${outFile}${SOURCE_MAP_SUFFIX}`, map);
  return { chunk, apart: compiled.map(([, file]) => file), sinks, pageRuntime };
}

/**
 * What of the build's context the patches of a file compiled apart read, beside the file: the
 * WebAssembly a chunk's loader may be asked for, the engine a workflow Function carries, and the
 * module that a route's runtime loads the cache handlers of the application from. It is in the name
 * such a file is kept under (`compiledFor`).
 */
const READ_BY_PATCHES = [
  'cacheHandlers',
  'wasm',
  'workflowEngine',
] as const satisfies readonly (keyof PatchContext)[];

/** What, beside the bundler's own options, the server files of a Function are compiled for. */
function compiledFor({ kind, patch, previewData }: FunctionCodeInput): unknown {
  return [kind, previewData, patch.bundler, ...READ_BY_PATCHES.map((field) => patch[field])];
}

/** What the plugins reported of each file into `sinks`, for the files compiled apart. */
function reportsIn(
  sinks: AppBundleSinks,
  byFile: ReportedByFile,
  analysed: ReadonlySet<string>,
): Reports {
  const inTheKey: ReadonlySet<string> = new Set(READ_BY_PATCHES);
  const idsOf = (file: string, kind: keyof ReportedByFile): string[] => {
    const own = byFile[kind].filter((each) => each.file === file);
    return [...new Set(own.map(({ id }) => id))];
  };
  const embeddedIn = (file: string): Reported['embedded'] => {
    return sinks.embedded
      .filter((each) => each.file === file)
      .map(({ sha256, bytes }) => ({ sha256, base64: Buffer.from(bytes).toString('base64') }));
  };
  return {
    forget(file) {
      forgetIn(sinks.patches, file);
      forgetIn(sinks.embedded, file);
    },
    isWhole: (file) =>
      !analysed.has(file) && idsOf(file, 'read').every((field) => inTheKey.has(field)),
    of(file) {
      const patches = sinks.patches.filter((applied) => applied.file === file);
      return {
        patches: patches.map(({ patch, result: { edits, notes } }) => ({ patch, edits, notes })),
        embedded: embeddedIn(file),
        linked: idsOf(file, 'linked'),
        unresolved: idsOf(file, 'unresolved'),
      };
    },
    again(file, { patches, embedded, linked, unresolved }) {
      for (const { patch, ...result } of patches) sinks.patches.push({ patch, file, result });
      for (const { sha256, base64 } of embedded) {
        sinks.embedded.push({ file, sha256, bytes: new Uint8Array(Buffer.from(base64, 'base64')) });
      }
      for (const id of linked) sinks.linked.add(id);
      for (const id of unresolved) sinks.externals.add(id);
    },
  };
}

/** The packages the chunks import from `.next/node_modules`, as modules of the Function's. */
async function linkedModules(
  blobStore: BlobStore,
  linked: LinkedExternals,
): Promise<FunctionModule[]> {
  return Promise.all(
    linked.modules.map(async (module) => {
      return {
        name: module.name,
        type: 'esm' as const,
        blob: await blobStore.putFile(module.file, 'text/javascript'),
      };
    }),
  );
}

/**
 * The WebAssembly the bundles read, as modules of the Function's, after the one that publishes it
 * (`wasmEntrySource`): stored, and not kept in memory for every Function of a build that splits its
 * routes.
 */
async function wasmModules(blobStore: BlobStore, wasm: WasmCollector): Promise<FunctionModule[]> {
  const read = wasm.modules;
  const modules: FunctionModule[] = [
    {
      name: WASM_ENTRY_MODULE,
      type: 'esm',
      blob: await blobStore.putText(wasmEntrySource(read), 'text/javascript'),
    },
  ];
  for (const module of read) {
    modules.push({
      name: wasmModuleName(module.sha256),
      type: 'wasm',
      blob: await blobStore.put(module.bytes, 'application/wasm'),
    });
  }
  return modules;
}

/** The maps of a Function's own code, as the host asked for them: none, whole, or the project's. */
async function builtSourceMaps(
  input: FunctionCodeInput,
  built: {
    readonly name: string;
    readonly app: string;
    readonly edge: string | undefined;
  },
): Promise<SourceMapRef[]> {
  if (!carriesMaps(input.sourceMaps)) {
    return [];
  }
  const project =
    input.sourceMaps === 'project'
      ? { projectDir: input.projectDir, distDir: input.patch.distDir, outDir: input.outDir }
      : undefined;
  return functionSourceMaps(
    input.blobStore,
    built.name,
    { app: built.app, edge: built.edge },
    project,
  );
}

/** Bundle a Function's code and register its modules as blobs. */
async function bundleCode(input: FunctionCodeInput, workDir: string): Promise<FunctionCode> {
  const { blobStore } = input;
  const { distDir } = input.patch;
  const name = nameOf(input);
  const names = codeModules(name);
  const [app, edge] = await Promise.all([
    bundleApp(input, workDir),
    input.edgeEntries.length === 0
      ? undefined
      : bundleEdge({
          kind: name,
          projectDir: input.projectDir,
          distDir,
          workDir,
          entries: input.edgeEntries,
          wasm: input.wasm,
          instrumentation: input.edgeInstrumentation,
          ...(carriesMaps(input.sourceMaps) && { sourceMaps: true, keptMaps: input.keptMaps }),
        }),
  ]);
  auditExternalPagesApiDist(input.projectDir, distDir, input.entries, app.trace.patches);
  // What the chunks import from `.next/node_modules`, named only once the app bundle has run.
  const linked = await bundleLinkedExternals({
    projectDir: input.projectDir,
    repoRoot: input.repoRoot,
    files: input.files,
    distDir,
    workDir,
    kind: name,
    ids: app.linked,
    wasm: input.wasm,
  });
  const registered = async (
    module: string,
    { outFile, trace, namesDeclarations }: Omit<CodeBundle, 'modules'> & { outFile: string },
  ): Promise<CodeBundle> => {
    const blob = await blobStore.putFile(outFile, contentTypeFor(outFile));
    return { modules: [{ name: module, type: 'commonjs', blob }], trace, namesDeclarations };
  };
  return {
    app: await registered(names.app, app),
    edge: edge === undefined ? undefined : await registered(names.edge, edge),
    linked: linked && { ...linked, modules: await linkedModules(blobStore, linked) },
    native: app.native,
    wasm: await wasmModules(blobStore, input.wasm),
    // A Function whose routes go to a Container instead is uploaded nowhere, and has no use for maps.
    sourceMaps:
      app.native.length > 0
        ? []
        : await builtSourceMaps(input, { name, app: app.outFile, edge: edge?.outFile }),
  };
}

/**
 * What says nothing of the code that the rest does not: the same for every Function of a build, or
 * read out of the build for the routes a Function has.
 */
const SAID_BY_THE_REST = [
  'blobStore',
  'bundled',
  'entryTraces',
  'keptMaps',
  'wasm',
] as const satisfies readonly (keyof FunctionCodeInput)[];
const NOT_IN_THE_KEY: ReadonlySet<string> = new Set([BESIDE_THE_CODE, SAID_BY_THE_REST].flat());

/**
 * What tells the code of one Function of a build from another's: its routes, by the ids of their
 * traces, and every field of its input that is not named above, so that one added later is in it.
 * What JSON leaves out says no more: a `Map` and a `Set` of the patches' context are read out of the
 * chunks, which it does not, and the strays (`FilesRead`) are data, whatever the code is.
 */
function codeKey(input: BuildFunctionInput): string {
  const fields = Object.entries(input).filter(([field]) => !NOT_IN_THE_KEY.has(field));
  return JSON.stringify([input.entryTraces?.map(({ id }) => id), fields]);
}

/** A Function's code, bundled unless this build has bundled the same already (`BundledCode`). */
export async function functionCode(
  input: BuildFunctionInput,
  workDir: string,
): Promise<FunctionCode> {
  if (input.bundled === undefined) {
    return bundleCode(input, workDir);
  }
  const key = codeKey(input);
  const code = input.bundled.get(key) ?? bundleCode(input, workDir);
  input.bundled.set(key, code);
  return code;
}

/**
 * The source of one bundle, as the audit reads it; `undefined` for one longer than V8 lets a string
 * be, which is eight times what a Function may weigh.
 */
export function sourceOf(
  blobStore: BlobStore,
  { modules }: Pick<CodeBundle, 'modules'>,
): string | undefined {
  return uncompressedBytes(modules) > constants.MAX_STRING_LENGTH
    ? undefined
    : modules.map(({ blob }) => blobStore.text(blob)).join('\n');
}
