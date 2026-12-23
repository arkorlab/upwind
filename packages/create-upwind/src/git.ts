import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat } from 'node:fs/promises';
import path from 'node:path';

/**
 * The application's repository: started on `main` once its files are written, before the install,
 * and given its first commit after it, so that the lockfile is in that commit.
 *
 * Never fatal, and never undone. A machine with no git, a git with no identity configured, a
 * directory already inside somebody's repository: none of those is a reason to have failed to
 * scaffold an application, and each is said, with what to run to finish. A repository this started
 * stays, whatever happens after — the install, `git add`, `git commit` — because a `.git` that is
 * there is one a developer can commit to by hand, and one that was deleted is history that cannot
 * be got back if it was not this program's after all.
 *
 * Only the new directory is touched: never a repository it is inside, never git's configuration,
 * global or the repository's own, never a remote, never a push.
 */

export const FIRST_COMMIT = 'Initial commit from create-upwind';
const BRANCH = 'main';

/** What became of the repository. */
export type InitResult =
  | { readonly kind: 'initialized' }
  | {
      readonly kind: 'skipped';
      readonly reason: 'disabled' | 'existing-git' | 'inside-repository';
    }
  | { readonly kind: 'failed'; readonly reason: 'git-missing' | 'init-failed' };

/** What became of its first commit. */
export type CommitResult =
  | { readonly kind: 'committed' }
  | { readonly kind: 'skipped'; readonly reason: 'no-repository' | 'install-failed' }
  | { readonly kind: 'failed'; readonly reason: 'no-identity' | 'add-failed' | 'commit-failed' };

/**
 * What git is run with: this environment, less what would point it at another repository. A
 * create run from inside a git hook, or a shell that set `GIT_DIR`, would otherwise have `git init`
 * and `git add` act on that repository — its index, its objects — and not on the new directory.
 */
const REDIRECTING: readonly string[] = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_NAMESPACE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_WORK_TREE',
];

function gitEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = { ...env };
  for (const name of REDIRECTING) {
    Reflect.deleteProperty(own, name);
  }
  return own;
}

interface GitRun {
  /** Its exit code; `undefined` when git itself could not be run. */
  readonly code: number | undefined;
  /** What it said on stderr: read to tell why it failed, and never printed. */
  readonly stderr: string;
}

