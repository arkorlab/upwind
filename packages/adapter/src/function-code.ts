import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { FunctionModule, SourceMapRef } from '@stayingupwind/core/bundle';
import { standInFor } from '@stayingupwind/core/embedded-wasm';
import { type OutputChunk, type Plugin, rolldown } from 'rolldown';

import { type AppBundleSinks, appBundleOptions } from './app-bundle.ts';
import { appEntrySource } from './app-entry.ts';
import { type BlobStore, contentTypeFor } from './blobs.ts';
import { buildPaths } from './build-paths.ts';
import { bundled, type BundleTrace, compiledIn } from './dependencies.ts';
import { dynamicLoadsInChunk } from './dynamic-loads.ts';
import { bundleEdge } from './edge.ts';
import { forbiddenInChunks } from './forbidden-code.ts';
import type { BuildFunctionInput } from './function.ts';
import { APP_MODULE } from './generated-modules.ts';
import { bundleLinkedExternals, type LinkedExternals } from './linked-externals.ts';
import {
  bothUses,
  certainFailures,
  nativeAddons,
  nativeStandIns,
  type NativeUse,
} from './native-packages.ts';
import { packageFiles, packagesNamed, type PackageWeight } from './package-files.ts';
import { type PageRuntimeRequire, withPageRuntimeAsReact } from './page-runtime-react.ts';
import { auditExternalPagesApiDist } from './patches/external-pages-api-dist.ts';
import { FUNCTION_BANNER } from './patches/index.ts';
import { carriesMaps, codeModules, functionSourceMaps, sourcemapOutput } from './source-maps.ts';
import type { TracedFile } from './traced-files.ts';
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
  readonly trace: BundleTrace;
}

/** A Function's code as it was bundled, whatever data goes beside it. */
export interface FunctionCode {
  readonly app: CodeBundle;
  readonly edge: CodeBundle | undefined;
  /** The packages the chunks import from `.next/node_modules`. */
  readonly linked: CodeBundle | undefined;
  /** The native addons its packages need. */
  readonly native: NativeUse;
  /** The WebAssembly its bundles read, after the module that publishes it to them. */
  readonly wasm: readonly FunctionModule[];
  readonly sourceMaps: SourceMapRef[];
  /** What it reads through `node:fs`: the application's files, and then its packages'. */
  readonly files: readonly FunctionModule[];
  /** The files its packages read from their own directories (`package-files.ts`). */
  readonly packageFiles: readonly TracedFile[];
  /** The packages whose files are left out, being too much for a Function. */
  readonly tooLarge: readonly PackageWeight[];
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
  trace: BundleTrace;
  linked: ReadonlySet<string>;
  /** The packages its code has a path into (`package-files.ts`). */
  named: ReadonlySet<string>;
  native: NativeUse;
}> {
  const entryFile = path.join(workDir, `${nameOf(input)}-entry.cjs`);
  const outFile = path.join(workDir, `${nameOf(input)}-${APP_MODULE}`);
  await writeFile(
    entryFile,
    appEntrySource(input.entries, buildPaths(input.projectDir, input.patch.distDir)),
  );
  const addons = nativeAddons(input.entryTraces ?? [], input.projectDir);
  // The middleware's Function, with the page runtime as React alone where that is enough.
  const { chunk, sinks } =
    input.kind === 'middleware'
      ? await withPageRuntimeAsReact(
          (reactOnly) =>
            writeAppBundle(input, entryFile, outFile, { reactOnly, native: addons.plugins }),
          input.patch.chunks,
        )
      : await writeAppBundle(input, entryFile, outFile, {
          reactOnly: false,
          native: addons.plugins,
        });
  const native = await addons.use([chunk]);
  await appendFile(outFile, nativeStandIns(native, chunk.fileName));
  return {
    outFile,
    trace: {
      inputs: Object.entries(chunk.modules).map(([file, module]) => bundled(file, module)),
      externals: [...sinks.externals.keys()],
      unresolved: [...sinks.unresolved.keys()],
      atStart: chunk.imports,
      importers: new Map([sinks.externals, sinks.unresolved].flatMap((asked) => [...asked])),
      patches: sinks.patches,
      stubs: sinks.stubs,
      wasmModules: sinks.wasm,
      ...compiledIn(sinks.embedded),
      dynamicLoads: dynamicLoadsInChunk(chunk),
      forbidden: forbiddenInChunks([chunk]),
    },
    linked: sinks.linked,
    named: packagesNamed(chunk.code),
    native,
  };
}

/**
 * One bundle of the app Function's code, written to `outFile`: with the page runtime as React alone
 * (`reactOnly`), every require of it then kept in `pageRuntime` for `bundleApp` to judge.
 */
