import { readFileSync } from 'node:fs';
import path from 'node:path';

import { FlattenMap, originalPositionFor, type TraceMap } from '@jridgewell/trace-mapping';

import {
  type DependencyWarning,
  displayPath,
  type FunctionDependencies,
  type FunctionWeight,
  packageOf,
} from './dependencies.ts';
import { mergedWarnings } from './function-findings.ts';
import { type NativePackage, possibleFailures, type NativeUse } from './native-packages.ts';
import { remedyFor } from './native-remedies.ts';
import type { PackageWeight } from './package-files.ts';
import type { PrerenderedEntries } from './prerendered-entries.ts';

/**
 * What a build says of the parts of packages Workers cannot run. Most packages that have one run
 * without it: knex reads its migrations' files by name, and an application that asks a database for
 * rows runs none of that. So the build goes on, and names the package, for whoever meets the error of
 * a route that does get there.
 */

/** A use as the record names it (`describeLoad`): its file, the line, and the code there. */
const USE = /^(?<file>.+?):\d+: (?<code>.+)$/su;

/** A map's name for a source, where it is not a file's: one a package's own map was written with. */
const URL_SOURCE = /^[a-z][\w+.-]*:/iu;

/**
 * The library whose own map names a source: webpack puts its name first, as in
 * `webpack://pdf.js/src/core/worker.js`. An application's own sources have Next.js's name there.
 */
const LIBRARY_SOURCE = /^webpack:\/\/(?!_N_E\/)(?<library>(?:@[\w.-]+\/)?\w[\w.-]*)\//u;

function libraryOf(source: string): string | undefined {
  return packageOf(source) ?? LIBRARY_SOURCE.exec(source)?.groups?.['library'];
}

/**
 * Where the source of `code`, in a chunk of the build, is written, by the map beside the chunk: each
 * file it may be from, with the line. None where the map is not there, or the bundle has the code
 * spelled another way.
 */
function sourcesOf(chunk: string, code: string): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  // As far as its first space: the chunk is minified, and has none after a comma.
  const [start = code] = code.split(/\s/u, 1);
  let text: string;
  let map: TraceMap;
  try {
    text = readFileSync(chunk, 'utf8');
    map = new FlattenMap(readFileSync(`${chunk}.map`, 'utf8'));
  } catch {
    return found;
  }
  for (let at = text.indexOf(start); at !== -1; at = text.indexOf(start, at + 1)) {
    const generated = text.slice(0, at).split('\n').length;
    const column = at - (text.lastIndexOf('\n', at - 1) + 1);
    const { source, line } = originalPositionFor(map, { line: generated, column });
    if (source === null) continue;
    const file = URL_SOURCE.test(source)
      ? source
      : path.resolve(path.dirname(chunk), decodeURIComponent(source));
    found.set(file, line);
  }
  return found;
}

/**
 * A warning about a chunk of the build's, said of the source that part of the chunk was made from:
 * nobody who installed a package knows it by `.next/server/chunks/_00kix5fl0x0a8._.js`.
 */
function named(projectDir: string, warning: DependencyWarning): DependencyWarning[] {
  if (warning.package !== undefined || warning.at === undefined) return [warning];
  return warning.at.map((use) => {
    const { file, code } = USE.exec(use)?.groups ?? {};
    if (file === undefined || code === undefined) return { ...warning, at: [use] };
    const sources = [...sourcesOf(path.join(projectDir, file), code)];
    const [source] = sources;
    if (source === undefined || sources.length > 1) return { ...warning, at: [use] };
    const [from, line] = source;
    const name = libraryOf(from);
    return {
      ...(name !== undefined && { package: name }),
      what: warning.what,
      at: [`${displayPath(projectDir, from)}:${String(line)}: ${code}`],
    };
  });
}

function nativeWarning({ name, broughtBy = [], entries }: NativePackage): DependencyWarning {
  const instead = remedyFor(name);
  // What Prisma generates, in `node_modules/.prisma`, is no package anybody installed.
  const by = broughtBy.filter((each) => !each.startsWith('.'));
  const load = by.length > 1 ? 'load' : 'loads';
  const brought = by.length === 0 ? '' : `, which ${by.join(' and ')} ${load}`;
  return {
    package: name,
    what: `its native addon${brought}`,
    entries,
    ...(instead !== undefined && { instead }),
  };
}

const BYTES_PER_MIB = 1_048_576;

function weightWarning({ name, bytes }: PackageWeight): DependencyWarning {
  const weight = `${String(Math.round(bytes / BYTES_PER_MIB))} MiB`;
  return { package: name, what: `the files it reads, ${weight}: a Function has no room for them` };
}

/** Everything a Function goes on without. */
export function functionWarnings(input: {
  readonly projectDir: string;
  /** What the audit of its code found (`auditFunction`). */
  readonly audited: readonly DependencyWarning[];
  readonly native: NativeUse;
  readonly prerendered: PrerenderedEntries | undefined;
  readonly tooLarge: readonly PackageWeight[];
}): DependencyWarning[] {
  const { projectDir, audited, native, prerendered, tooLarge } = input;
  // Said once of a package: what loads its addon is a load by name as well.
  const addons = new Set(native.packages.map(({ name }) => name));
  return mergedWarnings([
    ...possibleFailures(native, prerendered).map((each) => nativeWarning(each)),
    ...audited
      .flatMap((warning) => named(projectDir, warning))
      .filter((warning) => warning.package === undefined || !addons.has(warning.package)),
    ...tooLarge.map((each) => weightWarning(each)),
  ]);
}

const MAX_PLACES = 3;

/** Some of the places a warning is about, as many as say where to look. */
function placesOf(places: readonly string[]): string {
  const more = places.length - MAX_PLACES;
  const shown = places.slice(0, MAX_PLACES).join(', ');
  return more > 0 ? `${shown} and ${String(more)} more` : shown;
}

/** A warning as a line: the package, or the files of the application's own code, and the rest. */
function lineOf(warning: DependencyWarning): string {
  const { package: name, what, at = [], entries = [], instead } = warning;
  const files = new Set(at.map((use) => USE.exec(use)?.groups?.['file'] ?? use));
  const who = name ?? placesOf([...files]);
  const where = entries.length === 0 ? '' : ` (${placesOf(entries)})`;
  const remedy = instead === undefined ? '' : `. ${instead}`;
  return `  - ${who}: ${what}${where}${remedy}`;
}

/** Prints what every Function goes on without; nothing where there is no such thing. */
export function reportWarnings(
  dependencies: Readonly<Record<string, FunctionDependencies<FunctionWeight> | undefined>>,
  recordFile: string,
): void {
  const warnings = mergedWarnings(
    Object.values(dependencies).flatMap((each) => each?.warnings ?? []),
  );
  if (warnings.length === 0) return;
  console.warn(
    [
      '@stayingupwind/adapter: Workers cannot run these parts of the packages this application uses. A route that needs one fails there, and nothing else does:',
      ...warnings.map((warning) => lineOf(warning)),
      `${recordFile} says where each one is, under \`warnings\`.`,
    ].join('\n'),
  );
}
