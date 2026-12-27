import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { environment } from './environment.ts';

/**
 * What a project's files are, so that a run can be asked afterwards whether it touched any: every
 * file by the hash of its content and its permissions, the ones git ignores among them, since a
 * trial that writes `.arkor/` or edits `.env.local` leaves nothing in `git status`. What git holds
 * is kept beside them, since a trial that commits the user's own changes leaves every file as it was.
 */

export type Snapshot = Readonly<Record<string, string>>;

export interface Difference {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

/** Git's own, whose files a mere `git status` rewrites: what it holds is asked of git instead. */
const GIT = '.git';

/** Not read into: git's own, and what a manager installs. */
const SKIPPED = new Set([GIT, 'node_modules']);

/** How a file's mode is read, its kind among it: `100644`, or `120777` for a link. */
const OCTAL = 8;

function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function hashOf(file: string): Promise<string> {
  const stats = await lstat(file);
  const content = stats.isSymbolicLink() ? await readlink(file) : await readFile(file);
  return `${sha256(content)} ${stats.mode.toString(OCTAL)}`;
}

/** What the project's git holds: what is checked out, the index with what is marked in it, and each ref. */
async function gitStateOf(root: string): Promise<ReadonlyMap<string, string>> {
  function git(...args: readonly string[]): string {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- the Git of whoever runs this, as `setup` uses.
    return execFileSync('git', args, {
      cwd: root,
      env: environment(),
      encoding: 'utf8',
      maxBuffer: Infinity,
    });
  }
  const head = path.resolve(root, git('rev-parse', '--git-path', 'HEAD').trimEnd());
  return new Map([
    ['(git HEAD)', sha256(await readFile(head))],
    ['(git index)', sha256(git('ls-files', '--stage', '-v'))],
    ['(git refs)', sha256(git('for-each-ref'))],
  ]);
}

export async function snapshotOf(root: string): Promise<Snapshot> {
  // A map, since a file named `__proto__` would set an object's prototype and be left out.
  const top = await readdir(root);
  const files = new Map<string, string>(top.includes(GIT) ? await gitStateOf(root) : []);
  const pending = [''];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const entries = await readdir(path.join(root, at), { withFileTypes: true });
    for (const entry of entries) {
      if (SKIPPED.has(entry.name)) {
        continue;
      }
      const relative = path.posix.join(at, entry.name);
      if (entry.isDirectory()) {
        pending.push(relative);
      } else {
        files.set(relative, await hashOf(path.join(root, relative)));
      }
    }
  }
  return Object.fromEntries(files);
}

/** By code unit, so that a list reads the same on every machine. */
function byName(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

export function differenceOf(before: Snapshot, after: Snapshot): Difference {
  const then = new Map(Object.entries(before));
  const now = new Map(Object.entries(after));
  const kept = [...now.keys()].filter((file) => then.has(file));
  return {
    added: [...now.keys()].filter((file) => !then.has(file)).toSorted(byName),
    changed: kept.filter((file) => then.get(file) !== now.get(file)).toSorted(byName),
    removed: [...then.keys()].filter((file) => !now.has(file)).toSorted(byName),
  };
}

/**
 * Writes what a project's files are to a new file outside it. One inside it would be a file the next
 * comparison finds added, whether or not anything else had touched the project. Both are compared by
 * where they really are, since `/tmp` is itself a link on macOS.
 */
export async function writeSnapshot(root: string, file: string): Promise<void> {
  const from = path.relative(await realpath(root), await realpath(path.dirname(file)));
  const outside = from.split(path.sep)[0] === '..' || path.isAbsolute(from);
  if (!outside) {
    throw new Error('the file to write is inside the project: name one outside it');
  }
  const text = `${JSON.stringify(await snapshotOf(root), undefined, 2)}\n`;
  // `wx` writes over nothing: not an earlier run's snapshot, nor through a link into the project.
  await writeFile(file, text, { flag: 'wx' });
}
