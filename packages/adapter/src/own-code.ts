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
 * The bundle of a Function's code without the files compiled apart from it (`compiled-files.ts`): its
 * text, and all that was reported of the modules in it, or read out of what they were bundled as.
 *
 * In what JSON can carry, since it is kept for later builds (`app-code.ts`); there with every module
 * by its place, and here by its id (`renamed`).
 */
export interface OwnCode {
  readonly code: string;
  readonly map?: string | undefined;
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

/**
 * What `chunk` came to, as its plugins reported it into `sinks`. The bundle is asked for each module a
 * file compiled apart wants (`KeptFiles`), so they report those the file leaves to the runtime as
 * well. They are the file's to say, in whichever build has it: `isApart` tells them from the rest.
 */
export function ownCodeOf(
  chunk: OutputChunk,
  sinks: AppBundleSinks,
  pageRuntime: readonly PageRuntimeRequire[],
  isApart: (file: string) => boolean,
): OwnCode {
  const externals = [...sinks.externals].flatMap(([specifier, importers]) => {
    const files = [...importers].filter((file) => !isBuiltin(specifier) || !isApart(file));
    return files.length === 0 && importers.size > 0 ? [] : [[specifier, files] as const];
  });
  return {
    code: chunk.code,
    map: chunk.map?.toString(),
    inputs: Object.entries(chunk.modules).map(([file, module]) => bundled(file, module)),
    atStart: chunk.imports,
    externals,
    unresolved: [...sinks.unresolved].map(([specifier, files]) => [specifier, [...files]]),
    patches: sinks.patches,
    stubs: sinks.stubs,
    wasm: sinks.wasm,
    embedded: sinks.embedded.map((each) => ({ file: each.file, ...asKeptWasm(each) })),
    linked: [...sinks.linked],
    dynamicLoads: dynamicLoadsInChunk(chunk),
    forbidden: [...forbiddenInChunks([chunk])],
    named: [...packagesNamed(chunk.code)],
    namesDeclarations: namesDeclaration(chunk.code),
    pageRuntime,
  };
}

/** The same code, with each module called what `named` calls it. */
export function renamed(own: OwnCode, named: (id: string) => string): OwnCode {
  const each = <T extends { readonly file: string }>(all: readonly T[]): T[] =>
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
  own: OwnCode,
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
