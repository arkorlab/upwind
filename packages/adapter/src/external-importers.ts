import { readFileSync } from 'node:fs';
import path from 'node:path';

import { decode } from '@jridgewell/sourcemap-codec';
import type { Node } from '@oxc-project/types';

import { parseChunk } from './chunk-ast.ts';
import { type BundleTrace, displayPath, packageOf } from './dependencies.ts';
import { isUnder } from './fs.ts';
import { FUNCTION_TYPES, isNode } from './load-visits.ts';
import { resolvedSource } from './project-maps.ts';
import { flattened, mapFileOf } from './source-maps.ts';

/**
 * Whose code asks for a module the Function would not have, for the audit's refusal to name: the
 * module is `node:vm`, say, and what brought it in a package of a package. Worked out for a build
 * that is refused, and for no other.
 *
 * The bundler knows which file asks, and a package's own is the answer. A chunk of the build is
 * not: it holds many modules, under names nobody wrote. Turbopack makes an external a module of its
 * own there, `81543,(e,r)=>{r.exports=e.x("node:vm",()=>require("node:vm"))}`, and the modules that
 * ask for it have only that id, in the same chunk or in another. The map beside a chunk says which
 * files each of its modules was made of, and what is in them, where the map carries it, says which
 * of them has the import. Without a map, and webpack writes none, the chunk is what is named.
 */

/** The files that ask for each external of a bundle, by path, as the bundler met them. */
export type ExternalImporters = Map<string, Set<string>>;

export function addImporter(
  importers: ExternalImporters | undefined,
  external: string,
  file: string | undefined,
): void {
  if (importers !== undefined && file !== undefined) {
    const files = importers.get(external) ?? new Set();
    importers.set(external, files.add(file));
  }
}

