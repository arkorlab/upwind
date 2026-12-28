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
 * The compiled server files (`kept-files.ts`) of another checkout of the repository, for the first
 * build of a new worktree to start from.
 *
 * A coding agent is given a worktree of its own (`git worktree add`), which has the source of the
 * branch and nothing that was built of it: its first build compiles the whole application, as the
 * one before it in the checkout beside it had. Next.js can start its half of that build from the
 * cache of another checkout (`experimental.turbopackSeedCacheFromWorktree`), and what Turbopack then
 * writes is what it wrote there, so the adapter's half may start from there as well. The one option
 * says both: what a worktree may take from another is the project's to say, and it has said it.
 *
 * As Next.js does it: once, for a worktree that has nothing yet, from the checkout that compiled
 * something last, each file linked rather than copied. A file found so is used by the rules
 * for any other (`KeptFiles`): one that was compiled from something else is compiled here. And as
 * there, nothing of it can fail a build.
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
 * it. Taking files from elsewhere (`takeAll`) and letting go of some (`prune`) leave it as it was.
 */
function lastWritten(directory: string): number | undefined {
  try {
    return readdirSync(directory).length === 0 ? undefined : statSync(directory).mtimeMs;
  } catch {
    return undefined;
  }
}

/** What a checkout has compiled, and when it last compiled some of it. */
interface Compiled {
  readonly directory: string;
  readonly writtenMs: number;
}

/** Puts a file at `to`, without its bytes where the two are on one disk: no build writes to it again. */
function take(from: string, to: string): void {
  try {
    linkSync(from, to);
  } catch {
    copyFileSync(from, to, constants.COPYFILE_FICLONE);
  }
}

function takeAll({ directory: from, writtenMs }: Compiled, to: string): void {
  // Beside its place and moved there whole: a build stopped here leaves a worktree that has nothing.
  const taking = `${to}.taking`;
  rmSync(taking, { recursive: true, force: true });
  mkdirSync(taking, { recursive: true });
  for (const name of readdirSync(from)) {
    try {
      take(path.join(from, name), path.join(taking, name));
    } catch {
      // Let go of by a build over there since: compiled here.
    }
  }
  const written = new Date(writtenMs);
  utimesSync(taking, written, written);
  renameSync(taking, to);
}

/** The checkouts' directories of compiled files, for the build that is in `distDir` here. */
function elsewhere(distDir: string, own: string): string[] {
  const gitFile = gitFileOf(distDir);
  if (gitFile === undefined) return [];
  const here = realpathSync(path.dirname(gitFile));
  const within = path.relative(path.dirname(gitFile), own);
  return checkoutsOf(gitFile)
    .filter((checkout) => existsSync(checkout) && realpathSync(checkout) !== here)
    .map((checkout) => path.join(checkout, within));
}

/**
 * Has the first build of a new worktree start from the server files another checkout of the
 * repository compiled, where the project has Next.js do so with its own.
 */
export function takeFilesOfAnotherCheckout({
  distDir,
  config,
}: Pick<BuildContext, 'distDir' | 'config'>): void {
  const experimental = orDefault<BuildContext['config']['experimental'] | undefined>(
    config.experimental,
    undefined,
  );
  if (experimental?.turbopackSeedCacheFromWorktree !== true) return;
  const own = shelfDirectory(distDir, COMPILED_FILES);
  if (existsSync(own)) return;
  try {
    const [latest] = elsewhere(distDir, own)
      .flatMap((directory) => {
        const writtenMs = lastWritten(directory);
        return writtenMs === undefined ? [] : [{ directory, writtenMs }];
      })
      .toSorted((a, b) => b.writtenMs - a.writtenMs);
    if (latest === undefined) return;
    takeAll(latest, own);
    console.log(
      `@stayingupwind/adapter: this worktree starts from the server files compiled in ${latest.directory}`,
    );
  } catch (error) {
    console.warn(
      `@stayingupwind/adapter: this worktree compiles every server file itself, as those of another checkout could not be taken: ${String(error)}`,
    );
  }
}
