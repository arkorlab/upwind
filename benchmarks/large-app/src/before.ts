/**
 * What a build finds when it starts. Only a project's first build finds nothing: the others come
 * after an edit in the same directory, or in a CI job that restored what the last one saved.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { HANDED_FILE } from './generate.ts';

export const BEFORE = [
  'nothing',
  'build',
  'edit',
  'edit-handler',
  'edit-shared',
  'edit-config',
  'restore',
] as const;
export type Before = (typeof BEFORE)[number];

const CACHE = path.join('.next', 'cache');
/** What the documentation has a CI job keep (`develop/build-performance`), and nothing beside it. */
const RESTORED = ['turbopack', 'upwind', '.tsbuildinfo'].map((name) => path.join(CACHE, name));
const BUILT = ['.arkor', '.upwind', '.next', HANDED_FILE];

export function beforeOf(value: string): Before {
  const before = BEFORE.find((each) => each === value);
  if (before === undefined) {
    throw new Error(`--after takes ${BEFORE.join(', ')}, and was given ${value}`);
  }
  return before;
}

function remove(appDir: string, names: readonly string[]): void {
  for (const name of names) rmSync(path.join(appDir, name), { recursive: true, force: true });
}

/** Leaves `appDir` as a new checkout that has only the cache. */
function restore(appDir: string): void {
  // Beside the build, for a rename to be enough, and by a name nothing else there can have: whoever
  // measures chooses where the results go, in the application too.
  const saved = mkdtempSync(path.join(appDir, 'restored-'));
  for (const name of RESTORED) {
    if (!existsSync(path.join(appDir, name))) continue;
    mkdirSync(path.dirname(path.join(saved, name)), { recursive: true });
    renameSync(path.join(appDir, name), path.join(saved, name));
  }
  remove(appDir, BUILT);
  renameSync(path.join(saved, '.next'), path.join(appDir, '.next'));
  rmSync(saved, { recursive: true });
}

/** The page of the route at `place`, where the application has as many. */
export function routePage(appDir: string, place: number): string {
  return path.join(appDir, 'app', `r${String(place).padStart(4, '0')}`, 'page.js');
}

/** A place in a file of the application, and what an edit made at `at` has there. */
interface Edit {
  readonly file: string;
  /** Finds the place, and under the name `at` when it was edited last. */
  readonly place: RegExp;
  readonly written: (at: string) => string;
}

/** Makes an edit no build before has compiled, and says what it wrote. */
function make(appDir: string, { file, place, written }: Edit): string {
  const text = readFileSync(path.join(appDir, file), 'utf8');
  const found = place.exec(text);
  if (found === null) throw new Error(`${file} is not as generate.ts wrote it`);
  const at = String(Math.max(Date.now(), Number(found.groups?.['at'] ?? 0) + 1));
  writeFileSync(path.join(appDir, file), text.replace(place, written(at)));
  return at;
}

/** Each keeps the answers of the routes, which `check.ts` works out of the same modules. */
const HANDLER: Edit = {
  file: 'app/api/h0000/route.js',
  place: /Response\.json\(\{ (?:edited: (?<at>\d+), )?/u,
  written: (at) => `Response.json({ edited: ${at}, `,
};
/** A module that every route imports: no number is ever the one it is compared with. */
const SHARED: Edit = {
  file: 'lib/core.js',
  place: /mix\(a, b\) \{\n(?:  if \(b === -(?<at>\d+)\) return 1;\n)?/u,
  written: (at) => `mix(a, b) {\n  if (b === -${at}) return 1;\n`,
};
const CONFIG: Edit = {
  file: 'next.config.mjs',
  place: /export default \{\n(?:  env: \{ EDITED_AT: '(?<at>\d+)' \},\n)?/u,
  written: (at) => `export default {\n  env: { EDITED_AT: '${at}' },\n`,
};

/** Changes what a route renders, the first one or that at `place`, and says what it wrote. */
export function edit(appDir: string, place = 0): string {
  const route = path.relative(appDir, routePage(appDir, place));
  // With the place in it: checkouts that build at once are edited within the same millisecond.
  const named = (at: string): string => `${at}-${String(place)}`;
  const at = make(appDir, {
    file: existsSync(path.join(appDir, route)) ? route : path.join('app', 'page.js'),
    place: /<main(?: data-edited="(?<at>\d+)[^"]*")?/u,
    written: (when) => `<main data-edited="${named(when)}"`,
  });
  return named(at);
}

/** What is edited before a build that comes after another. */
const EDITS: Readonly<Record<Before, ((appDir: string) => string) | undefined>> = {
  nothing: undefined,
  build: undefined,
  edit,
  'edit-handler': (appDir) => make(appDir, HANDLER),
  'edit-shared': (appDir) => make(appDir, SHARED),
  'edit-config': (appDir) => make(appDir, CONFIG),
  restore: edit,
};

/**
 * Leaves the application as `before` says the next build is to find it. With `saved`, the adapter
 * alone runs, on a build that was kept: of `.next`, what the adapter itself left there is all that
 * goes.
 */
export function prepare(appDir: string, before: Before, saved = false): void {
  if (before === 'nothing') {
    remove(appDir, saved ? ['.arkor', '.upwind', path.join(CACHE, 'upwind')] : BUILT);
    return;
  }
  if (saved && before !== 'build') {
    throw new Error(
      '--saved runs the adapter alone, which no edit reaches: --after nothing or build',
    );
  }
  if (!existsSync(path.join(appDir, CACHE))) {
    throw new Error(`${appDir} has no build to come after: run one with --after nothing`);
  }
  if (before === 'restore') restore(appDir);
  EDITS[before]?.(appDir);
}
