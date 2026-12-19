import { constants } from 'node:fs';
import { type FileHandle, lstat, open } from 'node:fs/promises';

/**
 * A file of the project as `upwind migrate` reads it: only a regular file of the checkout itself,
 * never through a link. A link in a checkout can point anywhere on the machine — at a key, or at
 * `/proc/self/environ` and every variable of the process reading it — and what migrate reads of a
 * file it may say back, in its diagnosis or its JSON report. So a link is not followed at all.
 */

/** Why a file of the project was not read: it is a link, or something other than a file. */
export class NotProjectFileError extends Error {
  override readonly name = 'NotProjectFileError';
}

const LINK = 'it is a link, which migrate does not follow';
const NOT_A_FILE = 'it is not a regular file';

/**
 * How a file of the project is opened: never through a link put in its place since it was looked at,
 * and never left waiting on a FIFO. Windows has neither flag, and is held to the `lstat` alone.
 */
const OPEN_FLAGS =
  process.platform === 'win32'
    ? constants.O_RDONLY
    : // eslint-disable-next-line no-bitwise -- native open flags refuse a replacement link or FIFO.
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

async function openOwn(file: string): Promise<FileHandle> {
  try {
    return await open(file, OPEN_FLAGS);
  } catch (error) {
    throw error instanceof Error && 'code' in error && error.code === 'ELOOP'
      ? new NotProjectFileError(LINK)
      : error;
  }
}

/**
 * A file's text, where it is a regular file reached without following a link. A file that is not
 * there throws as `readFile` does (`ENOENT`); a link, or anything else that is not a regular file,
 * throws `NotProjectFileError`, whose message names neither the file nor where a link points.
 */
export async function readProjectFile(file: string): Promise<string> {
  const found = await lstat(file);
  if (found.isSymbolicLink()) {
    throw new NotProjectFileError(LINK);
  }
  if (!found.isFile()) {
    throw new NotProjectFileError(NOT_A_FILE);
  }
  await using handle = await openOwn(file);
  // Looked at again once open: what is open is what is read.
  if (!(await handle.stat()).isFile()) {
    throw new NotProjectFileError(NOT_A_FILE);
  }
  return await handle.readFile('utf8');
}
