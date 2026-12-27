import {
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import path from 'node:path';

import { COMPILED_FILES, shelfDirectory } from './build-cache.ts';
import { type BuildContext, orDefault } from './collect.ts';

/**
 * What another checkout of the repository keeps from build to build, for the first build of a new
 * worktree to start from: the compiled server files (`kept-files.ts`), and TypeScript's record of
 * its last type check.
 *
 * A coding agent is given a worktree of its own (`git worktree add`), which has the source of the
 * branch and nothing that was built of it: its first build compiles the whole application, as the
 * one before it in the checkout beside it had. Next.js can start its half of that build from the
 * cache of another checkout (`experimental.turbopackSeedCacheFromWorktree`), and what Turbopack then
 * writes is what it wrote there, so the adapter's half may start from there as well. The one option
 * says both: what a worktree may take from another is the project's to say, and it has said it.
 *
 * As Next.js does it: once, for a worktree that has nothing yet, from the checkout that wrote to its
 * own last. What was taken is used by the rules for what an earlier build left here: a server file
 * that was compiled from something else is compiled here (`KeptFiles`), and TypeScript checks what
 * is not, by its contents, what it checked there. And as there, nothing of it can fail a build.
 */

const GIT = '.git';
/** What a linked worktree's `.git` says: where its own directory is, in the repository's. */
const GITDIR = 'gitdir: ';

/** The `.git` of the checkout `directory` is in, where it is a file: a repository of its own ends the search. */
function gitFileOf(directory: string): string | undefined {
  const file = path.join(directory, GIT);
  const found = statSync(file, { throwIfNoEntry: false });
  if (found !== undefined) return found.isFile() ? file : undefined;
  const parent = path.dirname(directory);
  return parent === directory ? undefined : gitFileOf(parent);
}

/** The path a file of Git's holds, which it may write from its own directory (`--relative-paths`). */
function pathIn(directory: string, name: string): string {
  return path.resolve(directory, readFileSync(path.join(directory, name), 'utf8').trim());
}

/** The checkout Git's directory for a linked worktree is of; nothing where that says no more. */
function checkoutOf(linked: string): string | undefined {
  try {
    return path.dirname(pathIn(linked, 'gitdir'));
  } catch {
    // Half removed: `git worktree prune` would remove the rest.
    return undefined;
  }
}

/**
 * Every checkout of the repository the linked worktree with this `.git` is of, the main one first.
 * None where it is no such worktree: a submodule has a file for a `.git` too, and no `commondir`.
 */
function checkoutsOf(gitFile: string): string[] {
  const said = readFileSync(gitFile, 'utf8').trim();
  if (!said.startsWith(GITDIR)) return [];
  const own = path.resolve(path.dirname(gitFile), said.slice(GITDIR.length));
  if (!existsSync(path.join(own, 'commondir'))) return [];
  const repository = pathIn(own, 'commondir');
  const worktrees = path.join(repository, 'worktrees');
  const linked = readdirSync(worktrees).map((name) => checkoutOf(path.join(worktrees, name)));
  // A repository that goes by another name is a bare one, in no checkout, or one kept apart from its
  // main checkout (`git init --separate-git-dir`), of which Git itself does not know where that is.
  const main = path.basename(repository) === GIT ? path.dirname(repository) : undefined;
  return [main, ...linked].filter((checkout) => checkout !== undefined);
}

/**
 * When a build last put a file it compiled into `directory`; nothing where there is none in it. The
 * files do not say: one that two checkouts share has the time at which either of them last asked for
 * it. Taking files from elsewhere (`takeLatest`) and letting go of some (`prune`) leave it as it was.
 */
function lastWritten(directory: string): number | undefined {
  try {
    return readdirSync(directory).length === 0 ? undefined : statSync(directory).mtimeMs;
  } catch {
    return undefined;
  }
}

/** Something a build keeps for the next one, as another checkout has it. */
interface Kept {
  readonly at: string;
  /** When a build over there last wrote to it. */
  readonly writtenMs: number;
}

/** What the first build of a worktree takes: where it is kept, and how it is told and taken. */
interface Taking {
  /** Its path in this worktree. */
  readonly own: string;
  /** When a build last wrote to the one at this path; nothing where there is none to take. */
  readonly writtenMs: (at: string) => number | undefined;
  readonly take: (from: string, to: string) => void;
  /** What the lines about it say of this worktree: before where it was taken from, and why not. */
  readonly starts: string;
  readonly without: string;
}

/** Puts a file at `to`, without its bytes where the two are on one disk: no build writes to it again. */
function link(from: string, to: string): void {
  try {
    linkSync(from, to);
  } catch {
    copyFileSync(from, to, constants.COPYFILE_FICLONE);
  }
}

function linkAll(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    try {
      link(path.join(from, name), path.join(to, name));
    } catch {
      // Let go of by a build over there since: compiled here.
    }
  }
}

