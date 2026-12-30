import { constants } from 'node:buffer';
import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { encodedMap, FlattenMap, type SectionedSourceMapInput } from '@jridgewell/trace-mapping';
import type { SourceMapRef } from '@stayingupwind/core/bundle';
import { encodeSourceArchive } from '@stayingupwind/core/source-archive';
import type { Plugin } from 'rolldown';

import type { BlobStore } from './blobs.ts';
import { EDGE_MODULE } from './edge.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md
import type { KeptMaps } from './kept-maps.ts';
import { type ProjectBounds, projectOnly } from './project-maps.ts';

/** The module the application's own code is in, as `buildFunction` names it. */
const APP_MODULE = 'app.cjs';
const MAP_CONTENT_TYPE = 'application/json';

/**
 * What a host asks for: no maps, the maps whole, or the maps with a Function's kept to the files the
 * project wrote (`projectOnly`).
 */
export type SourceMapsOption = boolean | 'project' | undefined;

/** Whether the host asked for maps at all; `'project'` is a way of asking for them. */
export function carriesMaps(option: SourceMapsOption): option is true | 'project' {
  return option === true || option === 'project';
}

/**
 * The maps a build wrote, and the two things that have to be done with them: given to the bundler
 * as it loads a file, and tied to the file each one describes.
 */

/**
 * Hands Rolldown the maps the build it is bundling already wrote.
 *
 * Without this, a map of the Function's bundle points at the chunks Next.js emitted rather than at
 * the files the project wrote: `sourcemap: true` alone maps output back to *input*, and the input
 * here is `.next/server/chunks/ssr/…_.js`. Those chunks carry `sourceMappingURL` comments and
 * their maps sit beside them, and a bundler composes an input map through to its own output when a
 * plugin gives it one — measured on a fixture, which is the only way to know a bundler's own
 * behaviour here.
 *
 * Ordered after the patches plugin deliberately. A patch rewrites a file's contents, which makes
 * any map of that file wrong; Rolldown takes the first `load` that answers, so a patched file is
 * the patch plugin's and never reaches this one. Those files are Next.js's own internals — a frame
 * inside one maps as far as the chunk and no further, which is honest, and no file the project
 * wrote is among them.
 */

/** What Next.js names a browser map: a file name, plus this. */
export const SOURCE_MAP_SUFFIX = '.map';
/** The comment a build writes to name its map; the only thing that ties a file to one. */
const SOURCE_MAPPING_URL = '//# sourceMappingURL=';
/** How far back the comment is looked for. It is the last line of a file, or near it. */
const TAIL_LENGTH = 512;
const DATA_URL_PREFIX = 'data:';

/** The map file a source names, or nothing — an inline map needs no reading, and is left alone. */
export function mapFileOf(code: string, id: string): string | undefined {
  const tail = code.length > TAIL_LENGTH ? code.slice(-TAIL_LENGTH) : code;
  const marker = tail.lastIndexOf(SOURCE_MAPPING_URL);
  if (marker === -1) {
    return undefined;
  }
  const named =
    tail
      .slice(marker + SOURCE_MAPPING_URL.length)
      .trim()
      .split('\n', 1)[0]
      ?.trim() ?? '';
  if (named === '' || named.startsWith(DATA_URL_PREFIX)) {
    return undefined;
  }
  // As a URL, because that is how the comment spells it: Turbopack percent-encodes the brackets
  // in a chunk named `[root-of-the-server]__….js`, and a path taken literally would not exist.
  try {
    return path.join(path.dirname(id), decodeURIComponent(named));
  } catch {
    // An escape that decodes to nothing: a comment naming no file this could find, which is no
    // reason to fail the bundle it is read for.
    return undefined;
  }
}

/**
 * What a bundle is written with when the host asked for maps, and when it did not.
 *
 * `hidden`: a separate file, and no `sourceMappingURL` comment in the output — nothing inside a
 * Worker could load one, and a comment naming a file that is not there only ever misleads.
 *
 * Source contents survive composition until `storeSourceMap` extracts them into a private
 * archive. The stored map itself stays compact, and a build asking for no maps pays none of it.
 */
