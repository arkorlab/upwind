import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { type OutputChunk, type Plugin, rolldown, RolldownMagicString } from 'rolldown';

import type { AppBundleSinks } from './app-bundle.ts';
import { buildCache, COMPILED_FILES } from './build-cache.ts';
import { buildPaths } from './build-paths.ts';
import { jsLiteral } from './codegen.ts';
import { databasePoolsPlugin } from './database-pools.ts';
import { noteImporter, type RecordedTrace } from './dependencies.ts';
import { embeddedWasmPlugin } from './embedded-wasm.ts';
import { http2WrapperPlugin } from './http2-wrapper.ts';
import { type BundleOptions, KeptBundle } from './kept-bundle.ts';
import { mcpServerPlugin } from './mcp-server.ts';
import type { NativeAddonEntryTrace } from './native-addons.ts';
import {
  type NativeAddons,
  nativeAddons,
  nativeStandIns,
  type NativeUse,
  needsNone,
  NO_ADDONS,
} from './native-packages.ts';
import { type BundleReport, renamed, reportOf, traceOf } from './own-code.ts';
import { librariesIn, packagePathsPlugin, packagePlaces } from './package-paths.ts';
import { externalsPlugin } from './patches/index.ts';
import { pdfjsPlugin } from './pdfjs.ts';
import { GLOBAL_OBJECT, globalObjectPlugin, THROWING_GLOBALS } from './throwing-globals.ts';
import type { TracedFile } from './traced-files.ts';
import type { WasmCollector } from './wasm.ts';
import { pathPlugin } from './working-directory.ts';

/**
 * The packages a build leaves to the runtime as ES modules, carried as modules of the Function's own.
 *
 * Turbopack leaves some packages out of the server chunks — `serverExternalPackages`, and an ES
 * module package a Pages Router page imports — and links each under `.next/node_modules`, by its
 * name and a hash (`esm-package1-1bee965fe4e3c79d`). A chunk asks for a CommonJS one with a thunk
 * the bundler follows (`<context>.x(id, () => require(id))`); an ES module one it names to the
 * runtime (`<context>.y(id)`), whose `externalImport` hands the name to `import()`, and the Function
 * had no module of that name: every render of a page that imported one failed with "No such
 * module" (`esm-externals`).
 *
 * Each one a chunk names is bundled here as Node.js would have loaded it — resolved through the
 * link from the server chunks, under the `import` condition — into an ES module the Function carries
 * under that name, which is what workerd's `import()` looks a bare name up by; a package imported
 * whole as `<link>/index.mjs`, with the chunk's import renamed to match (`linkedModuleName`). An ES
 * module of its own rather than a part of `app.cjs`: a package may await at its top level, which a
 * CommonJS bundle cannot carry. A name with no link under `.next/node_modules` is not one of these, and is
 * left as it was.
 */

/**
 * `a.y("esm-package1-1bee965fe4e3c79d/entry")`: the name a chunk imports a linked package by.
 *
 * Of the context it is read off, only the last character is asked for. A repetition there is tried
 * from every character of whatever word a chunk holds, and a build stood still over an image
 * written into it as text: 5 seconds for 100,000 characters, and four times that for twice as many.
 */
const LINKED_IMPORT =
  /(?<=[\w$])\.y\("(?<id>(?:@[\w.-]+\/)?[\w.-]+-[0-9a-f]{16}(?:\/[^"\\]*)?)"\)/gu;

/** What every such import has in it. Looked for first: the pattern reads each name of a chunk to its end. */
const RUNTIME_IMPORT = '.y("';

/** The names a chunk's code imports linked packages by, each once, in the order they appear. */
export function linkedImportsIn(code: string): string[] {
  if (!code.includes(RUNTIME_IMPORT)) return [];
  const ids = new Set<string>();
  for (const match of code.matchAll(LINKED_IMPORT)) {
    const id = match.groups?.['id'];
    if (id !== undefined) {
      ids.add(id);
    }
  }
  return [...ids];
}

/** Shared code between two of them, beside the modules named for what imports them. */
const SHARED_CHUNKS = '__linked/[name]-[hash].js';

