import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  type FileHandle,
  link,
  lstat,
  mkdtemp,
  open,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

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

/**
 * A script can name a subdirectory, potentially through several components. Opening the final
 * config without following links is not enough if a parent of it is a link. Check again at write
 * time in case the checkout changed while the user was deciding.
 */
export async function directoryIssue(root: string, relative: string): Promise<string | undefined> {
  const parts = relative.split('/');
  if (path.isAbsolute(relative) || parts.includes('..')) {
    return 'outside the project or workspace';
  }
  let current = root;
  for (const part of parts) {
    if (part === '.' || part === '') continue;
    current = path.join(current, part);
    try {
      const found = await lstat(current);
      if (found.isSymbolicLink()) return LINK;
      if (!found.isDirectory()) return 'it is not a directory';
    } catch {
      return 'it is missing or cannot be read';
    }
  }
  return undefined;
}

/** A file's text; nothing where it is not there, is a link, or cannot be read. */
export async function readText(file: string): Promise<string | undefined> {
  try {
    return await readProjectFile(file);
  } catch {
    return undefined;
  }
}

/** Whether anything is at the path, a link followed. */
export async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Whether a value read from a file is a mapping, and not a list. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The mapping a JSON text holds; nothing where it does not parse, or holds something else. */
export function recordIn(text: string | undefined): Readonly<Record<string, unknown>> | undefined {
  try {
    const value: unknown = text === undefined ? undefined : JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The entries of a record that are strings: a manifest's scripts, or a list of dependencies. */
export function stringsOf(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The installed package's version, from the nearest `node_modules` up from the project. */
export async function installedVersion(
  projectDir: string,
  name: string,
): Promise<string | undefined> {
  for (let at = projectDir; ;) {
    const text = await readText(path.join(at, 'node_modules', name, 'package.json'));
    if (text !== undefined) {
      const version = recordIn(text)?.['version'];
      return typeof version === 'string' ? version : undefined;
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

/**
 * Replace a file whole: a new file written beside it, then renamed over it. The new file's name is
 * random and it is made exclusively — never opened where something of that name is there already,
 * a link someone else put there among them — so what is written goes nowhere but the new file.
 */
export async function replaceWhole(file: string, text: string): Promise<void> {
  const temporary = `${file}.upwind-migrate-${randomUUID()}`;
  try {
    await writeFile(temporary, text, { flag: 'wx' });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/**
 * Undo a write only if the file we take out of the way is still ours. Checking at the original
 * path and then renaming over it (or unlinking it) would discard a save between those operations.
 * A hard link publishes a complete file only into an empty slot, even if an editor saves again.
 */
export async function restoreWhole(
  file: string,
  edit: { readonly before: string | undefined; readonly after: string },
): Promise<'restored' | 'changed' | { readonly recovery: string }> {
  const dir = await mkdtemp(path.join(path.dirname(file), '.upwind-migrate-'));
  const held = path.join(dir, 'saved');
  const original = path.join(dir, 'original');
  let retained = false;
  try {
    // On a filesystem without hard links, leave the file in place and report the failed undo.
    await link(file, original);
    await unlink(original);
    if (edit.before !== undefined) await writeFile(original, edit.before, { flag: 'wx' });
    await rename(file, held);
    const ours = (await readText(held)) === edit.after;
    try {
      if (!ours) await link(held, file);
      else if (edit.before !== undefined) await link(original, file);
    } catch {
      // Keep both copies. Point to the displaced save, or the pre-migration original if
      // it was our own edit that we moved and could not undo.
      retained = true;
      return { recovery: ours ? original : held };
    }
    await unlink(held);
    return ours ? 'restored' : 'changed';
  } finally {
    if (!retained) {
      await rm(original, { force: true });
      await rmdir(dir);
    }
  }
}
