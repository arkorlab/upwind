import type { Plugin as RolldownPlugin } from 'rolldown';

import { buildPaths } from './build-paths.ts';
import { constExportSettersPlugin } from './const-export-setters.ts';
import { databasePoolsPlugin } from './database-pools.ts';
import { type Importers, noteImporter } from './dependencies.ts';
import { type EmbeddedWasm, embeddedWasmPlugin } from './embedded-wasm.ts';
import { http2WrapperPlugin } from './http2-wrapper.ts';
import type { BundleOptions } from './kept-bundle.ts';
import type { KeptMaps } from './kept-maps.ts';
import { linkedImportsPlugin } from './linked-externals.ts';
import { manglePackagesPlugin } from './mangle-packages.ts';
import { mcpServerPlugin } from './mcp-server.ts';
import { otelChunksPlugin } from './otel-chunks.ts';
import { bundledLoadsPlugin } from './package-loads.ts';
import { packagePathsPlugin, packagePlaces } from './package-paths.ts';
import { type PageRuntimeRequire, pageRuntimeReactPlugin } from './page-runtime-react.ts';
import {
  externalsPlugin,
  type PatchContext,
  PATCHES,
  patchesPlugin,
  type RecordedPatch,
  sharedRuntimePlugin,
  stubPlugin,
  styledJsxPlugin,
  vendoredOtelPlugin,
  wasmModulePlugin,
  workersModulesPlugin,
} from './patches/index.ts';
import { sourceMapsPlugin } from './source-maps.ts';
import { strictModulesPlugin } from './strict-modules.ts';
import { GLOBAL_OBJECT, globalObjectPlugin, THROWING_GLOBALS } from './throwing-globals.ts';
import type { TracedFile } from './traced-files.ts';
import type { WasmCollector } from './wasm.ts';

/** What the app bundle is built against: the rewrites it applies, and what it may resolve. */
export interface AppBundleContext {
  /** What finds and stands in for native addons, ahead of every other plugin (`native-packages.ts`). */
  readonly native?: readonly RolldownPlugin[] | undefined;
  readonly patch: PatchContext;
  /** The modules the build's tracer requires the OpenTelemetry API by, where another asks as well. */
  readonly otelModules?: (() => Promise<ReadonlySet<number>>) | undefined;
  /** What Turbopack names a module's path from (`package-loads.ts`). */
  readonly repoRoot?: string | undefined;
  /** The files the Function holds for the application's code to read (`packagePlaces`). */
  readonly files?: readonly TracedFile[] | undefined;
  readonly wasm: WasmCollector;
  /** Compose the maps the build already wrote through into this bundle's own. */
  readonly sourceMaps?: boolean | undefined;
  /** Where to find a chunk's map that a hook took away (`kept-maps.ts`). */
  readonly keptMaps?: KeptMaps | undefined;
  /** Whether this is the workflow Function, which the Workflow SDK's flow route is in (`workflow.ts`). */
  readonly workflowFunction?: boolean | undefined;
  /** Whether the Workflow SDK alone imports `node:vm` in this Function (`StubOptions.isVmTheSdks`). */
  readonly isVmTheSdks?: (() => Promise<boolean>) | undefined;
  /** Whether a request may carry preview data this build signed (`StubOptions.previewData`). */
  readonly previewData?: boolean | undefined;
  /**
   * Where each require of Next.js's page runtime goes when the runtime is to be React alone — the
   * middleware's Function's, until what its chunks read of it says otherwise
   * (`page-runtime-react.ts`). Absent, the runtime is bundled as it is.
   */
  readonly pageRuntime?: PageRuntimeRequire[] | undefined;
}

/** What `bundleApp` collects as Rolldown runs, for the dependency record. */
export interface AppBundleSinks {
  readonly patches: RecordedPatch[];
  readonly stubs: string[];
  /** The Node built-ins the bundle leaves to the Function, with the modules that ask for each. */
  readonly externals: Importers;
  /** What the bundler found nothing for, the same way. */
  readonly unresolved: Importers;
  /** `.wasm` files the bundler resolved itself, each with the global it is published under. */
  readonly wasm: ImportedWasm[];
  /** The WebAssembly taken out of the code (`embedded-wasm.ts`). */
  readonly embedded: EmbeddedWasm[];
  /** The names the chunks import packages linked under `.next/node_modules` by (`linked-externals.ts`). */
  readonly linked: Set<string>;
  /** Which file each thing was reported of, for a file that is compiled once (`kept-files.ts`). */
  readonly byFile?: ReportedByFile | undefined;
  /** Told what was in a file that the bundler has as a patch left it (`KeptBundle.hasRead`). */
  readonly onRead?: ((file: string, text: string) => void) | undefined;
}

/** A `.wasm` file of a package that its code imports, and the global that is read instead. */
export interface ImportedWasm {
  readonly file: string;
  readonly global: string;
}

/** Something reported of a file as it was compiled. */
interface ReportedOf<T extends string> {
  readonly file: string;
  readonly id: T;
}

export interface ReportedByFile {
  /**
   * The files that became what they did for what is on disk beside them, or beside the package a chunk
   * has in it: a module that is there to be loaded, or is not (`package-loads.ts`).
   */
  readonly inspected: Set<string>;
  readonly linked: ReportedOf<string>[];
  /** What of the build's context the patches applied to it read. */
  readonly read: ReportedOf<keyof PatchContext>[];
  /** Of the externals, those nobody installed. */
  readonly unresolved: ReportedOf<string>[];
}

