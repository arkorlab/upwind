import { constants } from 'node:buffer';

import type { FunctionModule, SourceMapRef } from '@stayingupwind/core/bundle';

import { bundleApp } from './app-code.ts';
import { type BlobStore, contentTypeFor } from './blobs.ts';
import { buildPaths } from './build-paths.ts';
import type { RecordedTrace } from './dependencies.ts';
import { bundleEdge } from './edge.ts';
import { codeKey, type FunctionCodeInput, nameOf } from './function-code-input.ts';
import { uncompressedBytes } from './function-size.ts';
import type { BuildFunctionInput } from './function.ts';
import { bundleLinkedExternals, type LinkedExternals } from './linked-externals.ts';
import { bothUses, certainFailures, type NativeUse } from './native-packages.ts';
import { packageFiles, type PackageWeight } from './package-files.ts';
import { auditExternalPagesApiDist } from './patches/external-pages-api-dist.ts';
import { carriesMaps, codeModules, functionSourceMaps } from './source-maps.ts';
import { carriedFiles } from './stray-declarations.ts';
import type { TracedFile } from './traced-files.ts';
import { type CarriedWasm, type WasmCollector, wasmModuleName } from './wasm.ts';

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
  /** The native addons its packages need. */
  readonly native: NativeUse;
  /** The WebAssembly its bundles and its packages read. */
  readonly wasm: readonly CarriedWasm[];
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

/** The WebAssembly a Function reads: stored, and not kept in memory for every Function of a split build. */
async function carriedWasm(blobStore: BlobStore, wasm: WasmCollector): Promise<CarriedWasm[]> {
  return Promise.all(
    wasm.modules.map(async ({ bytes, ...read }) => {
      const blob = await blobStore.put(bytes, 'application/wasm');
      return {
        ...read,
        module: { name: wasmModuleName(read.sha256), type: 'wasm' as const, blob },
      };
    }),
  );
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

/** The files a Function reads, as modules beside its code, and compiled as well where one is WebAssembly. */
async function dataModules(
  { blobStore, wasm }: Pick<FunctionCodeInput, 'blobStore' | 'wasm'>,
  files: readonly TracedFile[],
): Promise<FunctionModule[]> {
  return Promise.all(
    files.map(async ({ name, filePath }) => {
      if (filePath.endsWith('.wasm')) await wasm.read(filePath, name);
      const blob = await blobStore.putFile(filePath, contentTypeFor(filePath));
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
  const registered = async (
    module: string,
    { outFile, trace, namesDeclarations }: Omit<CodeBundle, 'modules'> & { outFile: string },
  ): Promise<CodeBundle> => {
    const blob = await blobStore.putFile(outFile, contentTypeFor(outFile));
    return { modules: [{ name: module, type: 'commonjs', blob }], trace, namesDeclarations };
  };
  const own = carriedFiles(input, [app, edge, linked]);
  // A file that the application reads as well is among its own already.
  const read = new Set(own.map((file) => file.name));
  const found = packageFiles(
    input.entryTraces ?? [],
    new Set([app.named, linked?.named ?? []].flatMap((each) => [...each])),
    { projectDir: input.projectDir, paths: buildPaths(input.projectDir, distDir) },
  );
  const beside = found.files.filter((file) => !read.has(file.name));
  const files = await dataModules(input, [...own, ...beside]);
  const native = bothUses(app.native, linked?.native);
  return {
    app: await registered(names.app, app),
    edge: edge === undefined ? undefined : await registered(names.edge, edge),
    linked: linked && { ...linked, modules: await linkedModules(blobStore, linked) },
    native,
    files,
    packageFiles: beside,
    tooLarge: found.tooLarge,
    wasm: await carriedWasm(blobStore, input.wasm),
    // A Function whose routes go to a Container instead is uploaded nowhere, and has no use for maps.
    sourceMaps:
      certainFailures(native, input.prerendered).length > 0
        ? []
        : await builtSourceMaps(input, { name, app: app.outFile, edge: edge?.outFile }),
  };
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
