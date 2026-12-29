import { isBuiltin } from 'node:module';

import type { OutputChunk } from 'rolldown';

import type { AppBundleSinks, ImportedWasm } from './app-bundle.ts';
import type { CompiledFile } from './compiled-files.ts';
import {
  bundled,
  type DependencyInput,
  type Importers,
  noteImporter,
  type RecordedTrace,
} from './dependencies.ts';
import { type DynamicLoad, dynamicLoadsInChunk } from './dynamic-loads.ts';
import { asKeptWasm, carried, embeddedIn, type KeptWasm } from './embedded-wasm.ts';
import { forbiddenInChunks } from './forbidden-code.ts';
import { packagesNamed } from './package-files.ts';
import type { PageRuntimeRequire } from './page-runtime-react.ts';
import type { RecordedPatch } from './patches/index.ts';
import { namesDeclaration } from './stray-declarations.ts';
import type { WasmCollector } from './wasm.ts';

/** Files by what they have in common: the module they ask for, or the pattern their code matches. */
type FilesBy = readonly (readonly [what: string, files: readonly string[]])[];

/**
 * All that was reported of the modules of a bundle, or read out of what they were bundled as.
 *
 * In what JSON can carry, since it is kept for later builds (`kept-bundle.ts`); there with every module
 * by its place, and here by its id (`renamed`).
 */
export interface BundleReport {
  /** Every module in it, those that stand in for a file among them. */
  readonly inputs: readonly DependencyInput[];
  readonly atStart: readonly string[];
  readonly externals: FilesBy;
  readonly unresolved: FilesBy;
  readonly patches: readonly RecordedPatch[];
  readonly stubs: readonly string[];
  readonly wasm: readonly ImportedWasm[];
  readonly embedded: readonly (KeptWasm & { readonly file: string })[];
  readonly linked: readonly string[];
  readonly dynamicLoads: readonly DynamicLoad[];
  readonly forbidden: FilesBy;
  /** The packages it has a path into (`package-files.ts`). */
  readonly named: readonly string[];
  readonly namesDeclarations: boolean;
  /** Every require of the page runtime, where React alone stands in for it. */
  readonly pageRuntime: readonly PageRuntimeRequire[];
}

/** The bundle of a Function's code without the files compiled apart from it (`compiled-files.ts`). */
export interface OwnCode extends BundleReport {
  readonly code: string;
  readonly map?: string | undefined;
}

function filesBy(asked: Importers): FilesBy {
  return [...asked].map(([what, files]) => [what, [...files]]);
}

/** What `chunks` came to, as the plugins that they were bundled with reported it into `sinks`. */
export function reportOf(chunks: readonly OutputChunk[], sinks: AppBundleSinks): BundleReport {
  return {
    inputs: chunks.flatMap(({ modules }) =>
      Object.entries(modules).map(([file, module]) => bundled(file, module)),
    ),
    atStart: [],
    externals: filesBy(sinks.externals),
    unresolved: filesBy(sinks.unresolved),
    patches: sinks.patches,
    stubs: sinks.stubs,
    wasm: sinks.wasm,
    embedded: sinks.embedded.map((each) => ({ file: each.file, ...asKeptWasm(each) })),
    linked: [...sinks.linked],
    dynamicLoads: chunks.flatMap((chunk) => dynamicLoadsInChunk(chunk)),
    forbidden: [...forbiddenInChunks(chunks)],
    named: [...new Set(chunks.flatMap(({ code }) => [...packagesNamed(code)]))],
    namesDeclarations: chunks.some(({ code }) => namesDeclaration(code)),
    pageRuntime: [],
  };
}

/**
 * The code that `chunk` is, with what was reported of it. The bundle is asked for each module a file
 * compiled apart wants (`KeptFiles`), so its plugins report those the file leaves to the runtime as
 * well. They are the file's to say, in whichever build has it: `isApart` tells them from the rest.
 */
