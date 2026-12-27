import type { Dirent } from 'node:fs';
import { lstat, opendir, readlink, stat } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { BUNDLE_PATH } from '../deploy/preflight.ts';

/**
 * What of the project changed after its build was written: the files under it newer than the
 * bundle, which a preview serves as they were before. Every file counts — the sources, the
 * configuration, an `.env` file Next.js inlines, the manifest and lockfile an upgrade rewrites — but
 * what a build, an install or a tool writes for itself.
 */

/**
 * The project's own directories a build, an install or a tool writes, skipped where they are: the
 * build's among them, which the bundle is in.
 */
const WRITTEN_DIRECTORIES = new Set([
  '.git',
  '.next',
  '.turbo',
  '.upwind',
  '.vercel',
  '.wrangler',
  'out',
  path.dirname(BUNDLE_PATH),
]);
/** What is skipped wherever it is: the dependencies. */
const DEPENDENCIES = 'node_modules';
/** Files a build or a tool rewrites as it runs, wherever they are. */
const WRITTEN_FILES = new Set(['.DS_Store', 'next-env.d.ts']);
const WRITTEN_SUFFIX = '.tsbuildinfo';
/**
 * How the name of a log ends, which the output of a command is kept in. `upwind build > build.log`
 * leaves the log newer than the bundle, since Next.js prints its routes once the bundle is written,
 * and the build the notice asks for writes the log again: the notice would never go.
 */
const LOG_SUFFIX = '.log';
/**
 * The directory Next.js serves as it is, by the path it and the adapter open it with
 * (`static-files.ts`): a file in it is the application's, whatever it is called.
 */
const SERVED_DIRECTORY = 'public';
/**
 * Where `next dev` keeps its rules for agents, at the top of the project. It writes them the first
 * time it starts and again when an upgrade changes them, and no build reads the file: a project
 * built before then would be told that its build is older than `AGENTS.md`.
 */
const AGENT_RULES = 'AGENTS.md';
/**
 * How many links are read on the way to the served directory, at most: a loop of them has no end.
 * A system gives up on a path well before as many, Linux after 40, so none it opens is cut short.
 */
const MAX_LINKS = 64;
/** How many entries are looked at, at most: a larger project is walked only that far. */
const MAX_ENTRIES = 50_000;
/** How many files are asked for their times at once. */
const STAT_BATCH = 64;
/** How many of the changed files are named. */
const NAMED = 3;

export interface Changed {
  /** How many files are newer than the build, as far as the walk went. */
  readonly count: number;
  /** The first of them, relative to the project, in the order the walk found them. */
  readonly named: readonly string[];
}

/** What one directory holds that counts, by name: its directories to walk, and its files. */
interface Listing {
  readonly entries: number;
  readonly directories: readonly string[];
  readonly files: readonly string[];
}

function skipped(entry: Dirent, top: boolean): boolean {
  // A link is not followed: what it points at is another directory's, or the dependencies'.
  if (entry.isSymbolicLink()) {
    return true;
  }
  if (entry.isDirectory()) {
    return entry.name === DEPENDENCIES || (top && WRITTEN_DIRECTORIES.has(entry.name));
  }
  return (
    WRITTEN_FILES.has(entry.name) ||
    entry.name.endsWith(WRITTEN_SUFFIX) ||
    (top && entry.name === AGENT_RULES)
  );
}

/** As many of a directory's entries as `budget` allows; none where it cannot be read. */
async function entriesOf(directory: string, budget: number): Promise<Dirent[]> {
  const read: Dirent[] = [];
  try {
    // Read as a stream, so a directory larger than the budget is not read whole first.
    const stream = await opendir(directory);
    for await (const entry of stream) {
      read.push(entry);
      if (read.length >= budget) {
        break;
      }
    }
  } catch {
    return read;
  }
  return read;
}