/** Run git quietly in `cwd`: nothing it says reaches the terminal, and nothing waits on input. */
async function git(args: readonly string[], cwd: string): Promise<GitRun> {
  const child = spawn('git', args, {
    cwd,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...gitEnvironment(process.env), GIT_TERMINAL_PROMPT: '0' },
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  try {
    await once(child, 'close');
    return { code: child.exitCode ?? 1, stderr };
  } catch {
    return { code: undefined, stderr };
  }
}

/** Is this directory already part of a repository? Then its history is not this program's to start. */
async function insideRepository(cwd: string): Promise<boolean> {
  return (await git(['rev-parse', '--is-inside-work-tree'], cwd)).code === 0;
}

/**
 * Does the target already hold a checkout of its own? Then nothing here is this program's.
 *
 * `lstat`, not `stat`: a `.git` that is a symlink — dangling, or pointing at a repository somewhere
 * else — is still an entry this program did not put there. Following it would answer "nothing here"
 * for a broken one, and `git init` would then write through it, into a directory nobody named.
 */
async function hasGitEntry(target: string): Promise<boolean> {
  try {
    await lstat(path.join(target, '.git'));
    return true;
  } catch {
    return false;
  }
}

/** A git older than 2.28 has no `init -b`: it is told the branch the other way. */
const UNKNOWN_SWITCH = /unknown switch|unknown option/iu;

/**
 * A new repository on `main`, in a directory that has none and is inside none. Asked before
 * anything: a `.git` that was already there is somebody's history, whatever git says about it, and
 * `rev-parse` can refuse a repository it will not touch — a checkout owned by another user is the
 * usual one — which an `init` would then re-initialize.
 */
export async function initRepository(target: string): Promise<InitResult> {
  if (await hasGitEntry(target)) {
    return { kind: 'skipped', reason: 'existing-git' };
  }
  if (await insideRepository(target)) {
    return { kind: 'skipped', reason: 'inside-repository' };
  }
  const init = await git(['init', '-b', BRANCH], target);
  if (init.code === undefined) {
    return { kind: 'failed', reason: 'git-missing' };
  }
  if (init.code === 0) {
    return { kind: 'initialized' };
  }
  if (UNKNOWN_SWITCH.test(init.stderr) && !(await hasGitEntry(target))) {
    const plain = await git(['init'], target);
    const named =
      plain.code === 0 && (await git(['symbolic-ref', 'HEAD', `refs/heads/${BRANCH}`], target));
    if (named !== false && named.code === 0) {
      return { kind: 'initialized' };
    }
  }
  return { kind: 'failed', reason: 'init-failed' };
}

/** What git says when it has no name or email to commit as, in every version that says it. */
const NO_IDENTITY =
  /tell me who you are|unable to auto-detect email|empty ident name|no email was given|user\.useConfigOnly/iu;

/** The repository's first commit: everything written and installed, the lockfile among it. */
export async function commitAll(target: string): Promise<CommitResult> {
  if ((await git(['add', '-A'], target)).code !== 0) {
    return { kind: 'failed', reason: 'add-failed' };
  }
  const commit = await git(['commit', '--quiet', '-m', FIRST_COMMIT], target);
  if (commit.code === 0) {
    return { kind: 'committed' };
  }
  return {
    kind: 'failed',
    reason: NO_IDENTITY.test(commit.stderr) ? 'no-identity' : 'commit-failed',
  };
}

/** The commands that make the first commit by hand, from inside the application's directory. */
const COMMIT_BY_HAND = `git add -A && git commit -m "${FIRST_COMMIT}"`;

/** Why a repository has no first commit yet, and what to run to make it. */
function uncommitted(commit: Exclude<CommitResult, { kind: 'committed' }>): string[] {
  const head = `Git: a new repository on ${BRANCH}, with no commit yet:`;
  if (commit.kind === 'skipped') {
    // The run's own steps say how to finish: the install first, then this commit.
    return [`${head} the install did not finish.`];
  }
  if (commit.reason === 'no-identity') {
    return [
      `${head} git has no name and email to commit as.`,
      'Set them (this changes your git configuration, which create-upwind does not), for example:',
      '  git config --global user.name "Your Name"',
      '  git config --global user.email "you@example.com"',
      'then, in the app, run:',
      `  ${COMMIT_BY_HAND}`,
    ];
  }
  const step = commit.reason === 'add-failed' ? '`git add`' : '`git commit`';
  return [`${head} ${step} failed.`, 'To make it, in the app, run:', `  ${COMMIT_BY_HAND}`];
}

/**
 * What a run says of its repository, in lines: what became of it and of its first commit, the
 * reason where either was not made, and what to run to finish.
 */
export function describeGit(init: InitResult, commit: CommitResult): string[] {
  if (init.kind === 'initialized') {
    return commit.kind === 'committed'
      ? [`Git: a new repository on ${BRANCH}, with a first commit.`]
      : uncommitted(commit);
  }
  if (init.kind === 'skipped') {
    const why = {
      disabled: 'no repository was made (--no-git).',
      'existing-git': 'the directory already has a .git, which was left as it is.',
      'inside-repository': 'the directory is inside a repository, which was left as it is.',
    }[init.reason];
    return [`Git: ${why}`];
  }
  const why = init.reason === 'git-missing' ? 'git could not be run' : '`git init` failed';
  return [
    `Git: no repository was made: ${why}.`,
    'To make one, in the app, run:',
    `  git init -b ${BRANCH} && ${COMMIT_BY_HAND}`,
  ];
}
