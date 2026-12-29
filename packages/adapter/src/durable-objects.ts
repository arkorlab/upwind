import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  CONTAINER_BUNDLE_VERSION,
  CONTAINER_SPLIT_BUNDLE_VERSION,
  type DurableObjectDeclaration,
  DURABLE_OBJECT_BUNDLE_VERSION,
  DURABLE_OBJECT_SPLIT_BUNDLE_VERSION,
  durableObjectDeclarationsSchema,
  DURABLE_OBJECT_EXPORT,
  type FunctionModule,
  type WorkerFunctionSpec,
  type SourceMapRef,
} from '@stayingupwind/core/bundle';
import { UPWIND_DURABLE_OBJECTS_ENV } from '@stayingupwind/core/paas';
import { compareCodeUnits } from '@stayingupwind/core/util';
import { type OutputChunk, type Plugin, rolldown } from 'rolldown';

import { type BlobStore } from './blobs.ts';
import { checkedHostModules, hostPrelude } from './class-instrumentation.ts';
import { jsLiteral } from './codegen.ts';
import {
  auditFunction,
  auditFunctionSize,
  bundled,
  type BundleTrace,
  type FunctionDependencies,
  functionDependencies,
  type Importers,
  noteImporter,
} from './dependencies.ts';
import { dynamicLoadsInChunk } from './dynamic-loads.ts';
import { forbiddenInChunks } from './forbidden-code.ts';
import { functionSize } from './function-size.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from './function.ts';
import { nodeBuiltinRequires } from './node-requires.ts';
import { objectWasm } from './object-wasm.ts';
import { externalsPlugin } from './patches/index.ts';
import { projectOnly } from './project-maps.ts';
import { serverOnlyPlugin } from './server-only.ts';
import {
  carriesMaps,
  type SourceMapsOption,
  sourcemapOutput,
  storeSourceMap,
} from './source-maps.ts';
import { watchBuildSources } from './source-watch.ts';
import { GLOBAL_OBJECT, globalObjectPlugin, THROWING_GLOBALS } from './throwing-globals.ts';
import { wasmModuleName } from './wasm.ts';

const OBJECT_MODULE = 'durable-object.mjs';
/** The id a class module's generated entry is bundled under: no file is read for it. */
const ENTRY_PREFIX = '\0upwind-durable-object:';
/** The id of the module the entry imports before any other: no file is read for it. */
const ENVIRONMENT_MODULE = '\0upwind-class-environment';
/**
 * What an import is tried with: Rolldown's own extensions, and a stylesheet's, which a module the
 * class shares with the application's pages may import (`moduleTypes`, below).
 */
const RESOLVE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.css', '.json'];

export interface BundledDurableObject {
  readonly declaration: DurableObjectDeclaration;
  readonly source: string;
  /** Absolute dependency paths, for the local server's restart watch. */
  readonly inputs: readonly string[];
  readonly wasmModules: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  readonly trace: BundleTrace;
  readonly map?: { readonly path: string; readonly source: string };
}

/** How `bundleDurableObjects` is asked to build. */
export interface BundleOptions {
  readonly outDir?: string;
  readonly sourceMaps?: SourceMapsOption;
  /** Adapter output defaults to production; local resources select development. */
  readonly mode?: 'development' | 'production';
  /** Called before reading each source dependency, for local restart detection. */
  readonly onSourceFile?: (file: string) => void;
  /**
   * Modules of the host's own, as absolute paths, evaluated in each class Worker before the class
   * module: each one's `register`, where it exports one, is handed the class's kind, its name and the
   * Worker's `env` (`class-instrumentation.ts`). None, or an empty list, builds the class alone.
   */
  readonly hostModules?: readonly string[] | undefined;
}

/** A kind of class a host registers, as `bundleWorkerClass` is told of it. */
export interface WorkerClassKind {
  /** What a message calls it. */
  readonly description: string;
  /** The name the Function exports the class under. */
  readonly exportName: string;
  /** What the build's record names its Functions under, and a host's `register` is told. */
  readonly label: string;
}

