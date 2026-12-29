import { realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { type OutputChunk, type OutputOptions, rolldown } from 'rolldown';

import {
  type AppBundleContext,
  type AppBundleSinks,
  appBundleOptions,
  type ImportedWasm,
  type ReportedByFile,
} from './app-bundle.ts';
import { appEntrySource } from './app-entry.ts';
import { buildCache, COMPILED_FILES } from './build-cache.ts';
import { buildPaths, realPath } from './build-paths.ts';
import {
  apartFrom,
  assembled,
  FilesApart,
  type PlacedFile,
  type Reports,
} from './compiled-files.ts';
import { composedMap } from './composed-map.ts';
import type { RecordedTrace } from './dependencies.ts';
import { asKeptWasm } from './embedded-wasm.ts';
import { type FunctionCodeInput, nameOf } from './function-code-input.ts';
import { APP_MODULE } from './generated-modules.ts';
import { type BundleOptions, KeptBundle } from './kept-bundle.ts';
import { KeptFiles } from './kept-files.ts';
import {
  type NativeAddons,
  nativeAddons,
  nativeStandIns,
  type NativeUse,
  NO_ADDONS,
  speaksOfAddons,
} from './native-packages.ts';
import { tracerApiModulesOnce } from './otel-chunks.ts';
import { type OwnCode, ownCodeOf, renamed, traceOf } from './own-code.ts';
import { packagesNamed } from './package-files.ts';
import { librariesIn } from './package-paths.ts';
import { type PageRuntimeRequire, withPageRuntimeAsReact } from './page-runtime-react.ts';
import { FUNCTION_BANNER, type PatchContext } from './patches/index.ts';
import type { Places } from './places.ts';
import { runtimesOf, tracedRuntimes } from './route-runtimes.ts';
import { carriesMaps, inputMapOf, SOURCE_MAP_SUFFIX, sourcemapOutput } from './source-maps.ts';
import { arkorWasmGlobal, type WasmCollector } from './wasm.ts';
import { vmIsTheSdksOnce } from './workflow-vm.ts';

/**
 * The code of an app Function: Next.js's CommonJS output, bundled by Rolldown into one CommonJS module
 * with the patches applied as each file is loaded. Rolldown's output is 5% smaller than esbuild's
 * for the same graph and comes 40% sooner; the runtime bundle is
 * Rolldown's as well (`bundleRuntime`). Whitespace and syntax are minified, and the local names of
 * the CommonJS modules bundled from a package's own files, one module at a time
 * (`manglePackagesPlugin`); no function or class is renamed, and nothing of Turbopack's: the audit
 * reads it by its names.
 *
 * It is in two parts. The files `next build` wrote are compiled each by itself (`compiled-files.ts`),
 * and are what an application changes from one build to the next. Around them is one bundle of what
 * they ask for: Next.js's modules, and the packages'. Of a file it has no more than which modules
 * those are, so most edits leave it as it was, and the one an earlier build made is this one's
 * (`kept-bundle.ts`).
 */

/** A Function's own code, once it is written. */
export interface AppCode {
  readonly outFile: string;
  readonly trace: RecordedTrace;
  readonly namesDeclarations: boolean;
  /** The packages the chunks import from `.next/node_modules`. */
  readonly linked: ReadonlySet<string>;
  /** The packages it has a path into (`package-files.ts`). */
  readonly named: ReadonlySet<string>;
  readonly native: NativeUse;
}

/** The two parts of the code: the bundle, and the files compiled apart that are asked for in it. */
interface CodeParts {
  readonly own: OwnCode;
  readonly apart: readonly PlacedFile[];
  readonly native: NativeUse;
}

/** What the code is made from, and how. */
interface Making {
  readonly input: FunctionCodeInput;
  /** Where the bundle begins, and the module that the code is written as. */
  readonly entryFile: string;
  readonly outFile: string;
  readonly addons: NativeAddons;
  /** With React alone in place of the page runtime, every require of which is then reported. */
  readonly reactOnly: boolean;
}

/** The options of one bundle of this code, and what its plugins report of it. */
interface Compiling {
  readonly input: BundleOptions;
  readonly sinks: AppBundleSinks & { readonly byFile: ReportedByFile };
  readonly pageRuntime: readonly PageRuntimeRequire[];
  readonly reports: Reports;
}

export async function bundleApp(input: FunctionCodeInput, workDir: string): Promise<AppCode> {
  const entryFile = await writtenEntry(input, workDir);
  const outFile = path.join(workDir, `${nameOf(input)}-${APP_MODULE}`);
  const addons = nativeAddons(input.entryTraces ?? [], input.projectDir);
  const make = async (reactOnly: boolean): Promise<CodeParts> =>
    codeParts({ input, entryFile, outFile, addons, reactOnly });
  // The middleware's Function, with the page runtime as React alone where that is enough.
  const { own, apart, native } =
    input.kind === 'middleware'
      ? await withPageRuntimeAsReact(make, input.patch.chunks, buildCache(input.patch.distDir))
      : await make(false);
  const name = path.basename(outFile);
  const pieces = [...assembled(apart, { text: own.code, map: own.map })];
  await writeFile(outFile, [...pieces.map(({ text }) => text), nativeStandIns(native, name)]);
  const map = carriesMaps(input.sourceMaps) ? composedMap(pieces, name) : undefined;
  if (map !== undefined) await writeFile(`${outFile}${SOURCE_MAP_SUFFIX}`, map);
  const compiled = apart.map(([, file]) => file);
  const linked = [own, ...compiled.map(({ reported }) => reported)].flatMap((each) => each.linked);
  const named = [own.named, ...compiled.map(({ code }) => [...packagesNamed(code)])].flat();
  return {
    outFile,
    trace: traceOf(own, compiled, input.wasm),
    namesDeclarations: own.namesDeclarations || compiled.some((file) => file.namesDeclarations),
    linked: new Set(linked),
    named: new Set(named),
    native,
  };
}

/**
 * Writes the module that the bundle begins with, which has each route's by where it is from here: the
 * same text in every checkout of a project, for the bundle of one to be another's.
 */
async function writtenEntry(input: FunctionCodeInput, workDir: string): Promise<string> {
  const file = path.join(workDir, `${nameOf(input)}-entry.cjs`);
  const from = await realpath(workDir);
  const fromHere = (module: string): string => {
    const relative = path.relative(from, realPath(module)).split(path.sep).join('/');
    // One on another drive has no name but its own.
    return relative.startsWith('../') || path.isAbsolute(relative) ? relative : `./${relative}`;
  };
  const entries = input.entries.map(({ id, filePath, registration }) => {
    return {
      id,
      filePath: fromHere(filePath),
      registration: registration === undefined ? undefined : fromHere(registration),
    };
  });
  await writeFile(file, appEntrySource(entries, buildPaths(input.projectDir, input.patch.distDir)));
  return file;
}

/**
 * The parts that the code is written from: with the bundle an earlier build kept, where it is the one
 * this build would make, and otherwise with one made now.
 */
async function codeParts(making: Making): Promise<CodeParts> {
  const { input, outFile, addons, reactOnly } = making;
  const { distDir } = input.patch;
  const maps = carriesMaps(input.sourceMaps);
  const runtimes = tracedRuntimes(input.entryTraces ?? []);
  const serverFiles = apartFrom(
    input.patch,
    input.entries.map(({ filePath }) => filePath),
  );
  const apart = [...serverFiles, ...runtimes];
  const otelModules = tracerApiModulesOnce(input.patch.chunks);
  const compiling = compilingFor(making, serverFiles, otelModules);
  const asking = compiling().input;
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
  // Where a map's sources are is written from where the map is.
  const mapped = maps && path.relative(path.dirname(outFile), distDir);
  const hasAddons = addons.traced.length > 0;
  const compiledWith = [written, asking.transform, compiledFor(input), mapped, hasAddons];
  const cache = buildCache(distDir, COMPILED_FILES);
  const files = await FilesApart.of(apart, distDir, {
    compiling,
    output: { ...written, dir: path.dirname(outFile) },
    kept: new KeptFiles(cache, {
      distDir,
      options: JSON.stringify(compiledWith),
      otelModules,
      mapOf: async (file, source) => (maps ? inputMapOf(file, source, input.keptMaps) : undefined),
    }),
  });
  // With a map it comes of more files than are in it.
  const kept = maps
    ? undefined
    : new KeptBundle<OwnCode>(cache, distDir, (places) => {
        return [
          madeWith(input, places),
          reactOnly,
          written,
          asking.transform,
          addons.traced.map((file) => places.of(file)),
        ];
      });
  const made = await kept?.recall(asking, files);
  const again = kept && made && partsOf(made, { places: kept.places, files, wasm: input.wasm });
  return again ?? (await bundledNow(making, { compiling, files, kept, runtimes, written }));
}

/** The parts with a bundle that was kept, unless what it leaves to this build to say is otherwise. */
function partsOf(
  made: OwnCode,
  { places, files, wasm }: { places: Places; files: FilesApart; wasm: WasmCollector },
): CodeParts | undefined {
  const own = renamed(made, (place) => places.at(place));
  const apart = files.among(new Set(own.inputs.map(({ file }) => file)));
  // Who loads it, and with what around the load, is read out of the bundle (`native-packages.ts`).
  const needsAddon = apart.some(([, { code }]) => speaksOfAddons(code));
  return needsAddon || !isOffered(own.wasm, wasm) ? undefined : { own, apart, native: NO_ADDONS };
}

/**
 * Whether the Function is offered each `.wasm` file the code imports, as it was: the global that is
 * read in its place is named for what was in it.
 */
function isOffered(imported: readonly ImportedWasm[], wasm: WasmCollector): boolean {
  return imported.every(({ file, global }) => arkorWasmGlobal(wasm.shaFor(file) ?? '') === global);
}

/** The parts with a bundle made by this build, and kept for the next where it says all it came of. */
async function bundledNow(
  { input, outFile, addons }: Making,
  {
    compiling,
    files,
    kept,
    runtimes,
    written,
  }: {
    readonly compiling: (onRead?: AppBundleSinks['onRead']) => Compiling;
    readonly files: FilesApart;
    readonly kept: KeptBundle<OwnCode> | undefined;
    readonly runtimes: readonly string[];
    readonly written: OutputOptions;
  },
): Promise<CodeParts> {
  const {
    input: options,
    sinks,
    pageRuntime,
  } = compiling((file, text) => kept?.hasRead(file, text));
  const apartIn = ({ modules }: OutputChunk): PlacedFile[] =>
    files.among(new Set(Object.keys(modules)));
  await using bundle = await rolldown({
    ...options,
    plugins: [
      kept?.plugin,
      files.plugin,
      ...options.plugins,
      addons.reading((chunk) => apartIn(chunk).map(([, file]) => file)),
    ],
  });
  const entries = input.entries.map(({ filePath }) => filePath);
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
    files.startWith(runtimesOf(entries, input.patch.distDir, runtimes)),
  ]);
  const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
  if (chunk === undefined) {
    throw new Error(`@stayingupwind/adapter: the ${nameOf(input)} Function bundled to no chunk`);
  }
  const own = ownCodeOf(chunk, sinks, pageRuntime, (file) => files.has(file));
  const apart = apartIn(chunk);
  const native = addons.use();
  const isKnown =
    native.packages.length === 0 &&
    [...native.sites].every(([, sites]) => sites.length === 0) &&
    // Nor one that has a file in it that was looked beside, or one of the build's.
    sinks.byFile.inspected.size === 0 &&
    own.inputs.every(({ file }) => files.has(file) || !addons.analysed.has(file)) &&
    own.inputs.filter(({ file }) => files.has(file)).length === apart.length;
  if (kept !== undefined && isKnown) kept.keep(renamed(own, (id) => kept.places.of(id)));
  return { own, apart, native };
}