async function writeAppBundle(
  input: FunctionCodeInput,
  entryFile: string,
  outFile: string,
  options: { readonly reactOnly: boolean; readonly native: readonly Plugin[] },
): Promise<{
  readonly chunk: OutputChunk;
  readonly sinks: AppBundleSinks;
  readonly pageRuntime: readonly PageRuntimeRequire[];
}> {
  const { reactOnly, native } = options;
  const sinks: AppBundleSinks = {
    patches: [],
    stubs: [],
    externals: new Map(),
    unresolved: new Map(),
    wasm: [],
    embedded: [],
    linked: new Set(),
  };
  const pageRuntime: PageRuntimeRequire[] = [];
  await using bundle = await rolldown(
    appBundleOptions(
      input.projectDir,
      entryFile,
      {
        patch: input.patch,
        repoRoot: input.repoRoot,
        files: input.files,
        native,
        wasm: input.wasm,
        ...(carriesMaps(input.sourceMaps) && { sourceMaps: true, keptMaps: input.keptMaps }),
        ...(input.kind === 'workflow' && { workflowFunction: true }),
        ...(input.previewData === false && { previewData: false }),
        ...(reactOnly && { pageRuntime }),
      },
      sinks,
    ),
  );
  const { output } = await bundle.write({
    format: 'cjs',
    file: outFile,
    // One file, so an `import()` the bundler can follow — `@vercel/og`'s edge build, which the
    // `vercel-og` patch turns Turbopack's external into — is inlined into it rather than split
    // out into a chunk the Function would have to load. It stays lazy: the module it names is
    // wrapped in an initializer the `import()` runs, so the library is evaluated by the first
    // request that renders an image and by no other.
    codeSplitting: false,
    banner: FUNCTION_BANNER,
    // Not mangled as a whole: most of it was minified by the build already, under names a
    // prerender's postponed state is read back by (`manglePackagesPlugin`, which renames what is
    // worth renaming one module at a time).
    minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
    charset: 'ascii',
    comments: { legal: false },
    ...sourcemapOutput(carriesMaps(input.sourceMaps)),
  });
  const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
  if (chunk === undefined) {
    throw new Error(`@stayingupwind/adapter: the ${nameOf(input)} Function bundled to no chunk`);
  }
  return { chunk, sinks, pageRuntime };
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

/**
 * The files a Function reads, as modules beside its code. WebAssembly is one it reads to compile,
 * which Workers refuse: the module goes with the Function's own, compiled as it is uploaded, and the
 * stand-in that names it is what the file says (`embedded-wasm.ts`).
 */
async function dataModules(
  { blobStore, wasm }: Pick<FunctionCodeInput, 'blobStore' | 'wasm'>,
  files: readonly TracedFile[],
): Promise<FunctionModule[]> {
  return Promise.all(
    files.map(async ({ name, filePath }) => {
      const sha256 = filePath.endsWith('.wasm') ? await wasm.embedFile(filePath) : undefined;
      const blob =
        sha256 === undefined
          ? await blobStore.putFile(filePath, contentTypeFor(filePath))
          : await blobStore.put(standInFor(sha256), 'application/wasm');
      return { name, type: 'data' as const, blob };
    }),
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
    files: input.files,
    distDir,
    workDir,
    kind: name,
    ids: app.linked,
    wasm: input.wasm,
    traces: input.entryTraces ?? [],
  });
  // What the application reads there is among its own files already, a declaration say.
  const read = new Set(input.files.map((file) => file.name));
  const found = packageFiles(
    input.entryTraces ?? [],
    new Set([app.named, linked?.named ?? []].flatMap((each) => [...each])),
    { projectDir: input.projectDir, paths: buildPaths(input.projectDir, distDir) },
  );
  const beside = found.files.filter((file) => !read.has(file.name));
  const files = await dataModules(input, [...input.files, ...beside]);
  const native = bothUses(app.native, linked?.native);
  const registered = async (
    module: string,
    bundle: { readonly outFile: string; readonly trace: BundleTrace },
  ): Promise<CodeBundle> => {
    const blob = await blobStore.putFile(bundle.outFile, contentTypeFor(bundle.outFile));
    return { modules: [{ name: module, type: 'commonjs', blob }], trace: bundle.trace };
  };
  return {
    app: await registered(names.app, app),
    edge: edge === undefined ? undefined : await registered(names.edge, edge),
    linked:
      linked === undefined
        ? undefined
        : { modules: await linkedModules(blobStore, linked), trace: linked.trace },
    native,
    files,
    packageFiles: beside,
    tooLarge: found.tooLarge,
    wasm: await wasmModules(blobStore, input.wasm),
    // A Function whose routes go to a Container instead is uploaded nowhere, and has no use for maps.
    sourceMaps:
      certainFailures(native, input.prerendered).length > 0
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
  'prerendered',
  'wasm',
] as const satisfies readonly (keyof FunctionCodeInput)[];
const NOT_IN_THE_KEY: ReadonlySet<string> = new Set([BESIDE_THE_CODE, SAID_BY_THE_REST].flat());

/**
 * What tells the code of one Function of a build from another's: its routes, by the ids of their
 * traces, and every field of its input that is not named above, so that one added later is in it.
 * What JSON leaves out, a `Map` and a `Set` of the patches' context, is read out of the chunks, which
 * it does not.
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

/** The source of one bundle, as the audit reads it. */
export function sourceOf(blobStore: BlobStore, bundle: CodeBundle): string {
  return bundle.modules.map(({ blob }) => blobStore.text(blob)).join('\n');
}
