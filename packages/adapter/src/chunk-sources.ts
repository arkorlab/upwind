import { readFileSync } from 'node:fs';
import path from 'node:path';

import { FlattenMap, originalPositionFor, type TraceMap } from '@jridgewell/trace-mapping';

import { displayPath, packageOf } from './dependencies.ts';

/**
 * Where the code of a chunk of the build is written, by the map beside the chunk: nobody who installed
 * a package knows it by `.next/server/chunks/_00kix5fl0x0a8._.js`. Turbopack writes such a map for
 * every chunk, and webpack for none of the server's.
 */

/** A map's name for a source, where it is not a file's: one a package's own map was written with. */
const URL_SOURCE = /^[a-z][\w+.-]*:/iu;

/**
 * The library whose own map names a source: webpack puts its name first, as in
 * `webpack://pdf.js/src/core/worker.js`. An application's own sources have Next.js's name there.
 */
const LIBRARY_SOURCE = /^webpack:\/\/(?!_N_E\/)(?<library>(?:@[\w.-]+\/)?\w[\w.-]*)\//u;

/** A line of a source: its file, as the dependency record names one, and the package that is of. */
export interface SourceLine {
  readonly package: string | undefined;
  readonly file: string;
  readonly line: number;
}

/**
 * Where the code at each of `places` in `text`, the code of `chunk`, is written. Without the places
 * that the chunk's map says nothing of, which are all of them where there is no map to read.
 */
export function sourcesAt(
  projectDir: string,
  { chunk, text }: { readonly chunk: string; readonly text: string },
  places: readonly number[],
): Map<number, SourceLine> {
  const sources = new Map<number, SourceLine>();
  let map: TraceMap;
  try {
    map = new FlattenMap(readFileSync(`${chunk}.map`, 'utf8'));
  } catch {
    return sources;
  }
  for (const at of places) {
    const generated = text.slice(0, at).split('\n').length;
    const column = at - (text.lastIndexOf('\n', at - 1) + 1);
    const { source, line } = originalPositionFor(map, { line: generated, column });
    if (source === null) continue;
    const file = URL_SOURCE.test(source)
      ? source
      : path.resolve(path.dirname(chunk), decodeURIComponent(source));
    sources.set(at, {
      package: packageOf(file) ?? LIBRARY_SOURCE.exec(file)?.groups?.['library'],
      file: displayPath(projectDir, file),
      line,
    });
  }
  return sources;
}

/** Every place in `text` where `part` is. */
export function placesIn(text: string, part: string): number[] {
  const places: number[] = [];
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) places.push(at);
  return places;
}