/**
 * All that the bundle comes of beside the files in it and the bundler's options, every path by its
 * place: another checkout has the same.
 */
function madeWith(input: FunctionCodeInput, places: Places): unknown {
  const { patch } = input;
  const placeOf = (file: string | undefined): string => (file === undefined ? '' : places.of(file));
  /**
   * What other modules of the Function come of, and what it is left to the build that has a kept
   * bundle to say: the WebAssembly it is offered (`isOffered`), and which files are compiled apart,
   * by what stands in for each. Of its traces, the addons are said beside this. One with a map is not
   * kept.
   */
  type NotBundled =
    | 'blobStore'
    | 'bundled'
    | 'cacheHostModule'
    | 'clientAssetPrefix'
    | 'edgeEntries'
    | 'edgeInstrumentation'
    | 'entryTraces'
    | 'goProxy'
    | 'goRoutes'
    | 'keptMaps'
    | 'nodeContainers'
    | 'outDir'
    | 'prerendered'
    | 'pythonRoutes'
    | 'rustStatusFiles'
    | 'sourceMaps'
    | 'wasm'
    | 'withStrays'
    | 'workflowSdk';
  return {
    kind: input.kind,
    name: nameOf(input),
    projectDir: places.of(input.projectDir),
    repoRoot: placeOf(input.repoRoot),
    entries: input.entries.map(({ id, filePath, registration }) => {
      return {
        id,
        filePath: places.of(filePath),
        registration: placeOf(registration),
      };
    }),
    files: [...librariesIn(input.files)].map(([directory, name]) => [places.of(directory), name]),
    previewData: input.previewData,
    patch: {
      bundler: patch.bundler,
      projectDir: places.of(patch.projectDir),
      distDir: places.of(patch.distDir),
      chunks: patch.chunks.map((chunk) => places.of(chunk)),
      copies: [...(patch.copies ?? [])].map((pair) => pair.map((chunk) => places.of(chunk))),
      instrumentation: placeOf(patch.instrumentation),
      cacheHandlers: placeOf(patch.cacheHandlers),
      wasm: patch.wasm,
      workflowEngine: patch.workflowEngine,
    } satisfies Record<keyof PatchContext, unknown>,
  } satisfies Record<Exclude<keyof FunctionCodeInput, NotBundled>, unknown>;
}