/** The one at `own` in each other checkout, for the build that is in `distDir` here. */
function elsewhere(distDir: string, own: string): string[] {
  const gitFile = gitFileOf(distDir);
  if (gitFile === undefined) return [];
  const here = realpathSync(path.dirname(gitFile));
  const within = path.relative(path.dirname(gitFile), own);
  return checkoutsOf(gitFile)
    .filter((checkout) => existsSync(checkout) && realpathSync(checkout) !== here)
    .map((checkout) => path.join(checkout, within));
}

function latestOf(distDir: string, { own, writtenMs }: Taking): Kept | undefined {
  const [latest] = elsewhere(distDir, own)
    .flatMap((at) => {
      const written = writtenMs(at);
      return written === undefined ? [] : [{ at, writtenMs: written }];
    })
    .toSorted((a, b) => b.writtenMs - a.writtenMs);
  return latest;
}

function takeLatest(distDir: string, taking: Taking): void {
  const { own, take, starts, without } = taking;
  if (existsSync(own)) return;
  try {
    const latest = latestOf(distDir, taking);
    if (latest === undefined) return;
    // Beside its place and moved there whole: a build stopped here leaves a worktree that has nothing.
    const unfinished = `${own}.taking`;
    rmSync(unfinished, { recursive: true, force: true });
    mkdirSync(path.dirname(own), { recursive: true });
    take(latest.at, unfinished);
    // As old as it was there: another worktree asks who wrote to theirs last, and this one has not.
    const written = new Date(latest.writtenMs);
    utimesSync(unfinished, written, written);
    renameSync(unfinished, own);
    console.log(`@stayingupwind/adapter: this worktree ${starts} ${latest.at}`);
  } catch (error) {
    console.warn(`@stayingupwind/adapter: this worktree ${without}: ${String(error)}`);
  }
}

/** Whether the project has a new worktree start from what another checkout keeps. */
function startsFromAnother(config: Pick<BuildContext['config'], 'experimental'>): boolean {
  const experimental = orDefault<BuildContext['config']['experimental'] | undefined>(
    config.experimental,
    undefined,
  );
  return experimental?.turbopackSeedCacheFromWorktree === true;
}

/**
 * Has the first build of a new worktree start from the server files another checkout of the
 * repository compiled, where the project has Next.js do so with its own.
 */
export function takeFilesOfAnotherCheckout({
  distDir,
  config,
}: Pick<BuildContext, 'distDir' | 'config'>): void {
  if (!startsFromAnother(config)) return;
  takeLatest(distDir, {
    own: shelfDirectory(distDir, COMPILED_FILES),
    writtenMs: lastWritten,
    take: linkAll,
    starts: 'starts from the server files compiled in',
    without: 'compiles every server file itself, as those of another checkout could not be taken',
  });
}

/** Where Next.js has TypeScript keep its record of a type check, in the build's directory. */
const TYPE_CHECK = path.join('cache', '.tsbuildinfo');

/**
 * Has the type check of a new worktree start from that of another checkout as well. Next.js keeps
 * TypeScript's record of it beside Turbopack's cache and takes the cache alone, so the first build of
 * a worktree checked every type again, of every package too: 11 seconds of 29, in a chat
 * application, that are 4 with the record.
 */
export function takeTypeCheckOfAnotherCheckout(
  config: Pick<BuildContext['config'], 'experimental' | 'typescript'>,
  distDir: string,
): void {
  if (!startsFromAnother(config) || config.typescript.ignoreBuildErrors === true) return;
  takeLatest(distDir, {
    own: path.join(distDir, TYPE_CHECK),
    writtenMs: (at) => statSync(at, { throwIfNoEntry: false })?.mtimeMs,
    // Not linked: TypeScript writes its next record over this one, which would be over theirs. As it
    // does so over there this moment, this is the beginning of one, and it takes none that is cut off.
    take: (from, to) => {
      copyFileSync(from, to, constants.COPYFILE_FICLONE);
    },
    starts: 'starts from the type check kept in',
    without: 'checks the types of every file, as the check of another checkout could not be taken',
  });
}