/**
 * The legacy Worker module registry has no module URL. Rolldown's Node require helper needs
 * one before the module evaluates; retain a native URL when the registry already supplies it.
 * Each emitted chunk is mounted under its own name, including shared and scoped modules.
 */
export function linkedModuleBanner(fileName: string): string {
  const filename = path.posix.join('/bundle', fileName);
  const url = pathToFileURL(filename, { windows: false }).href;
  return [
    `if(import.meta.url===undefined)import.meta.url=${jsLiteral(url)};`,
    `if(import.meta.filename===undefined)import.meta.filename=${jsLiteral(filename)};`,
    `if(import.meta.dirname===undefined)import.meta.dirname=${jsLiteral(path.posix.dirname(filename))};`,
  ].join('');
}

/** Final names avoid percent-encoding Rolldown's preliminary hash placeholders in a banner. */
function linkedModuleURLsPlugin(): Plugin {
  return {
    name: 'upwind-linked-module-urls',
    generateBundle(_options, output) {
      for (const chunk of Object.values(output)) {
        if (chunk.type === 'chunk') {
          // Linked modules carry no source map. Their deployment blob SHA covers this final prefix.
          chunk.code = `${linkedModuleBanner(chunk.fileName)}\n${chunk.code}`;
        }
      }
    },
  };
}

/**
 * The module a package imported whole is carried as, under its link: `shiki-<hash>/index.mjs`.
 *
 * Never a module named for the link itself. Imported by a subpath too, as `shiki` and `shiki/core`
 * are, the link would be one module's name and another's directory (`shiki-<hash>/core`). A module
 * registry holds the two side by side, but workerd also mounts every module of a Worker under
 * `/bundle` as a file system, which cannot: it then answers every read there with an internal error
 * — `runtime.json`, which every render reads, among them.
 */
const WHOLE_PACKAGE_MODULE = 'index.mjs';

/** The name the Function carries the module a chunk imports as `id` under. */
export function linkedModuleName(id: string): string {
  return id === linkOf(id) ? `${id}/${WHOLE_PACKAGE_MODULE}` : id;
}

/**
 * The names the chunks import linked packages by, as each chunk is loaded into the app bundle; and
 * each import of a linked package whole renamed to the module it is carried as
 * (`linkedModuleName`). A name with no link is not carried, and is left as it was written.
 */