/** The place a path is at, as its volume tells one from another; none where nothing is there. */
async function placeOf(file: string): Promise<string | undefined> {
  try {
    // As integers of any size: a file's number on NTFS does not fit a double.
    const { dev, ino } = await lstat(file, { bigint: true });
    return `${String(dev)}:${String(ino)}`;
  } catch {
    return undefined;
  }
}

/** What is at a path: a directory, a link by what it says, or neither. A link is not opened. */
async function entryAt(file: string): Promise<'directory' | { readonly link: string } | undefined> {
  try {
    const found = await lstat(file);
    if (found.isSymbolicLink()) {
      return { link: await readlink(file) };
    }
    return found.isDirectory() ? 'directory' : undefined;
  } catch {
    return undefined;
  }
}

/** A path as the names that lead to it from the project; nothing where it is not in the project. */
function namesWithin(projectDir: string, file: string): string[] | undefined {
  const relative = path.relative(projectDir, file);
  const outside =
    relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  return outside ? undefined : relative.split(path.sep).filter((name) => name !== '');
}

/**
 * The directories that names lead through from the project, none of them a link; nothing where
 * they lead to no directory, or out of the project.
 *
 * A link is read for what it says, a name at a time, and never opened, so that the walk still
 * follows none. One that leads out of the project leads to files the walk does not reach, and on
 * Windows it may name a share on another machine, which opening the link would sign in to.
 */
async function leadsThrough(
  projectDir: string,
  names: readonly string[],
  links = MAX_LINKS,
): Promise<string[] | undefined> {
  const passed: string[] = [];
  for (const [index, name] of names.entries()) {
    const here = path.join(projectDir, ...passed, name);
    const found = await entryAt(here);
    if (found !== 'directory') {
      const led =
        found === undefined || links === 0
          ? undefined
          : namesWithin(projectDir, path.resolve(path.dirname(here), found.link));
      return led === undefined
        ? undefined
        : leadsThrough(projectDir, [...led, ...names.slice(index + 1)], links - 1);
    }
    passed.push(name);
  }
  return passed;
}

/** Where the served directory is in the walk. Neither where the walk comes to none. */
interface Served {
  /** As the walk names it; the project itself is `''`. */
  readonly served?: string;
  /** The place it is at, which the walk knows it by once it comes to it. */
  readonly sought?: string;
}

/**
 * Where the served directory is, told from the directories at the top of the project.
 *
 * It is `public` where there is a directory of that name. Where there is not, the path may open
 * one all the same: on a volume that does not tell cases apart, which macOS and Windows have by
 * default, `public` opens `Public`, and a link called `public` opens what it leads to, beneath the
 * top of the project as well (`assets/public`). The adapter serves the files of either, and the
 * walk names a directory as it is written, so a log in that one would pass for a command's own and
 * an edit of it would go unsaid. The names are not compared without their case instead: on a
 * volume that does tell cases apart, `Public` is another directory, which nothing serves.
 */
async function servedFrom(projectDir: string, top: readonly string[]): Promise<Served> {
  if (top.includes(SERVED_DIRECTORY)) {
    return { served: SERVED_DIRECTORY };
  }
  const led = await leadsThrough(projectDir, [SERVED_DIRECTORY]);
  if (led === undefined) {
    return {};
  }
  if (led.length === 0) {
    // A link to the project itself: the adapter serves every file of it.
    return { served: '' };
  }
  const sought = await placeOf(path.join(projectDir, ...led));
  return sought === undefined ? {} : { sought };
}

/** Whether the entry of the directory is a log a command wrote, and no file the application serves. */
function isLog(entry: Dirent, relative: string, served: string | undefined): boolean {
  const application =
    served !== undefined &&
    (served === '' || relative === served || relative.startsWith(`${served}/`));
  return entry.isFile() && entry.name.endsWith(LOG_SUFFIX) && !application;
}

/**
 * A directory's entries, relative to the project, within the budget left. `served` is the served
 * directory as the walk names it (`servedFrom`), once the walk has come to it.
 */
