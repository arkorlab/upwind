import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, opendir, stat } from 'node:fs/promises';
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
/**
 * What Next.js writes at the top of its output, a build and the dev server alike. The directory that
 * holds them all is skipped wherever it is, since a project's `distDir` may name any: Next.js goes on
 * writing there (`trace`) once the bundle is written, which would make every build older than the
 * project.
 */
const NEXT_OUTPUT_FILES = ['prerender-manifest.json', 'routes-manifest.json'];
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
/** How many entries are looked at, at most: a larger project is walked only that far. */
const MAX_ENTRIES = 50_000;
/** How many files are asked for their times at once. */
const STAT_BATCH = 64;
/** How many of the changed files are named. */
const NAMED = 3;

export interface Changed {
  /** How many files are newer than the build, as far as the walk went. */
  readonly count: number;
  /**
   * The first of them, relative to the project, in the order the walk found them; logs counted
   * because of a link (`changedSinceBuild`) come after the rest.
   */
  readonly named: readonly string[];
}

/** What one directory holds that counts, by name: its directories to walk, and its files. */
interface Listing {
  readonly entries: number;
  readonly directories: readonly string[];
  readonly files: readonly string[];
  /** The logs passed over as a command's own. */
  readonly logs: readonly string[];
  /** Whether a link is among the entries, where the directory is one the application serves. */
  readonly linked: boolean;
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

/** Whether the directory these are the entries of is the one Next.js writes its output to. */
function isNextOutput(entries: readonly Dirent[]): boolean {
  const names = new Set(entries.map((entry) => entry.name));
  return NEXT_OUTPUT_FILES.every((name) => names.has(name));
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

/** What is at a path, a link there not followed; nothing where nothing is there. */
async function entryAt(file: string): Promise<BigIntStats | undefined> {
  try {
    // As integers of any size: a file's number on NTFS does not fit a double.
    return await lstat(file, { bigint: true });
  } catch {
    return undefined;
  }
}

/** Whether two entries are the same place, as their volume tells one from another. */
function samePlace(one: BigIntStats, other: BigIntStats | undefined): boolean {
  return one.dev === other?.dev && one.ino === other.ino;
}

/** What the application serves of the project, as far as it is told without following a link. */
interface Served {
  /** The served directory as the walk names it; none where the project has none. */
  readonly directory?: string;
  /** Whether a link stands where the served directory would be. */
  readonly linked: boolean;
}

/**
 * The served directory, told from the directories at the top of the project.
 *
 * It is `public` where there is a directory of that name. Where there is not, the path may open
 * one all the same. On a volume that does not tell cases apart, which macOS and Windows have by
 * default, `public` opens `Public`: the adapter serves its files, and the walk names a directory
 * as it is written, so a log in that one would pass for a command's own and an edit of it would go
 * unsaid. It is known by the place it is at, and not by its name without the case: on a volume
 * that does tell cases apart, `Public` is another directory, which nothing serves.
 *
 * A link called `public` opens what it leads to, and that is not looked for: every log counts
 * then (`linked`). Telling where a link leads without opening it means following what it says as
 * the system does, through further links, `..` and other paths to the project, and a reading of
 * the names took another directory for the served one. Nor does the walk open a link: on Windows
 * one may name a share on another machine, which opening it signs in to.
 */
async function servedAmong(projectDir: string, directories: readonly string[]): Promise<Served> {
  if (directories.includes(SERVED_DIRECTORY)) {
    return { directory: SERVED_DIRECTORY, linked: false };
  }
  const opened = await entryAt(path.join(projectDir, SERVED_DIRECTORY));
  if (opened?.isDirectory() !== true) {
    return { linked: opened?.isSymbolicLink() ?? false };
  }
  for (const name of directories) {
    if (samePlace(opened, await entryAt(path.join(projectDir, name)))) {
      return { directory: name, linked: false };
    }
  }
  return { linked: false };
}

/** Whether a directory is the served one, or beneath it. */
function isServed(relative: string, served: string | undefined): boolean {
  return served !== undefined && (relative === served || relative.startsWith(`${served}/`));
}

/** Whether the entry of the directory is a log a command wrote, and no file the application serves. */
function isLog(entry: Dirent, relative: string, served: string | undefined): boolean {
  return entry.isFile() && entry.name.endsWith(LOG_SUFFIX) && !isServed(relative, served);
}

/**
 * A directory's entries, relative to the project, within the budget left. `served` is the served
 * directory as the walk names it (`servedAmong`).
 */
async function listing(
  projectDir: string,
  relative: string,
  budget: number,
  served: string | undefined,
): Promise<Listing> {
  const read = await entriesOf(path.join(projectDir, relative), budget);
  if (relative !== '' && isNextOutput(read)) {
    return { entries: read.length, directories: [], files: [], logs: [], linked: false };
  }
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
    logs: sorted.filter((entry) => isLog(entry, relative, served)).map((entry) => named(entry)),
    linked: isServed(relative, served) && read.some((entry) => entry.isSymbolicLink()),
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
  // Told once the top of the project is listed, which is first: nothing listed by then is in it.
  let served: string | undefined;
  // The logs passed over, and whether a link was met that may lead the application to one of them:
  // `public` itself, or one in the served directory, which the adapter follows and the walk does
  // not. Where it leads is not looked for, so every log counts then, as each did before logs were
  // passed over.
  const logs: string[] = [];
  let linked = false;
  for (let next = queue.shift(); next !== undefined && entries < limit; next = queue.shift()) {
    const listed = await listing(projectDir, next, limit - entries, served);
    if (next === '') {
      ({ directory: served, linked } = await servedAmong(projectDir, listed.directories));
    }
    linked ||= listed.linked;
    logs.push(...listed.logs);
    entries += listed.entries;
    queue.push(...listed.directories);
    changed.push(...(await newer(projectDir, listed.files, builtAtMs)));
  }
  if (linked) {
    changed.push(...(await newer(projectDir, logs, builtAtMs)));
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