const DURABLE_OBJECT_KIND: WorkerClassKind = {
  description: 'Durable Object',
  exportName: DURABLE_OBJECT_EXPORT,
  label: 'durable-object',
};

/** The class module's real path, and the project directory's, which the module is checked to be in. */
async function sourcePath(
  projectDir: string,
  declaration: DurableObjectDeclaration,
  description: string,
): Promise<{ readonly root: string; readonly module: string }> {
  const root = await realpath(projectDir);
  let module: string;
  try {
    module = await realpath(path.join(root, declaration.module));
  } catch (error) {
    throw new Error(
      `@stayingupwind/adapter: ${declaration.name}: the ${description} module ${declaration.module} does not exist or cannot be resolved`,
      { cause: error },
    );
  }
  const relative = path.relative(root, module);
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative) ||
    !(await stat(module)).isFile()
  ) {
    throw new Error(
      `@stayingupwind/adapter: ${declaration.name}: the ${description} module must be a file inside the project directory`,
    );
  }
  return { root, module };
}

/**
 * Whether a module of the bundle is a file it read. A module of the bundler's own — the entry, a
 * built-in's or a compiled module's re-export, Rolldown's runtime — is named by a `\0` id, and an
 * external by its specifier.
 */
function isSourceFile(id: string): boolean {
  return path.isAbsolute(id);
}

/**
 * A file the bundle read, named under the project directory as the caller spells it. Rolldown names
 * a module by its real path, so a project directory reached through a symbolic link — a temporary
 * directory on macOS is one — would see its own files named elsewhere: missed by a caller that looks
 * for them under its own path, and named in the record by a path that climbs out of the project. A
 * file outside the project keeps its real path, which no spelling of the project's could name.
 */
function projectNamed(projectDir: string, root: string, file: string): string {
  const relative = path.relative(root, file);
  // Resolved, not joined: a project directory given as a relative path names its files absolutely.
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    ? file
    : path.resolve(projectDir, relative);
}

/**
 * The generated entry — the class re-exported under the name the Function exports — and what the
 * build read for it: every module it loaded from a file, those tree-shaking left out of the bundle
 * among them, for the restart watch.
 */
function entryPlugin(id: string, source: string, read: Set<string>): Plugin {
  return {
    name: 'upwind-durable-object-entry',
    resolveId: (specifier, importer) => (specifier === id && importer === undefined ? id : null),
    load: (loaded) => (loaded === id ? source : null),
    buildEnd() {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
      for (const module of this.getModuleIds()) if (isSourceFile(module)) read.add(module);
    },
  };
}

/**
 * The Worker's `NODE_ENV`, in its `process.env`, which workerd fills from the Worker's bindings
 * alone: what a package finds there that does not read it as the expression `define` replaces. The
 * application's Function says the same (`@stayingupwind/runtime`, `environment.ts`), and has to: a
 * class may import what the application does, and Better Auth, which reads it so, looks for a
 * session under another cookie's name in production than it does out of it.
 */
function environmentPlugin(nodeEnv: string): Plugin {
  const source = `Reflect.set(process.env, "NODE_ENV", ${nodeEnv});`;
  return {
    name: 'upwind-class-environment',
    resolveId: (specifier) => (specifier === ENVIRONMENT_MODULE ? specifier : null),
    load: (loaded) => (loaded === ENVIRONMENT_MODULE ? source : null),
  };
}

/**
 * One class module, bundled by Rolldown into one ES module of the class code alone — and, ahead of
 * it, its environment and the host's modules where it named any (`hostModules`).
 */