export function sourcemapOutput(carry: boolean): {
  readonly sourcemap: 'hidden' | false;
} {
  return { sourcemap: carry ? 'hidden' : false };
}

/**
 * A map as an object, flattened when it was written as sections; nothing when it is not a map.
 * `file` names it in the warning an index map that will not flatten is given.
 */
function parsedMap(text: string, file: string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const map = parsed as Record<string, unknown>;
  if (!Array.isArray(map['sections'])) {
    return map;
  }
  try {
    return { ...encodedMap(new FlattenMap(map as unknown as SectionedSourceMapInput)) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `@stayingupwind/adapter: ${path.basename(file)} is an index map that would not flatten (${reason}); a frame in its chunk reads as far as the chunk`,
    );
    return undefined;
  }
}

/**
 * A map's text as one list of mappings, whatever shape the build wrote it in.
 *
 * Turbopack writes an *index map* — `sections`, each a map of its own placed at an offset — for
 * the chunks of a build with debug IDs, and a plugin can turn those on for every build
 * (`@sentry/nextjs` sets `turbopack.debugIds`). Rolldown composes an input map only when it has
 * mappings of its own: given an index map, it maps the bundle to the chunk and stops there, and a
 * Function built from such chunks carries a map that names none of the project's files. Flattened,
 * the same map composes as any other.
 *
 * A plain map is handed on as it was read — it is most of them, and there is nothing to do — and so
 * is an index map that will not flatten, which a bundler then makes no worse of than before.
 */
