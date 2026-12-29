import { createHash, randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { VERSION as ROLLDOWN_VERSION } from 'rolldown';

/**
 * What one build may keep for the next: the answer of a function that reads nothing but what it is
 * handed.
 *
 * Only that. A build's Function is bundled from files — the build's output, the packages it
 * names, whatever a patch reads beside them — and an answer kept from the build before is right
 * only if every one of those is known and unchanged. What is kept of a bundle says which they were,
 * and is compared with what there is before it is used (`kept-bundle.ts`). A function of its
 * arguments alone has no such list to get wrong: the same text, renamed by the same minifier, comes
 * out the same. So what is kept is keyed by all of what the function was given, by the adapter's own
 * code, by the bundler it calls and by the Node.js that runs it, and a key that matches is the same
 * question asked again.
 *
 * Kept under the build's `cache` directory, which is where Next.js keeps what it carries from
 * build to build and what a CI restores between them. Nothing here is needed: an entry that
 * cannot be read, or written, is an answer worked out again.
 */
export interface BuildCache {
  /**
   * What `answer` returns for `input`, from an earlier build where it was asked the same of the
   * same input. `answer` must depend on nothing but `input`, and return what JSON can carry.
   */
  remember<T>(question: string, input: readonly string[], answer: () => T): T;
  /**
   * The same for an answer that is worked out elsewhere, together with others or later: what an
   * earlier build kept for `input`, and how this one keeps its own.
   */
  recall<T>(question: string, input: readonly string[]): Recalled<T>;
}

/** An answer looked up (`BuildCache.recall`). */
export interface Recalled<T> {
  /** What was kept; `undefined` where nothing was. */
  readonly answer: T | undefined;
  /** Keeps an answer for later builds; absent where none would find it. */
  readonly keep?: (answer: T) => void;
}

/** A cache that keeps nothing: every question is answered afresh. */
export const NO_CACHE: BuildCache = {
  remember: (_question, _input, answer) => answer(),
  recall: () => ({ answer: undefined }),
};

/** Bumped when what an entry holds, or how its key is made, changes. */
const FORMAT = 1;
const DIRECTORY = path.join('cache', 'upwind');
const DAY_MS = 86_400_000;
/** How long a file left half written, by a build that was stopped, is taken to be in use. */
const WRITING_DAYS = 1;
const ENTRY = '.json';
const WRITING = '.tmp';
const KIB = 1024;
const GIB = KIB * KIB * KIB;

/** An entry as it is on disk, for whoever decides what to let go of. */
interface Shelved {
  readonly at: string;
  readonly bytes: number;
  /** When a build last asked for it. */
  readonly usedMs: number;
}

/** A place entries are kept in, and which of them are let go of as a build opens it. */
export interface Shelf {
  /** Under the cache's own directory; empty for that directory itself. */
  readonly directory: string;
  expired(entries: readonly Shelved[], now: number): readonly Shelved[];
}

/** How long a small answer nobody asked for again is kept. */
const ANSWER_DAYS = 30;
const ANSWERS: Shelf = {
  directory: '',
  expired: (entries, now) => entries.filter(({ usedMs }) => now - usedMs > ANSWER_DAYS * DAY_MS),
};

/**
 * How long a compiled file is kept after the last build that asked for it: as long as Turbopack keeps
 * what it compiled (`experimental.turbopackGc`). Counted back from the build before this one and not
 * from today, so that a project built once a week still has all of its last build to start from; nor
 * from this build, which opens the shelf again for each of its Functions, and has by then asked for
 * the files of one and not yet for those of the next.
 */
const FILE_DAYS = 3;
/** And how much of them: an application's own size, for each version of its files that is kept. */
const FILES_BYTES = GIB;
/** The server files a build compiled, each the size of the file (`kept-files.ts`). */
export const COMPILED_FILES: Shelf = {
  directory: 'files',
  expired(entries) {
    const newestFirst = entries.toSorted((a, b) => b.usedMs - a.usedMs);
    // A build is a process: what was used before it began, a build before it used.
    const before = newestFirst.find(({ usedMs }) => usedMs < performance.timeOrigin);
    const lastBuildMs = before?.usedMs ?? 0;
    let bytes = 0;
    return newestFirst.filter((entry) => {
      bytes += entry.bytes;
      return bytes > FILES_BYTES || lastBuildMs - entry.usedMs > FILE_DAYS * DAY_MS;
    });
  },
};

interface Entry {
  readonly key: string;
  /** Absent where the answer was `undefined`, which JSON has no word for. */
  readonly answer?: unknown;
}

function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && 'key' in value;
}

/** Seen from the directory of the code, whether that is `dist/` or `src/`. */
const PACKAGE_JSON = path.join('..', 'package.json');

/**
 * The adapter as it runs: the bytes of every file beside this one and below, and of its
 * `package.json`, which pins the packages it parses with and writes source maps with. A release
 * changes them, and so does a rebuild of a checkout, or an edit of the sources one runs from, with
 * the patches in a directory of their own: none of which a version number tells apart.
 */