export async function bundleWorkerClass(
  projectDir: string,
  declaration: DurableObjectDeclaration,
  options: BundleOptions,
  kind: WorkerClassKind,
): Promise<BundledDurableObject> {
  const hosts = checkedHostModules(options.hostModules, 'hostModules');
  const { root, module } = await sourcePath(projectDir, declaration, kind.description);
  const description = kind.description;
  const named = (file: string): string => projectNamed(projectDir, root, file);
  // The restart watch is told of a file by the name the caller gave its project, as `inputs` are.
  const { onSourceFile } = options;
  const beforeRead =
    onSourceFile === undefined
      ? undefined
      : (file: string): void => {
          onSourceFile(named(file));
        };
  const nodeEnv = jsLiteral(options.mode ?? 'production');
  const entryId = `${ENTRY_PREFIX}${declaration.name}`;
  const prelude = hostPrelude(entryId, hosts, { kind: kind.label, name: declaration.name });
  // The environment goes first and the host's prelude next, so that both have run before anything of
  // the class has.
  const entrySource = `import ${jsLiteral(ENVIRONMENT_MODULE)};\n${prelude?.statement ?? ''}export { ${declaration.className} as ${kind.exportName} } from ${jsLiteral(module)};\nexport default {};`;
  const read = new Set<string>();
  const wasm = objectWasm(beforeRead);
  const unresolved: string[] = [];
  const importers: Importers = new Map();
  await using bundle = await rolldown({
    cwd: projectDir,
    input: entryId,
    // Match Wrangler's browser package mappings without implicitly activating `node`: the `browser`
    // field, as a package's entry and as a map of its own files, and the conditions below, to which
    // Rolldown adds `import` or `require` by how a module is imported.
    platform: 'browser',
    resolve: {
      conditionNames: ['workerd', 'worker', 'browser', 'default'],
      extensions: RESOLVE_EXTENSIONS,
    },
    // A stylesheet resolves as any import does and brings nothing into the class module, which has
    // no document for it to style.
    moduleTypes: { '.css': 'empty' },
    external: [/^cloudflare:/u],
    plugins: [
      globalObjectPlugin(),
      entryPlugin(entryId, entrySource, read),
      environmentPlugin(nodeEnv),
      ...(prelude === undefined ? [] : [prelude.plugin]),
      serverOnlyPlugin(),
      // After those above, so that what they answer for — the global object injected into every
      // module, the entry and the host's prelude, `server-only` — is never watched as a file of
      // the project's.
      ...(beforeRead === undefined ? [] : [watchBuildSources(beforeRead)]),
      externalsPlugin((specifier, importer) => {
        noteImporter(importers, specifier, importer);
      }),
      nodeBuiltinRequires(),
      wasm.plugin,
    ],
    transform: {
      target: 'es2024',
      inject: GLOBAL_OBJECT,
      define: {
        ...THROWING_GLOBALS,
        'process.env.NODE_ENV': nodeEnv,
        'global.process.env.NODE_ENV': nodeEnv,
        'globalThis.process.env.NODE_ENV': nodeEnv,
      },
    },
    onLog(_level, log) {
      // A module the bundler cannot find is one the class would not have either: Rolldown leaves a
      // package it cannot find external, with this log. Anything else it says is not printed, as
      // the adapter's other bundles print nothing of Rolldown's and esbuild ran here silent.
      if (log.code === 'UNRESOLVED_IMPORT') unresolved.push(log.message);
    },
  });
  const outFile = path.join(
    options.outDir ?? path.join(projectDir, '.upwind'),
    'work',
    `${declaration.name}.mjs`,
  );
  const { output } = await bundle.generate({
    format: 'esm',
    // Where the map's sources are relative to; nothing is written.
    file: outFile,
    codeSplitting: false,
    // Whitespace and syntax, and no name changed.
    minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
    comments: { legal: false },
    ...sourcemapOutput(carriesMaps(options.sourceMaps)),
  });
  // Read once the bundle is generated: Rolldown reads the modules then, and not before.
  if (unresolved.length > 0) {
    const importer =
      hosts.length === 0
        ? `the ${description} module ${declaration.module}`
        : `the ${description} module ${declaration.module}, or a host module ahead of it,`;
    throw new Error(
      `@stayingupwind/adapter: ${declaration.name}: ${importer} imports what cannot be resolved\n${unresolved.join('\n')}`,
    );
  }
  const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
  if (chunk === undefined)
    throw new Error(
      `@stayingupwind/adapter: ${declaration.name}: no ${description} module was emitted`,
    );
  const wasmModules = wasm.collector.modules.map((entry) => {
    return {
      name: wasmModuleName(entry.sha256),
      bytes: entry.bytes,
    };
  });
  const internalImports = new Set(wasmModules.map((entry) => `./${entry.name}`));
  return {
    declaration,
    source: chunk.code,
    // In a stable order: Rolldown reads modules in parallel, and lists them as they were read.
    inputs: [...read, ...wasm.inputs.keys()]
      .map((file) => named(file))
      .toSorted((a, b) => compareCodeUnits(a, b)),
    wasmModules,
    trace: {
      inputs: [
        ...Object.entries(chunk.modules)
          .filter(([file]) => isSourceFile(file))
          .map(([file, rendered]) => bundled(named(file), rendered)),
        ...[...wasm.inputs].map(([file, input]) => ({ file: named(file), bytes: input.bytes })),
      ],
      externals: [...chunk.imports, ...chunk.dynamicImports].filter(
        (specifier) => !internalImports.has(specifier),
      ),
      atStart: chunk.imports.filter((specifier) => !internalImports.has(specifier)),
      importers,
      patches: [],
      stubs: [],
      wasmModules: [],
      compiledWasmModules: [...wasm.inputs].map(([file, input]) => {
        return {
          file: named(file),
          module: input.module,
        };
      }),
      dynamicLoads: dynamicLoadsInChunk(chunk).map((load) =>
        isSourceFile(load.file) ? { ...load, file: named(load.file) } : load,
      ),
      forbidden: forbiddenInChunks([chunk]),
    },
    ...(chunk.map !== null && { map: { path: `${outFile}.map`, source: chunk.map.toString() } }),
  };
}