export function flattened(text: string, file: string): string {
  // A plain map never has the key; the substring is the cheap test, and a parse is only for a map
  // it cannot rule out, such as one whose `sourcesContent` happens to say the word.
  if (!text.includes('"sections"')) {
    return text;
  }
  const map = parsedMap(text, file);
  return map === undefined || typeof map['mappings'] !== 'string' ? text : JSON.stringify(map);
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * A module of a chunk the bundle is loading, handed over with the map at `mapFile` where there is
 * one to read. Where there is not — a comment naming a map the build did not write, or a chunk the
 * hook left with none — the file is still the file, and the code already read is handed over
 * rather than read again.
 */
async function withMap(
  code: string,
  mapFile: string | undefined,
): Promise<{ code: string; map?: string; moduleType: 'js' }> {
  const map = mapFile === undefined ? undefined : await readText(mapFile);
  return map === undefined || mapFile === undefined
    ? { code, moduleType: 'js' }
    : { code, map: flattened(map, mapFile), moduleType: 'js' };
}

/** The file `sourceMapsPlugin` reads the map of `code`, the text of the file `id`, from, where it has one. */
function mapFileFor(id: string, code: string, kept: KeptMaps | undefined): string | undefined {
  const left = kept?.mapFor(id);
  // Not the map beside the chunk, where the hook left none that describes it: that one is stale.
  return left?.seen === true ? left.file : mapFileOf(code, id);
}

/** The map `sourceMapsPlugin` hands over with `code`, the text of the file `id`, as it is on disk. */
export async function inputMapOf(
  id: string,
  code: string,
  kept?: KeptMaps,
): Promise<string | undefined> {
  const file = mapFileFor(id, code, kept);
  return file === undefined ? undefined : readText(file);
}

/**
 * `kept` is what the build's `runAfterProductionCompile` left each chunk it saw (`kept-maps.ts`), and
 * is the word on that chunk's map: the map that describes it, or none — not the comment, which a
 * plugin may have stripped, or left naming a map it deleted or made stale. A chunk it did not see
 * is read by its comment, as it always was.
 */
export function sourceMapsPlugin(kept?: KeptMaps): Plugin {
  return {
    name: 'arkor-source-maps',
    load: {
      // Only what a build emits. A `.ts` of this repository's own is compiled by Rolldown itself,
      // which knows where it came from without being told.
      filter: { id: /\.(?:js|cjs|mjs)$/u },
      async handler(id) {
        let code: string;
        try {
          code = await readFile(id, 'utf8');
        } catch {
          // Not a file on disk: a virtual module another plugin resolved, which has no map.
          return null;
        }
        const file = mapFileFor(id, code, kept);
        return file === undefined && kept?.mapFor(id).seen !== true ? null : withMap(code, file);
      },
    },
  };
}

/**
 * The map a built file names, by the map's own served pathname, or nothing.
 *
 * The only thing that ties a chunk to its map. With content-addressed assets the two are named
 * independently — `01giaql8az_p-.js` names `11yysmhf277n1.js.map` — so a map cannot be found by
 * taking `.map` off a chunk's name, and a name arrived at that way belongs to no file at all.
 */
async function mapNamedBy(file: string, pathname: string): Promise<string | undefined> {
  let tail: string;
  try {
    await using handle = await open(file, 'r');
    const size = (await handle.stat()).size;
    const length = Math.min(size, TAIL_LENGTH);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    tail = buffer.toString('utf8');
  } catch {
    return undefined;
  }
  const marker = tail.lastIndexOf(SOURCE_MAPPING_URL);
  if (marker === -1) {
    return undefined;
  }
  const named =
    tail
      .slice(marker + SOURCE_MAPPING_URL.length)
      .trim()
      .split('\n', 1)[0]
      ?.trim() ?? '';
  if (named === '' || named.includes('/') || named.startsWith(DATA_URL_PREFIX)) {
    // A map beside the file it describes is the only shape a build here writes; anything else is
    // one this cannot place, and a wrong association would be worse than none.
    return undefined;
  }
  return `${pathname.slice(0, pathname.lastIndexOf('/') + 1)}${named}`;
}

/**
 * A browser map flattened before its contents are extracted by `storeSourceMap`.
 * A file that is not a map is not carried.
 */
async function carriedClientMap(file: string): Promise<string | undefined> {
  const text = await readText(file);
  const map = text === undefined ? undefined : parsedMap(text, file);
  if (map === undefined || typeof map['mappings'] !== 'string') {
    return undefined;
  }
  return JSON.stringify(map);
}

/**
 * Keep source text separately from the map read to place a stack. Both are private blobs, never
 * static files or Function modules, and the archive's index follows the final map's sources.
 */
export async function storeSourceMap(
  blobs: BlobStore,
  text: string,
  mapFile: string,
): Promise<Pick<SourceMapRef, 'blob' | 'sources'>> {
  const map = parsedMap(text, mapFile);
  if (map === undefined) return { blob: await blobs.putText(text, MAP_CONTENT_TYPE) };
  const contents = map['sourcesContent'];
  const sourceContents: readonly unknown[] | undefined = Array.isArray(contents)
    ? contents
    : undefined;
  const sources = map['sources'];
  const archive =
    sourceContents !== undefined && Array.isArray(sources)
      ? encodeSourceArchive(sources.map((_, at) => sourceContents[at]))
      : undefined;
  const compact = JSON.stringify(
    Object.fromEntries(Object.entries(map).filter(([key]) => key !== 'sourcesContent')),
  );
  return {
    blob: await blobs.putText(compact, MAP_CONTENT_TYPE),
    ...(archive !== undefined && {
      sources: await blobs.put(archive, 'application/octet-stream'),
    }),
  };
}

/** The map file of a built browser chunk: what the hook left it where it saw it, else what it names. */
async function browserMapOf(
  file: { readonly pathname: string; readonly filePath: string },
  maps: ReadonlyMap<string, string>,
  kept: KeptMaps | undefined,
): Promise<string | undefined> {
  const left = kept?.mapFor(file.filePath);
  if (left?.seen === true) {
    return left.file;
  }
  const named = await mapNamedBy(file.filePath, file.pathname);
  return named === undefined ? undefined : maps.get(named);
}

/**
 * Each map under the name of the file it describes, which is what a browser's stack frame says.
 *
 * `maps` are the maps among the static files, by their own served pathname, as files; `kept`, what
 * the build's `runAfterProductionCompile` left each chunk it saw (`kept-maps.ts`), which is the word
 * on that chunk's map where there is one — as in `sourceMapsPlugin`.
 *
 * A map nothing names is dropped: nothing could ever look it up, and carrying it would be bytes
 * in every deployment for no reader.
 */
export async function linkClientMaps(
  built: readonly { readonly pathname: string; readonly filePath: string }[],
  maps: ReadonlyMap<string, string>,
  blobs: BlobStore,
  kept?: KeptMaps,
): Promise<SourceMapRef[]> {
  if (kept === undefined && maps.size === 0) {
    return [];
  }
  const linked: SourceMapRef[] = [];
  for (const file of built) {
    const mapFile = await browserMapOf(file, maps, kept);
    const text = mapFile === undefined ? undefined : await carriedClientMap(mapFile);
    if (text !== undefined) {
      linked.push({
        kind: 'client',
        name: file.pathname,
        ...(await storeSourceMap(blobs, text, mapFile ?? file.filePath)),
      });
    }
  }
  return linked;
}

/**
 * Whether a Function's module has a map to be kept. One longer than V8 lets a string be cannot be
 * read, and is left out, with a word: that is the map of some 200 MiB of code, and a host that splits
 * a Function of that size has it bundled whole first, to find out that it is.
 */
async function hasReadableMap(mapFile: string): Promise<boolean> {
  let size: number;
  try {
    ({ size } = await stat(mapFile));
  } catch {
    return false;
  }
  if (size <= constants.MAX_STRING_LENGTH) return true;
  console.warn(
    `@stayingupwind/adapter: ${path.basename(mapFile)} is too long to be read, and is left out; a frame in its module reads as far as the module`,
  );
  return false;
}

/** A Function's map kept to the project's own files, or nothing — and a word — when it cannot be. */
async function keptToProject(mapFile: string, project: ProjectBounds): Promise<string | undefined> {
  try {
    return projectOnly(await readFile(mapFile, 'utf8'), mapFile, project, true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `@stayingupwind/adapter: ${path.basename(mapFile)} could not be kept to the project's own files (${reason}); it is carried whole`,
    );
    return undefined;
  }
}

/**
 * The names a Function's code is uploaded under: `app.cjs` and `edge.cjs`, as they always were, and
 * `app-2.cjs` and `edge-2.cjs` for the Function `app-2`. A server's stack frame names the module,
 * so a frame from one app Function is not read against another's map.
 */
export function codeModules(name: string): { readonly app: string; readonly edge: string } {
  const suffix = /^app(-\d+)$/u.exec(name)?.[1];
  return suffix === undefined
    ? { app: APP_MODULE, edge: EDGE_MODULE }
    : { app: `app${suffix}.cjs`, edge: `edge${suffix}.cjs` };
}

/**
 * The maps of this Function's own modules.
 *
 * The two that hold the application's code — `app.cjs`, and `edge.cjs` for the entrypoints Next.js
 * built for its edge runtime; `app-2.cjs` and `edge-2.cjs` in the app Function `app-2` of a split
 * build (`codeModules`). The runtime's `index.mjs` is this package's own source, built without a
 * map on purpose: a host debugging the runtime has the sources.
 *
 * Named `<function>/<module>`, the way the bundle already names a Function: the app and the
 * middleware Function of one deployment both hold an `app.cjs`, and a map that named only the
 * module would be two different maps under one name.
 *
 * `project`, when the host asked for maps kept to the project's own files (`projectOnly`): where
 * the project is, and which directories of it are the build's rather than its own. A map that
 * cannot be kept so is carried whole, said once: a map is there to read a stack by, and is no
 * reason for a build that produced one to fail.
 */
export async function functionSourceMaps(
  blobs: BlobStore,
  kind: string,
  built: { readonly app: string; readonly edge: string | undefined },
  project?: ProjectBounds,
): Promise<SourceMapRef[]> {
  const names = codeModules(kind);
  const modules = [
    { module: names.app, file: built.app },
    ...(built.edge === undefined ? [] : [{ module: names.edge, file: built.edge }]),
  ];
  const maps: SourceMapRef[] = [];
  for (const { module, file } of modules) {
    const mapFile = `${file}${SOURCE_MAP_SUFFIX}`;
    if (await hasReadableMap(mapFile)) {
      const kept = project === undefined ? undefined : await keptToProject(mapFile, project);
      maps.push({
        kind: 'function',
        name: `${kind}/${module}`,
        ...(await storeSourceMap(blobs, kept ?? (await readFile(mapFile, 'utf8')), mapFile)),
      });
    }
  }
  return maps;
}
