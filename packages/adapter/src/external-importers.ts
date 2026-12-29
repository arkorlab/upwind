import { readFileSync } from 'node:fs';
import path from 'node:path';

import { placesIn, sourcesAt } from './chunk-sources.ts';
import type { BundleDependencies, DependencyWarning } from './dependencies.ts';

/**
 * Whose code asks for a module by its name, where the bundler says that a chunk of the build does: the
 * module is `node:vm`, say, and what brought it in a package of a package.
 *
 * Turbopack makes such a module one of the chunk's own, which nobody wrote, and the code that asks for
 * it has no more than its id, `b.r(81543)`, in that chunk or in any other:
 *
 *     81543,(e,r)=>{r.exports=e.x("node:vm",()=>require("node:vm"))}
 *
 * For an `import()` it makes one more, which loads the chunks that the first is in, and it is that one
 * the code asks for: `961,e=>{e.v(r=>Promise.all([…]).then(()=>r(81543)))}`. So the ids are followed to
 * code that somebody wrote, and the map beside its chunk says where (`chunk-sources.ts`).
 */

/** Who has some code, and in which file: a package, or, where none is named, the application. */
type Holder = Pick<DependencyWarning, 'at' | 'package'>;

/**
 * Who has the code that `sought` matches in `file`, one of the build's chunks: the chunk itself, where
 * it has no map, as webpack's have not, and nobody where nothing in it matches.
 */
export type HoldersOf = (file: string, sought: RegExp) => readonly Holder[];

/**
 * A module that Turbopack made, as far as the first thing it does: its id, the parameters of its
 * function, and the call that takes a module from outside the build (`x`), or answers with one that
 * has yet to be loaded (`v`).
 */
const MADE = /(?<![\w$])(?<id>\d+|"\[[^"\n]+"),[^"=]{1,60}=>\s*\{[^(]*\.[vx]\(/u;

/** What stands before the id where a module is asked for: by an import, a `require`, or an `import()`. */
const ASKED = /(?:\.[Air]|\.then\(\(\)\s*=>\s*(?:\{\s*return\s+)?[\w$]+)$/u;
/** As much of the code before the id as that takes. */
const ASKED_LENGTH = 80;

/** The id of the module that a place in a chunk's text is in, where that is one Turbopack made. */
function madeModuleAt(text: string, at: number): string | undefined {
  // Such a module ends no block of its own before the place, so the last that ended is another's. The
  // place itself is in, for one that is the bracket of the call.
  return MADE.exec(text.slice(text.lastIndexOf('}', at) + 1, at + 1))?.groups?.['id'];
}

/** The chunks of one bundle, and who asks for each module of theirs that was looked for. */
interface Chunks {
  readonly projectDir: string;
  readonly files: readonly string[];
  readonly askers: Map<string, readonly Holder[]>;
}

function read(chunks: Chunks, file: string): Buffer | undefined {
  try {
    return readFileSync(path.join(chunks.projectDir, file));
  } catch {
    // What a build goes on without is not worth failing it over.
    return undefined;
  }
}

/** Who has the code at `places` in the text of `file`. */
function holdersAt(
  chunks: Chunks,
  file: string,
  text: string,
  places: readonly number[],
): Holder[] {
  const made = new Set<string>();
  const written: number[] = [];
  for (const at of places) {
    const id = madeModuleAt(text, at);
    if (id === undefined) written.push(at);
    else made.add(id);
  }
  const asking = [...made].flatMap((id) => askersOf(chunks, id));
  if (written.length === 0) return asking;
  const chunk = path.join(chunks.projectDir, file);
  const sources = sourcesAt(chunks.projectDir, { chunk, text }, written);
  return [
    ...asking,
    ...written.map((at) => {
      const source = sources.get(at);
      return {
        ...(source?.package !== undefined && { package: source.package }),
        at: [source?.file ?? file],
      };
    }),
  ];
}

/** Who asks for the module `id`, in any of the chunks. */
function askersOf(chunks: Chunks, id: string): readonly Holder[] {
  const known = chunks.askers.get(id);
  if (known !== undefined) return known;
  // Nobody yet, so that two modules that ask for each other are not followed round and round.
  chunks.askers.set(id, []);
  const request = `(${id})`;
  const askers = chunks.files.flatMap((file) => {
    // Searched before it is made a string, since an application may have hundreds of megabytes of them.
    const bytes = read(chunks, file);
    if (bytes?.includes(request) !== true) return [];
    const text = bytes.toString('utf8');
    const places = placesIn(text, request).filter((at) =>
      ASKED.test(text.slice(Math.max(0, at - ASKED_LENGTH), at)),
    );
    return holdersAt(chunks, file, text, places);
  });
  chunks.askers.set(id, askers);
  return askers;
}

/** Says who has the code of a Function's bundles. Nothing is read until it is asked. */
export function holdersIn(
  projectDir: string,
  { edge, ...app }: BundleDependencies & { readonly edge?: BundleDependencies },
): HoldersOf {
  const bundles = [app, ...(edge === undefined ? [] : [edge])].map(({ buildOutput }): Chunks => {
    const files = buildOutput.map(({ file }) => file).filter((file) => file.endsWith('.js'));
    return { projectDir, files, askers: new Map() };
  });
  return (file, sought) => {
    const chunks = bundles.find(({ files }) => files.includes(file));
    const text = chunks && read(chunks, file)?.toString('utf8');
    if (chunks === undefined || text === undefined) return [];
    // eslint-disable-next-line security/detect-non-literal-regexp -- one the audit has, to find every match.
    const places = [...text.matchAll(new RegExp(sought, 'gu'))].map(({ index }) => index);
    return holdersAt(chunks, file, text, places);
  };
}
