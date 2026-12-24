import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, readlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * What a project's files are, so that a run can be asked afterwards whether it touched any: every
 * file by the hash of its content, the ones git ignores among them, since a trial that writes
 * `.arkor/` or edits `.env.local` leaves nothing in `git status`.
 */

export type Snapshot = Readonly<Record<string, string>>;

export interface Difference {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

/** Not read into: git's own, which reading a status rewrites, and what a manager installs. */
const SKIPPED = new Set(['.git', 'node_modules']);

async function hashOf(file: string): Promise<string> {
  const stats = await lstat(file);
  const content = stats.isSymbolicLink() ? await readlink(file) : await readFile(file);
  return createHash('sha256').update(content).digest('hex');
}

export async function snapshotOf(root: string): Promise<Snapshot> {
  const files: Record<string, string> = {};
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
        files[relative] = await hashOf(path.join(root, relative));
      }
    }
  }
  return files;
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
 * Writes what a project's files are to a file outside it. One inside it would be a file the next
 * comparison finds added, whether or not anything else had touched the project.
 */
export async function writeSnapshot(root: string, file: string): Promise<void> {
  const [first] = path.relative(root, file).split(path.sep);
  if (first !== '..' && !path.isAbsolute(first ?? '')) {
    throw new Error('the file to write is inside the project: name one outside it');
  }
  await writeFile(file, `${JSON.stringify(await snapshotOf(root), undefined, 2)}\n`);
}
