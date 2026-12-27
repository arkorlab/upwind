import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { isWorkspaceRoot } from '../migrate/apps.ts';
import { manifestOf } from '../migrate/project.ts';

/**
 * The directory `upwind try` works in: one of its own under the system's temporary directory, with
 * the copy, the logs, and a note of whose it is. It is removed when the run ends, however it ends —
 * and one a run that was killed left behind, by the next run, going by that note alone. No directory
 * without the note is ever removed, nor one whose run is still alive or was asked to keep it.
 */

const PREFIX = 'upwind-try-';
const NOTE = 'upwind-try.json';

export interface Scratch {
  readonly root: string;
  /** Where the copy goes. */
  readonly copy: string;
  readonly logs: string;
  /** Where the variables of `--env-file` are for as long as the run lasts, beside the copy and not in it. */
  readonly variables: string;
}

function noteOf(kept: boolean): string {
  return `${JSON.stringify({ pid: process.pid, kept })}\n`;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // One that is another user's is alive as well.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

/** Whether the directory is one a run left behind that can no longer end by itself. */
async function abandoned(root: string): Promise<boolean> {
  try {
    const note = JSON.parse(await readFile(path.join(root, NOTE), 'utf8')) as {
      readonly pid?: unknown;
      readonly kept?: unknown;
    };
    return note.kept === false && typeof note.pid === 'number' && !alive(note.pid);
  } catch {
    return false;
  }
}

export async function removeScratch(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** Remove what runs that were killed left. */
async function sweep(parent: string): Promise<void> {
  const names = (await readdir(parent)).filter((name) => name.startsWith(PREFIX));
  for (const name of names) {
    const root = path.join(parent, name);
    if (await abandoned(root)) {
      try {
        await removeScratch(root);
      } catch {
        // Another user's, or in use: this run has no need of it gone.
      }
    }
  }
}

/**
 * Refuse a temporary directory that is inside a workspace: a package manager looks for one up from
 * where it is run, and would install that one, not the copy.
 */
async function refuseWorkspace(parent: string): Promise<void> {
  for (let at = parent; ;) {
    const manifest = await manifestOf(at);
    if (await isWorkspaceRoot(at, manifest?.value)) {
      throw new Error(
        `the temporary directory ${parent} is inside the workspace at ${at}, which an install in the copy would change: name another directory with TMPDIR`,
      );
    }
    const up = path.dirname(at);
    if (up === at) {
      return;
    }
    at = up;
  }
}

/** A directory for this run. */
export async function makeScratch(): Promise<Scratch> {
  // The real path: a build names files by it, and a link in the way makes two of each.
  const parent = await realpath(tmpdir());
  await refuseWorkspace(parent);
  await sweep(parent);
  const root = await mkdtemp(path.join(parent, PREFIX));
  await writeFile(path.join(root, NOTE), noteOf(false));
  const scratch = {
    root,
    copy: path.join(root, 'copy'),
    logs: path.join(root, 'logs'),
    variables: path.join(root, 'variables.env'),
  };
  await mkdir(scratch.copy);
  await mkdir(scratch.logs);
  return scratch;
}

/** Note that the directory is the person's to remove. */
export async function keepScratch(root: string): Promise<void> {
  await writeFile(path.join(root, NOTE), noteOf(true));
}
