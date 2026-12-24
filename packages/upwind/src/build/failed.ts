import { rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { BUNDLE_PATH } from '../deploy/preflight.ts';

/**
 * A build that failed over an earlier one's bundle. `next build` stops before the adapter writes
 * anything, so `.arkor/` still holds the build before it, and a check of that says nothing of the
 * project as it is now. A failed run leaves a note beside the bundle; the next build that gets as
 * far as writing one empties the directory, and the note goes with it.
 */

const NOTE = 'build-failed';

export const FAILED_SINCE =
  'the last `upwind build` failed, and .arkor holds the build before it; build it again with `upwind build` once that is fixed';

async function modifiedAt(file: string): Promise<number | undefined> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return undefined;
  }
}

/** Note beside the bundle that a build failed, where the bundle is an earlier build's. */
export async function noteFailedBuild(projectDir: string): Promise<void> {
  const bundle = path.join(projectDir, BUNDLE_PATH);
  if ((await modifiedAt(bundle)) === undefined) {
    return;
  }
  try {
    await writeFile(path.join(path.dirname(bundle), NOTE), `${FAILED_SINCE}\n`);
  } catch {
    // A directory that cannot be written keeps no note: the build's own failure was said.
  }
}

/** Take back the note of an earlier failure: a build has succeeded since. */
async function forgetFailedBuild(projectDir: string): Promise<void> {
  const bundleDir = path.join(projectDir, path.dirname(BUNDLE_PATH));
  await rm(path.join(bundleDir, NOTE), { force: true });
}

/** Keep the note, or take it back, by how a build ended — one that was to write a bundle. */
export async function noteBuildEnd(
  projectDir: string,
  exitCode: number,
  build: { readonly adapter: string | undefined; readonly native: boolean },
): Promise<void> {
  if (build.adapter === undefined || build.native) {
    return;
  }
  await (exitCode === 0 ? forgetFailedBuild(projectDir) : noteFailedBuild(projectDir));
}

/** Whether a build failed after the one in `bundleDir` was written. */
export async function failedSince(bundleDir: string): Promise<boolean> {
  const bundle = path.join(bundleDir, path.basename(BUNDLE_PATH));
  const [failed, built] = [await modifiedAt(path.join(bundleDir, NOTE)), await modifiedAt(bundle)];
  return failed !== undefined && built !== undefined && failed >= built;
}