/** Build class code alone; no Next.js runtime or host cache code is included. */
export async function bundleDurableObjects(
  projectDir: string,
  declarations: readonly DurableObjectDeclaration[],
  options: BundleOptions = {},
): Promise<BundledDurableObject[]> {
  const checked = durableObjectDeclarationsSchema.parse(declarations);
  return Promise.all(
    checked.map(async (declaration) =>
      bundleWorkerClass(projectDir, declaration, options, DURABLE_OBJECT_KIND),
    ),
  );
}

export async function buildDurableObjectFunctions(input: {
  readonly projectDir: string;
  readonly outDir: string;
  readonly blobs: BlobStore;
  readonly declarations: readonly DurableObjectDeclaration[];
  readonly sourceMaps?: SourceMapsOption;
  readonly distDir?: string;
  readonly hostModules?: readonly string[] | undefined;
}): Promise<{
  functions: Readonly<Record<string, WorkerFunctionSpec>>;
  sourceMaps: SourceMapRef[];
  dependencies: Readonly<Record<string, FunctionDependencies>>;
}> {
  return buildWorkerClassFunctions(
    input,
    await bundleDurableObjects(input.projectDir, input.declarations, input),
    {
      label: DURABLE_OBJECT_KIND.label,
      moduleName: OBJECT_MODULE,
    },
  );
}