export function linkedImportsPlugin(
  distDir: string,
  onLinked: (id: string, file: string) => void,
): Plugin {
  const links = new Map<string, Promise<boolean>>();
  function linked(id: string): Promise<boolean> {
    const link = linkOf(id);
    let known = links.get(link);
    if (known === undefined) {
      known = isLinked(distDir, link);
      links.set(link, known);
    }
    return known;
  }
  return {
    name: 'arkor-linked-imports',
    transform: {
      filter: { id: /\/server\/chunks\/.*\.js$/u, code: /\.y\("/u },
      async handler(code, file) {
        const seen = new Set<string>();
        let rewritten: RolldownMagicString | undefined;
        for (const match of code.matchAll(LINKED_IMPORT)) {
          const id = match.groups?.['id'];
          if (id === undefined) continue;
          if (!seen.has(id)) {
            seen.add(id);
            onLinked(id, file);
          }
          const name = linkedModuleName(id);
          if (name === id || !(await linked(id))) continue;
          // The name between the quotes, which the pattern begins at the first one. Read off the
          // text, as the names are collected: only Turbopack's chunks write a link's hashed name,
          // which is this build's own, so no string an application writes holds one by chance.
          const start = match.index + match[0].indexOf('"') + 1;
          rewritten ??= new RolldownMagicString(code);
          rewritten.overwrite(start, start + id.length, name);
        }
        return rewritten === undefined ? null : { code: rewritten };
      },
    },
  };
}

/** The link a name is imported through: its package, `@scope/name-hash` or `name-hash`. */
function linkOf(id: string): string {
  const segments = id.split('/');
  return segments.slice(0, id.startsWith('@') ? 2 : 1).join('/');
}

/** Whether the build linked the package `id` names under `.next/node_modules`. */
export async function isLinked(distDir: string, id: string): Promise<boolean> {
  try {
    await stat(path.join(distDir, 'node_modules', linkOf(id)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Each module the Function carries, under the name it is imported by, its code written to a file
 * named for its place in the output. Not a file named for the module: a name is what the Function
 * imports it by, not a path the machine that builds has to be able to write.
 */
async function modulesOf(
  outDir: string,
  chunks: readonly { readonly name: string; readonly code: string }[],
): Promise<{ name: string; file: string }[]> {
  await mkdir(outDir, { recursive: true });
  return Promise.all(
    chunks.map(async ({ name, code }, index) => {
      const file = path.join(outDir, `${String(index)}.mjs`);
      await writeFile(file, code);
      return { name, file };
    }),
  );
}

/**
 * Each name to carry, by the module it is carried as. A package imported whole and by its own
 * `index.mjs` subpath would be one module under two names, either of which could be the wrong one:
 * refused, naming both, rather than one of them silently carried for the other. Refused as the
 * routes are bundled together, before a split could have put the two apart: a package exporting an
 * `./index.mjs` of its own beside its root, imported both ways, is a known limit.
 */
function entriesOf(ids: readonly string[]): Map<string, string> {
  const entries = new Map<string, string>();
  const sorted = ids.toSorted((a, b) => a.localeCompare(b));
  for (const id of sorted) {
    const name = linkedModuleName(id);
    const other = entries.get(name);
    if (other !== undefined) {
      throw new Error(
        `@stayingupwind/adapter: the Function would carry ${other} and ${id} as one module, ${name}`,
      );
    }
    entries.set(name, id);
  }
  return entries;
}

export interface LinkedExternals {
  /** Each module the Function carries: the name it is imported by, and the file it was written to. */
  readonly modules: readonly { readonly name: string; readonly file: string }[];
  readonly trace: RecordedTrace;
  /** The packages its code has a path into (`package-files.ts`). */
  readonly named: ReadonlySet<string>;
  /** Whether one of them names a declaration file (`namesDeclaration`). */
  readonly namesDeclarations: boolean;
  /** The native addons the packages need. */
  readonly native: NativeUse;
}

/** What the linked packages of a Function are bundled from. */
interface LinkedInput {
  readonly projectDir: string;
  readonly files: readonly TracedFile[];
  readonly distDir: string;
  readonly workDir: string;
  readonly kind: string;
  readonly ids: Iterable<string>;
  /** Where the WebAssembly the packages carry goes (`embedded-wasm.ts`). */
  readonly wasm: WasmCollector;
  /** What the entries trace, for the native addons among it. */
  readonly traces?: readonly NativeAddonEntryTrace[] | undefined;
}

/** The packages as they are kept for later builds, each module by the name it is carried under. */
interface LinkedCode extends BundleReport {
  readonly modules: readonly { readonly name: string; readonly code: string }[];
}

/** How `entries` are bundled, each time with what the plugins report kept to itself. */
function bundlingOf(
  { projectDir, distDir, files }: LinkedInput,
  entries: Readonly<Record<string, string>>,
  addons: NativeAddons,
) {
  const sinks: AppBundleSinks = {
    patches: [],
    stubs: [],
    externals: new Map(),
    unresolved: new Map(),
    wasm: [],
    embedded: [],
    linked: new Set(),
  };
  const inspected = new Set<string>();
  const options = {
    // Where the runtime that imports them lives: Node.js resolves the name from there, up to the
    // link in `.next/node_modules`.
    cwd: path.join(distDir, 'server', 'chunks'),
    input: entries,
    platform: 'node',
    plugins: [
      ...addons.plugins,
      globalObjectPlugin(),
      // The database drivers a chunk imports, as the app bundle resolves them (`database-pools.ts`).
      databasePoolsPlugin(),
      // And the MCP server's validator (`mcp-server.ts`).
      mcpServerPlugin(),
      // What `got` 12 to 15 loads (`http2-wrapper.ts`).
      http2WrapperPlugin(),
      embeddedWasmPlugin((module) => {
        sinks.embedded.push(module);
      }),
      packagePathsPlugin(packagePlaces(buildPaths(projectDir, distDir), files), inspected),
      pdfjsPlugin(),
      pathPlugin(),
      externalsPlugin((specifier, importer) => {
        noteImporter(sinks.externals, specifier, importer);
      }),
      linkedModuleURLsPlugin(),
    ],
    transform: {
      inject: GLOBAL_OBJECT,
      define: {
        ...THROWING_GLOBALS,
        'process.env.NODE_ENV': '"production"',
        // Binding-aware definitions preserve a module's own locals while following its emitted chunk.
        __filename: 'import.meta.filename',
        __dirname: 'import.meta.dirname',
      },
    },
    // A module these packages name and nobody installed is left to fail as it would under
    // Node.js — at run time, when the import runs — rather than failing the build: the package
    // was loaded lazily before it was bundled here, and `esm-externals` guards an `import('fail')`
    // no request ever reaches. It is recorded all the same.
    onLog(_level, log) {
      if (log.code === 'UNRESOLVED_IMPORT' && log.exporter !== undefined) {
        noteImporter(sinks.unresolved, log.exporter, log.id);
      }
    },
  } satisfies BundleOptions;
  return { options, sinks, inspected };
}

/**
 * The linked packages `ids` names, bundled as ES modules named by what the chunks import them by;
 * `undefined` when none of them is linked. An earlier build's bundle of them, where this one would
 * make the same (`kept-bundle.ts`).
 */
export async function bundleLinkedExternals(
  input: LinkedInput,
): Promise<LinkedExternals | undefined> {
  const { projectDir, distDir } = input;
  const named = new Set(input.ids);
  const linked: string[] = [];
  for (const id of named) {
    if (await isLinked(distDir, id)) {
      linked.push(id);
    }
  }
  if (linked.length === 0) {
    return undefined;
  }
  const entries = Object.fromEntries(entriesOf(linked));
  const addons = nativeAddons(input.traces ?? [], projectDir);
  const { options } = bundlingOf(input, entries, addons);
  const kept = new KeptBundle<LinkedCode>(
    buildCache(distDir, COMPILED_FILES),
    distDir,
    (places) => {
      // The rest is what is written here, and the adapter's own code is in every key (`build-cache.ts`).
      return [
        entries,
        places.of(projectDir),
        [...librariesIn(input.files)].map(([directory, name]) => [places.of(directory), name]),
        addons.traced.map((file) => places.of(file)),
      ];
    },
  );
  const made = await kept.recall(options);
  const { code, native } =
    made === undefined
      ? await bundledNow(bundlingOf(input, entries, addons), addons, kept)
      : { code: renamed(made, (place) => kept.places.at(place)), native: NO_ADDONS };
  const outDir = path.join(input.workDir, `${input.kind}-linked`);
  return {
    named: new Set(code.named),
    native,
    modules: await modulesOf(
      outDir,
      code.modules.map(({ name, code: text }) => {
        return {
          name,
          code: `${text}${nativeStandIns(native, name)}`,
        };
      }),
    ),
    trace: traceOf(code, [], input.wasm),
    namesDeclarations: code.namesDeclarations,
  };
}

/** The packages bundled by this build, and kept for the next where it is known what all of it came of. */
async function bundledNow(
  { options: { plugins, ...options }, sinks, inspected }: ReturnType<typeof bundlingOf>,
  addons: NativeAddons,
  kept: KeptBundle<LinkedCode>,
): Promise<{ readonly code: LinkedCode; readonly native: NativeUse }> {
  await using bundle = await rolldown({
    ...options,
    plugins: [kept.plugin, addons.reading(), ...plugins],
  });
  const { output } = await bundle.generate({
    format: 'esm',
    // The name it is carried under (`linkedModuleName`), exactly: workerd finds a module by the
    // name it was given, and the app bundle imports it by that name. The chunks import each other
    // by these names too, so they stay the names and not the files.
    entryFileNames: '[name]',
    chunkFileNames: SHARED_CHUNKS,
    minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
    charset: 'ascii',
    comments: { legal: false },
    sourcemap: false,
  });
  const chunks = output.filter((item): item is OutputChunk => item.type === 'chunk');
  const native = addons.use();
  const code = {
    ...reportOf(chunks, sinks),
    modules: chunks.map((chunk) => ({ name: chunk.fileName, code: chunk.code })),
  };
  const isKnown =
    needsNone(native) &&
    inspected.size === 0 &&
    code.inputs.every(({ file }) => !addons.analysed.has(file));
  if (isKnown) kept.keep(renamed(code, (id) => kept.places.of(id)));
  return { code, native };
}