export function ownCodeOf(
  chunk: OutputChunk,
  sinks: AppBundleSinks,
  pageRuntime: readonly PageRuntimeRequire[],
  isApart: (file: string) => boolean,
): OwnCode {
  const report = reportOf([chunk], sinks);
  const externals = report.externals.flatMap(([specifier, importers]) => {
    const files = importers.filter((file) => !isBuiltin(specifier) || !isApart(file));
    return files.length === 0 && importers.length > 0 ? [] : [[specifier, files] as const];
  });
  return {
    ...report,
    code: chunk.code,
    map: chunk.map?.toString(),
    atStart: chunk.imports,
    externals,
    pageRuntime,
  };
}

/** The same, with each module called what `named` calls it. */
export function renamed<T extends BundleReport>(own: T, named: (id: string) => string): T {
  const each = <E extends { readonly file: string }>(all: readonly E[]): E[] =>
    all.map((one) => ({ ...one, file: named(one.file) }));
  const by = (all: FilesBy): FilesBy =>
    all.map(([what, files]) => [what, files.map((file) => named(file))]);
  return {
    ...own,
    inputs: each(own.inputs),
    externals: by(own.externals),
    unresolved: by(own.unresolved),
    patches: each(own.patches),
    wasm: each(own.wasm),
    embedded: each(own.embedded),
    dynamicLoads: each(own.dynamicLoads),
    forbidden: by(own.forbidden),
    pageRuntime: own.pageRuntime.map(({ specifier, importer }) => {
      return {
        specifier,
        importer: importer === undefined ? undefined : named(importer),
      };
    }),
  };
}

function importersOf(asked: FilesBy): Importers {
  return new Map(asked.map(([specifier, files]) => [specifier, new Set(files)]));
}

/**
 * What is said of a Function's code as a whole: of the bundle, and of each file compiled apart. The
 * WebAssembly that it names is carried from here on.
 */
export function traceOf(
  own: BundleReport,
  apart: readonly CompiledFile[],
  wasm: WasmCollector,
): RecordedTrace {
  // The bundle lists a file compiled apart by what stands in for it: what it is of the Function is
  // what it was compiled to.
  const compiled = new Map(apart.map((each) => [each.file, each.input]));
  const externals = importersOf(own.externals);
  const unresolved = importersOf(own.unresolved);
  const forbidden = importersOf(own.forbidden);
  for (const { file, asked, reported, forbidden: patterns } of apart) {
    for (const { specifier, became } of asked) {
      const isLeft = isBuiltin(specifier) && became.startsWith('runtime:');
      if (isLeft) noteImporter(externals, specifier, file);
    }
    for (const specifier of reported.unresolved) noteImporter(unresolved, specifier, file);
    for (const pattern of patterns) noteImporter(forbidden, pattern, file);
  }
  const patched = apart.flatMap(({ file, reported }) =>
    reported.patches.map(({ patch, ...result }) => ({ patch, file, result })),
  );
  const embedded = [
    ...own.embedded.map((each) => embeddedIn(each.file, each)),
    ...apart.flatMap(({ file, reported }) =>
      reported.embedded.map((each) => embeddedIn(file, each)),
    ),
  ];
  for (const { file, global } of own.wasm) wasm.publish(wasm.shaFor(file) ?? '', global);
  return {
    inputs: own.inputs.map((module) => compiled.get(module.file) ?? module),
    externals: [...externals.keys()],
    unresolved: [...unresolved.keys()],
    atStart: own.atStart,
    importers: new Map([externals, unresolved].flatMap((each) => [...each])),
    patches: [...own.patches, ...patched],
    // The page runtime too, where React alone stands in for it.
    stubs: [...own.stubs, ...own.pageRuntime.map(({ specifier }) => specifier)],
    wasmModules: own.wasm.map(({ file, global }) => `${file} -> ${global}`),
    ...carried(wasm, embedded),
    dynamicLoads: [...apart.flatMap((each) => each.dynamicLoads), ...own.dynamicLoads],
    forbidden: new Map([...forbidden].map(([pattern, files]) => [pattern, [...files]])),
  };
}