/** The options of a bundle of this code, each time with what its plugins report kept to itself. */
function compilingFor(
  { input, entryFile, addons, reactOnly }: Making,
  serverFiles: readonly string[],
  otelModules: () => Promise<ReadonlySet<number>>,
): (onRead?: AppBundleSinks['onRead']) => Compiling {
  const { patch } = input;
  const context: AppBundleContext = {
    patch,
    otelModules,
    repoRoot: input.repoRoot,
    files: input.files,
    native: addons.plugins,
    wasm: input.wasm,
    ...(carriesMaps(input.sourceMaps) && { sourceMaps: true, keptMaps: input.keptMaps }),
    ...(input.kind === 'workflow' && { workflowFunction: true }),
    // With webpack, the project's own hook is a file with code in it as well.
    isVmTheSdks: vmIsTheSdksOnce(
      patch.instrumentation === undefined ? serverFiles : [...serverFiles, patch.instrumentation],
    ),
    ...(input.previewData === false && { previewData: false }),
  };
  return (onRead) => {
    const byFile: ReportedByFile = { inspected: new Set(), linked: [], read: [], unresolved: [] };
    const sinks = {
      patches: [],
      stubs: [],
      externals: new Map(),
      unresolved: new Map(),
      wasm: [],
      embedded: [],
      linked: new Set<string>(),
      byFile,
      onRead,
    } satisfies AppBundleSinks;
    const pageRuntime: PageRuntimeRequire[] = [];
    const own = reactOnly ? { ...context, pageRuntime } : context;
    return {
      input: appBundleOptions(input.projectDir, entryFile, own, sinks),
      sinks,
      pageRuntime,
      reports: reportsIn(sinks, addons.analysed),
    };
  };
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
  { byFile, embedded, patches }: Compiling['sinks'],
  analysed: ReadonlySet<string>,
): Reports {
  const inTheKey: ReadonlySet<string> = new Set([...READ_BY_PATCHES, 'bundler']);
  const idsOf = (file: string, kind: Exclude<keyof ReportedByFile, 'inspected'>): string[] => {
    const own = byFile[kind].filter((each) => each.file === file);
    return [...new Set(own.map(({ id }) => id))];
  };
  return {
    of(file) {
      const applied = patches.filter((each) => each.file === file);
      return {
        isWhole:
          !analysed.has(file) &&
          !byFile.inspected.has(file) &&
          idsOf(file, 'read').every((field) => inTheKey.has(field)),
        reported: {
          patches: applied.map(({ patch, result: { edits, notes } }) => ({ patch, edits, notes })),
          embedded: embedded.filter((each) => each.file === file).map((each) => asKeptWasm(each)),
          linked: idsOf(file, 'linked'),
          unresolved: idsOf(file, 'unresolved'),
        },
      };
    },
  };
}
