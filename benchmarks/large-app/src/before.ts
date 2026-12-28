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

export const BEFORE = ['nothing', 'build', 'edit', 'restore'] as const;
export type Before = (typeof BEFORE)[number];

const CACHE = path.join('.next', 'cache');
/** What the documentation has a CI job keep (`develop/build-performance`), and nothing beside it. */
const RESTORED = ['turbopack', 'upwind', '.tsbuildinfo'].map((name) => path.join(CACHE, name));
const EDITED = /<main(?: data-edited="(?<at>\d+)[^"]*")?/u;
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

/**
 * Changes what a route renders, the first one or that at `place`, to something no build before has
 * compiled, and says what.
 */
export function edit(appDir: string, place = 0): string {
  const route = routePage(appDir, place);
  const page = existsSync(route) ? route : path.join(appDir, 'app', 'page.js');
  const text = readFileSync(page, 'utf8');
  const before = Number(EDITED.exec(text)?.groups?.['at'] ?? 0);
  // With the place in it: checkouts that build at once are edited within the same millisecond.
  const at = `${String(Math.max(Date.now(), before + 1))}-${String(place)}`;
  writeFileSync(page, text.replace(EDITED, `<main data-edited="${at}"`));
  return at;
}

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
  if (before !== 'build') edit(appDir);
}