/** Package isolated class code into the ordinary content-addressed Function format. */
export async function buildWorkerClassFunctions(
  input: {
    readonly projectDir: string;
    readonly outDir: string;
    readonly blobs: BlobStore;
    readonly sourceMaps?: SourceMapsOption;
    readonly distDir?: string;
  },
  built: readonly BundledDurableObject[],
  settings: { readonly label: string; readonly moduleName: string },
): Promise<{
  functions: Readonly<Record<string, WorkerFunctionSpec>>;
  sourceMaps: SourceMapRef[];
  dependencies: Readonly<Record<string, FunctionDependencies>>;
}> {
  const sourceMaps: SourceMapRef[] = [];
  const dependencies: Record<string, FunctionDependencies> = {};
  const functions: Record<string, WorkerFunctionSpec> = Object.create(null) as Record<
    string,
    WorkerFunctionSpec
  >;
  for (const object of built) {
    const modules: FunctionModule[] = [
      {
        name: settings.moduleName,
        type: 'esm' as const,
        blob: await input.blobs.putText(object.source, 'text/javascript'),
      },
    ];
    for (const module of object.wasmModules)
      modules.push({
        name: module.name,
        type: 'wasm',
        blob: await input.blobs.put(module.bytes, 'application/wasm'),
      });
    const upload = {
      modules,
      size: await functionSize(input.outDir, modules),
    };
    const kind = `${settings.label}/${object.declaration.name}`;
    const record = functionDependencies(
      input.projectDir,
      input.distDir ?? path.join(input.projectDir, '.next'),
      object.trace,
      upload,
    );
    auditFunctionSize(kind, { ...upload, contents: record });
    const warnings = auditFunction(kind, { app: object.source }, record);
    dependencies[kind] = { ...record, ...(warnings.length > 0 && { warnings }) };
    if (object.map !== undefined) {
      const source =
        input.sourceMaps === 'project'
          ? projectOnly(
              object.map.source,
              object.map.path,
              {
                projectDir: input.projectDir,
                outDir: input.outDir,
                distDir: input.distDir ?? path.join(input.projectDir, '.next'),
              },
              true,
            )
          : object.map.source;
      sourceMaps.push({
        kind: 'function',
        name: `${kind}/${settings.moduleName}`,
        ...(await storeSourceMap(input.blobs, source, object.map.path)),
      });
    }
    functions[object.declaration.name] = {
      mainModule: settings.moduleName,
      modules,
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
    };
  }
  return { functions, sourceMaps, dependencies };
}

/** The classes this build has: those its host passed, else those `UPWIND_DURABLE_OBJECTS` names. */
export function durableObjectDeclarations(
  passed: readonly DurableObjectDeclaration[] | undefined,
): DurableObjectDeclaration[] {
  const raw = process.env[UPWIND_DURABLE_OBJECTS_ENV];
  try {
    return durableObjectDeclarationsSchema.parse(
      passed ?? (raw === undefined || raw === '' ? [] : (JSON.parse(raw) as unknown)),
    );
  } catch (error) {
    const origin = passed === undefined ? ` in ${UPWIND_DURABLE_OBJECTS_ENV}` : '';
    throw new Error(`@stayingupwind/adapter: invalid Durable Object declarations${origin}`, {
      cause: error,
    });
  }
}

export async function durableObjectParts(input: {
  readonly projectDir: string;
  readonly outDir: string;
  readonly blobs: BlobStore;
  readonly declarations: readonly DurableObjectDeclaration[] | undefined;
  readonly split: boolean;
  readonly sourceMaps?: SourceMapsOption;
  readonly distDir?: string;
  readonly hostModules?: readonly string[] | undefined;
}): Promise<{
  bundle: {
    v?:
      | typeof DURABLE_OBJECT_BUNDLE_VERSION
      | typeof DURABLE_OBJECT_SPLIT_BUNDLE_VERSION
      | typeof CONTAINER_BUNDLE_VERSION
      | typeof CONTAINER_SPLIT_BUNDLE_VERSION;
    durableObjects?: DurableObjectDeclaration[];
  };
  functions: { durableObjects?: Readonly<Record<string, WorkerFunctionSpec>> };
  sourceMaps: SourceMapRef[];
  dependencies: Readonly<Record<string, FunctionDependencies>>;
}> {
  const declarations = durableObjectDeclarations(input.declarations);
  if (declarations.length === 0)
    return { bundle: {}, functions: {}, sourceMaps: [], dependencies: {} };
  const built = await buildDurableObjectFunctions({ ...input, declarations });
  const hasContainers = declarations.some((declaration) => declaration.container !== undefined);
  const version = hasContainers ? CONTAINER_BUNDLE_VERSION : DURABLE_OBJECT_BUNDLE_VERSION;
  const splitVersion = hasContainers
    ? CONTAINER_SPLIT_BUNDLE_VERSION
    : DURABLE_OBJECT_SPLIT_BUNDLE_VERSION;
  return {
    bundle: {
      v: input.split ? splitVersion : version,
      durableObjects: declarations,
    },
    functions: { durableObjects: built.functions },
    sourceMaps: built.sourceMaps,
    dependencies: built.dependencies,
  };
}