async function listing(
  projectDir: string,
  relative: string,
  budget: number,
  served: string | undefined,
): Promise<Listing> {
  const read = await entriesOf(path.join(projectDir, relative), budget);
  const sorted = read.toSorted((a, b) => compareCodeUnits(a.name, b.name));
  const counted = sorted.filter(
    (entry) => !skipped(entry, relative === '') && !isLog(entry, relative, served),
  );
  const named = (entry: Dirent): string =>
    relative === '' ? entry.name : `${relative}/${entry.name}`;
  return {
    entries: read.length,
    directories: counted.filter((entry) => entry.isDirectory()).map((entry) => named(entry)),
    files: counted.filter((entry) => entry.isFile()).map((entry) => named(entry)),
  };
}

/** Whether the file was modified after `builtAtMs`; not where it cannot be read. */
async function modifiedAfter(file: string, builtAtMs: number): Promise<boolean> {
  try {
    return (await stat(file)).mtimeMs > builtAtMs;
  } catch {
    return false;
  }
}

/** Which of the files were modified after `builtAtMs`, asked a batch at a time. */
async function newer(
  projectDir: string,
  files: readonly string[],
  builtAtMs: number,
): Promise<string[]> {
  const found: string[] = [];
  for (let start = 0; start < files.length; start += STAT_BATCH) {
    const batch = files.slice(start, start + STAT_BATCH);
    const modified = await Promise.all(
      batch.map((file) => modifiedAfter(path.join(projectDir, file), builtAtMs)),
    );
    found.push(...batch.filter((_, index) => modified[index] === true));
  }
  return found;
}

/**
 * The files under the project modified after `builtAtMs`, the build's own time, looking at `limit`
 * entries at most.
 */
export async function changedSinceBuild(
  projectDir: string,
  builtAtMs: number,
  limit = MAX_ENTRIES,
): Promise<Changed> {
  const changed: string[] = [];
  let entries = 0;
  // Breadth first, each directory's entries by name: the files nearest the project's root are the
  // ones named, and in the same order on every system.
  const queue = [''];
  // The served directory, told once the top of the project is listed, which is first: `sought`
  // stands for it until the walk comes to the directory.
  let served: string | undefined;
  let sought: string | undefined;
  for (let next = queue.shift(); next !== undefined && entries < limit; next = queue.shift()) {
    if (sought !== undefined && sought === (await placeOf(path.join(projectDir, next)))) {
      served = next;
      sought = undefined;
    }
    let listed = await listing(projectDir, next, limit - entries, served);
    if (next === '') {
      ({ served, sought } = await servedFrom(projectDir, listed.directories));
      if (served === '') {
        // The project itself is served, so the logs at its top are the application's: listed again.
        listed = await listing(projectDir, next, limit - entries, served);
      }
    }
    entries += listed.entries;
    queue.push(...listed.directories);
    changed.push(...(await newer(projectDir, listed.files, builtAtMs)));
  }
  return { count: changed.length, named: changed.slice(0, NAMED) };
}

/**
 * What a build older than the project would serve otherwise than the project is: said of the files
 * changed since it was written, as far as their times say. Nothing where none is newer.
 */
export async function staleness(
  projectDir: string,
  bundleDir: string,
): Promise<string | undefined> {
  let builtAt: number;
  try {
    builtAt = (await stat(path.join(bundleDir, path.basename(BUNDLE_PATH)))).mtimeMs;
  } catch {
    return undefined;
  }
  const { count, named } = await changedSinceBuild(projectDir, builtAt);
  if (count === 0) {
    return undefined;
  }
  const more = count - named.length;
  const rest = more > 0 ? ` and ${String(more)} more` : '';
  const listed = named.join(', ') + rest;
  return `the build is older than ${String(count)} ${count === 1 ? 'file' : 'files'} of the project (${listed}), and serves them as they were before; build it again with \`upwind build\``;
}