function adapterCode(): string {
  const directory = import.meta.dirname;
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((each) => each.isFile())
    .map((each) => path.relative(directory, path.join(each.parentPath, each.name)))
    .toSorted((first, second) => first.localeCompare(second, 'en'));
  const hash = createHash('sha256');
  for (const file of [...files, PACKAGE_JSON]) {
    hash
      .update(`${file}\0`)
      .update(readFileSync(path.join(directory, file)))
      .update('\0');
  }
  return hash.digest('hex');
}

/** Read once, by the first build that asks: the files do not change under a running adapter. */
const ownCode: { hash?: string } = {};

function keyOf(adapter: string, question: string, input: readonly string[]): string {
  const hash = createHash('sha256').update(
    JSON.stringify([FORMAT, adapter, ROLLDOWN_VERSION, process.version, question, input.length]),
  );
  // Each part with its length before it, so that no two lists of parts run together the same.
  for (const part of input) hash.update(`\0${part.length}\0`).update(part);
  return hash.digest('hex');
}

/** Removes a file of the cache's, unless another build has already. */
function discard(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    // Gone, or not to be removed: no answer is read from it that is not a right one.
  }
}

/** Drop what the shelf no longer keeps, and what a stopped build left half written. */
function prune(directory: string, shelf: Shelf, now: number): void {
  const entries: Shelved[] = [];
  const files = readdirSync(directory, { withFileTypes: true });
  for (const file of files) {
    if (!file.isFile()) continue;
    const at = path.join(directory, file.name);
    // Another build may be dropping the same ones.
    const found = statSync(at, { throwIfNoEntry: false });
    if (found === undefined) continue;
    const { size: bytes, mtimeMs: usedMs } = found;
    if (!file.name.endsWith(WRITING)) entries.push({ at, bytes, usedMs });
    else if (now - usedMs > WRITING_DAYS * DAY_MS) discard(at);
  }
  const expired = shelf.expired(entries, now);
  if (expired.length === 0) return;
  // The directory goes on saying when a file was last put into it, not that some are gone: a new
  // worktree starts from the checkout that compiled something last (`worktree-files.ts`).
  const { atime, mtime } = statSync(directory);
  for (const { at } of expired) discard(at);
  try {
    utimesSync(directory, atime, mtime);
  } catch {
    // Not to be written to, as nothing in it was to be removed: what it holds is read all the same.
  }
}

function read(file: string, key: string): Entry | undefined {
  let entry: unknown;
  try {
    entry = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Not there, or not whole: the answer is worked out.
    return undefined;
  }
  if (!isEntry(entry) || entry.key !== key) return undefined;
  try {
    // Asked for again, so kept a while longer.
    const now = new Date();
    utimesSync(file, now, now);
  } catch {
    // Kept or not, the answer read is the answer.
  }
  return entry;
}

function write(file: string, entry: Entry): void {
  // Written beside and moved into place, so that a build stopped half way, or another writing the
  // same answer, leaves a whole entry or none.
  const writing = `${file}.${randomUUID()}${WRITING}`;
  try {
    writeFileSync(writing, JSON.stringify(entry));
    renameSync(writing, file);
  } catch {
    // A cache that cannot be written is a build that works everything out, as it did before. What was
    // written of the entry goes: on a disk that is full, the build has use for the room.
    discard(writing);
  }
}

/** Where the builds of `distDir` keep what is on this shelf. */
export function shelfDirectory(distDir: string, shelf: Shelf): string {
  return path.join(distDir, DIRECTORY, shelf.directory);
}

/**
 * The cache of the build whose output is `distDir`, or one that keeps nothing where there is no
 * such directory to keep it under, or where the adapter's code, which every key names, cannot be
 * read.
 */
export function buildCache(distDir: string, shelf = ANSWERS): BuildCache {
  const directory = shelfDirectory(distDir, shelf);
  let adapter: string;
  try {
    if (!statSync(distDir).isDirectory()) return NO_CACHE;
    ownCode.hash ??= adapterCode();
    adapter = ownCode.hash;
    mkdirSync(directory, { recursive: true });
    prune(directory, shelf, Date.now());
  } catch {
    return NO_CACHE;
  }
  const entryFor = (question: string, input: readonly string[]) => {
    const key = keyOf(adapter, question, input);
    const file = path.join(directory, `${key}${ENTRY}`);
    return {
      kept: read(file, key),
      keep: (answer: unknown): void => {
        write(file, { key, ...(answer !== undefined && { answer }) });
      },
    };
  };
  return {
    remember<T>(question: string, input: readonly string[], answer: () => T): T {
      const { kept, keep } = entryFor(question, input);
      // The entry was written from a `T` under this very key, which is what makes it one.
      if (kept !== undefined) return kept.answer as T;
      const fresh = answer();
      keep(fresh);
      return fresh;
    },
    recall<T>(question: string, input: readonly string[]): Recalled<T> {
      const { kept, keep } = entryFor(question, input);
      return { answer: kept?.answer as T | undefined, keep };
    },
  };
}