/**
 * Every plugin an app bundle is built with, named in one place.
 *
 * Each of these is the reason something that would otherwise fail the build or the Function does
 * not, or the reason the audit knows what it knows: a Next.js file rewritten, a module-loader
 * hook emptied, an optional package resolved to the copy Next.js ships, a database driver's
 * module-scope clients served per request (`database-pools.ts`), the MCP server's validator that
 * compiles no code (`mcp-server.ts`), the class `got` extends as it is loaded (`http2-wrapper.ts`),
 * the WebAssembly a package embeds uploaded compiled (`embedded-wasm.ts`), a package told where its
 * modules are and what it loads from there followed (`package-paths.ts`, `package-loads.ts`), the
 * built-ins left to the Function reported as they resolve, and Workers' own modules answered.
 * Dropping one is silent — the bundle still builds, and what it broke shows up in a customer's build
 * or in their running Function — so the set is asserted by name. (The loads the bundler could not
 * follow are read off what it rendered, not collected as it runs: see `dynamicLoadsInChunk`.)
 */
export function appBundlePlugins(
  context: AppBundleContext,
  sinks: AppBundleSinks,
): RolldownPlugin[] {
  const paths = buildPaths(context.patch.projectDir, context.patch.distDir);
  return [
    ...(context.native ?? []),
    globalObjectPlugin(),
    // Before anything else resolves a database driver: the module it is resolved to is this one's.
    databasePoolsPlugin(),
    // The MCP server's JSON Schema validator, as Workers run it (`mcp-server.ts`).
    mcpServerPlugin(),
    // What `got` 12 to 15 loads (`http2-wrapper.ts`).
    http2WrapperPlugin(),
    ...(context.pageRuntime === undefined ? [] : [pageRuntimeReactPlugin(context.pageRuntime)]),
    patchesPlugin(
      PATCHES,
      context.patch,
      ({ patch, file, result: { edits, notes } }) => {
        sinks.patches.push({ patch, file, result: { edits, notes } });
      },
      (file, { text, fields }) => {
        sinks.byFile?.read.push(...fields.map((id) => ({ id, file })));
        sinks.onRead?.(file, text);
      },
    ),
    // After the patches, so a file a patch rewrote is never given a map that no longer describes
    // it; see `sourceMapsPlugin`. Left out entirely for a build carrying no maps: it would read
    // the tail of every file the bundle loads for a comment nothing would use.
    ...(context.sourceMaps === true ? [sourceMapsPlugin(context.keptMaps)] : []),
    // Before the plugins that read a module's code, none of which has a use for megabytes of base64.
    embeddedWasmPlugin((embedded) => {
      sinks.embedded.push(embedded);
    }),
    packagePathsPlugin(packagePlaces(paths, context.files ?? []), sinks.byFile?.inspected),
    bundledLoadsPlugin(context.repoRoot ?? context.patch.projectDir, sinks.byFile?.inspected),
    constExportSettersPlugin(),
    stubPlugin(
      (specifier) => {
        sinks.stubs.push(specifier);
      },
      {
        workflowFunction: context.workflowFunction === true,
        isVmTheSdks: context.isVmTheSdks,
        previewData: context.previewData !== false,
      },
    ),
    wasmModulePlugin(context.wasm, (file, global) => {
      sinks.wasm.push({ file, global });
    }),
    otelChunksPlugin(context.patch.chunks, context.otelModules),
    vendoredOtelPlugin(),
    sharedRuntimePlugin(),
    styledJsxPlugin(context.patch.projectDir),
    externalsPlugin((specifier, importer) => {
      noteImporter(sinks.externals, specifier, importer);
    }),
    workersModulesPlugin((specifier, importer) => {
      noteImporter(sinks.externals, specifier, importer);
    }),
    linkedImportsPlugin(context.patch.distDir, (id, file) => {
      sinks.linked.add(id);
      sinks.byFile?.linked.push({ id, file });
    }),
    // These two last, so that every plugin above reads a module as it was written. The first reads
    // whether a module is strict, which the second takes out of its text (`strict-modules.ts`).
    manglePackagesPlugin(context.patch.distDir),
    strictModulesPlugin(),
  ];
}

/**
 * How the app Function's code is bundled: with the plugins above, and everything left to the
 * Function's own resolver reported — with the built-ins, a module Rolldown cannot resolve, which it
 * leaves to the Function as it would one of them, with a log. Nothing else Rolldown has to say reaches
 * the build's output.
 */
export function appBundleOptions(
  projectDir: string,
  entryFile: string,
  context: AppBundleContext,
  sinks: AppBundleSinks,
): BundleOptions {
  return {
    cwd: projectDir,
    input: entryFile,
    // Node built-ins, with or without the `node:` prefix, are the Function's own to resolve.
    platform: 'node',
    plugins: appBundlePlugins(context, sinks),
    transform: {
      inject: GLOBAL_OBJECT,
      define: {
        ...THROWING_GLOBALS,
        ...(context.patch.bundler === 'webpack' &&
          context.wasm.hasCandidates && { __UPWIND_PRECOMPILED_RUST_WASM__: 'true' }),
        'process.env.NEXT_RUNTIME': '"nodejs"',
        'process.env.NODE_ENV': '"production"',
      },
    },
    onLog(_level, log) {
      if (log.code === 'UNRESOLVED_IMPORT' && log.exporter !== undefined) {
        noteImporter(sinks.unresolved, log.exporter, log.id);
        if (log.id !== undefined) {
          sinks.byFile?.unresolved.push({ id: log.exporter, file: log.id });
        }
      }
    },
  };
}