/** Each module a source asks for: by an `import`, an `export … from`, an `import()` or a `require`. */
const REQUESTS =
  /\b(?:from|import|(?:import|require)\s*\()\s*(?<quote>["'`])(?<request>[^"'`\n]+)\k<quote>/gu;
const NODE_SCHEME = /^node:/u;
/** What stands before the id a module is asked for by: a method of the module's context, `e.i(…)`. */
const CONTEXT_METHOD = /\.[\w$]+$/u;
/** As much of the code before an id as such a method's name takes. */
const METHOD_LENGTH = 16;

/** Whether `source` asks for `external`, with the `node:` prefix or without. */
function asksFor(source: string, external: string): boolean {
  const bare = external.replace(NODE_SCHEME, '');
  for (const match of source.matchAll(REQUESTS)) {
    if (match.groups?.['request']?.replace(NODE_SCHEME, '') === bare) {
      return true;
    }
  }
  return false;
}

/** A chunk of the build, as it is on disk. */
interface Chunk {
  readonly file: string;
  readonly code: string;
}

/** A module of a chunk: the ids it is installed under, as they are written, and where its code is. */
interface ChunkModule {
  readonly chunk: Chunk;
  readonly ids: readonly string[];
  readonly start: number;
  readonly end: number;
}

/** The modules Turbopack put in `chunk`: each a function, after the ids it is installed under. */
function modulesOf(chunk: Chunk): ChunkModule[] {
  const modules: ChunkModule[] = [];
  const pending: Node[] = [parseChunk(chunk.code)];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    let ids: string[] = [];
    const children = Object.values(node)
      .flat()
      .filter((child) => isNode(child));
    for (const child of children) {
      if (node.type === 'ArrayExpression' && child.type === 'Literal') {
        ids.push(chunk.code.slice(child.start, child.end));
        continue;
      }
      if (ids.length > 0 && FUNCTION_TYPES.has(child.type)) {
        modules.push({ chunk, ids, start: child.start, end: child.end });
      } else {
        pending.push(child);
      }
      ids = [];
    }
  }
  return modules;
}

/** Where `chunk` asks for one of the modules named by `ids`. */
function requestsFor({ code }: Chunk, ids: ReadonlySet<string>): number[] {
  const found: number[] = [];
  for (const id of ids) {
    const call = `(${id})`;
    for (let at = code.indexOf(call); at !== -1; at = code.indexOf(call, at + 1)) {
      if (CONTEXT_METHOD.test(code.slice(Math.max(0, at - METHOD_LENGTH), at))) {
        found.push(at);
      }
    }
  }
  return found;
}

/** The modules that ask for `external`, which `file`, one of `chunks`, has the `require` of. */
function modulesAsking(external: string, file: string, chunks: readonly Chunk[]): ChunkModule[] {
  const holders = chunks
    .filter((chunk) => chunk.file === file)
    .flatMap((chunk) => modulesOf(chunk))
    .filter(({ chunk, start, end }) => asksFor(chunk.code.slice(start, end), external));
  const ids = new Set(holders.flatMap((module) => module.ids));
  const asking = chunks.flatMap((chunk) => {
    const requests = requestsFor(chunk, ids);
    return requests.length === 0
      ? []
      : modulesOf(chunk).filter(({ start, end }) =>
          requests.some((request) => start <= request && request < end),
        );
  });
  return asking.length === 0 ? holders : asking;
}

/** What is read of a chunk's map here. */
interface ChunkMap {
  readonly mappings: string;
  readonly sources: readonly (string | null)[];
  readonly sourcesContent?: readonly (string | null)[] | undefined;
  readonly sourceRoot?: string | undefined;
}

/** The sources of `map` that the code of `module` was made of, by their place in its list. */
function sourcesWithin({ chunk, start, end }: ChunkModule, map: ChunkMap): Set<number> {
  const sources = new Set<number>();
  const lines = chunk.code.split('\n');
  let lineStart = 0;
  for (const [line, segments] of decode(map.mappings).entries()) {
    for (const [column, source] of segments) {
      if (source !== undefined && start <= lineStart + column && lineStart + column < end) {
        sources.add(source);
      }
    }
    lineStart += (lines[line]?.length ?? 0) + 1;
  }
  return sources;
}

/**
 * The files `module` was made of that ask for `external`, as the dependency record names a file; of
 * a package whose map carries no text of its own, the package.
 */
function namesOf(module: ChunkModule, external: string, projectDir: string): string[] {
  const mapFile = mapFileOf(module.chunk.code, module.chunk.file);
  if (mapFile === undefined) {
    return [];
  }
  const map = JSON.parse(flattened(readFileSync(mapFile, 'utf8'), mapFile)) as ChunkMap;
  const base = path.dirname(mapFile);
  const sources = [...sourcesWithin(module, map)].map((index) => {
    return {
      file: resolvedSource(map.sources[index] ?? '', map.sourceRoot, base),
      asks: asksFor(map.sourcesContent?.[index] ?? '', external),
    };
  });
  const asking = sources.filter(({ asks }) => asks);
  return asking.length > 0
    ? asking.map(({ file }) => displayPath(projectDir, file))
    : sources.map(({ file }) => packageOf(file) ?? displayPath(projectDir, file));
}

/** Where the files of a bundle are: the project, and its build output. */
interface BundlePaths {
  readonly projectDir: string;
  readonly distDir: string;
}

function isChunk(file: string, { distDir }: BundlePaths): boolean {
  return file.endsWith('.js') && isUnder(path.join(distDir, 'server'), file);
}

/** Who asks for `external` in `file`, one of the build's chunks: nobody, where that cannot be told. */
function askersIn(
  file: string,
  external: string,
  trace: BundleTrace,
  paths: BundlePaths,
): string[] {
  const chunks = trace.inputs
    .map((input) => input.file)
    .filter((input) => isChunk(input, paths))
    .map((input) => ({ file: input, code: readFileSync(input, 'utf8') }));
  return modulesAsking(external, file, chunks).flatMap((module) =>
    namesOf(module, external, paths.projectDir),
  );
}

/** Who asks for an external of `bundle`, for the audit to ask of one it refuses. */
export function importersIn(
  bundle: { readonly trace: BundleTrace; readonly importers: ExternalImporters | undefined },
  paths: BundlePaths,
): (external: string) => readonly string[] {
  const { trace, importers } = bundle;
  return (external) => {
    const files = [...(importers?.get(external) ?? [])];
    // One the bundler met and left out has no part in what the Function asks for.
    const kept = files.filter((file) =>
      trace.inputs.some((input) => input.file === file && input.bytes > 0),
    );
    const names = (kept.length > 0 ? kept : files).flatMap((file) => {
      let askers: string[] = [];
      try {
        askers = isChunk(file, paths) ? askersIn(file, external, trace, paths) : [];
      } catch {
        // A chunk or a map that cannot be read is not what the build is refused for.
      }
      return askers.length > 0 ? askers : [displayPath(paths.projectDir, file)];
    });
    return [...new Set(names)].toSorted((a, b) => a.localeCompare(b));
  };
}
