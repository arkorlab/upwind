import { lstat, rename, rm, symlink, writeFile } from 'node:fs/promises';

/** POSIX refuses to rename a directory over an existing regular file. Keep that reservation
 * in place through the rename so an App Router directory arriving after lstat stays put. */
export async function detachEntry(file: string, detached: string): Promise<boolean> {
  await writeFile(detached, '', { flag: 'wx' });
  try {
    await rename(file, detached);
    return true;
  } catch (error) {
    await rm(detached, { force: true });
    if ((await lstat(file)).isDirectory()) return false;
    throw error;
  }
}

/** Windows can rename a directory over a regular file. Expose the original directory at its
 * route using a create-only junction and retain its contents and identity for recovery. */
export async function preserveDisplacedDirectory(file: string, detached: string): Promise<never> {
  try {
    await symlink(detached, file, 'junction');
  } catch (error) {
    throw new Error(
      `Rust wrapper cleanup preserved an authored directory at ${detached}. Check ${file} before restoring it.`,
      { cause: error },
    );
  }
  throw new Error(
    `Rust wrapper cleanup preserved an authored directory at ${detached} and linked ${file} to it. ` +
      'Stop active builds, remove the recovery junction, then move the preserved directory back to the route.',
  );
}
