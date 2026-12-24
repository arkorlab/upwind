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
 * only if every one of those is known and unchanged, which is not something this adapter can say
 * of its bundle today. A function of its arguments alone has no such list to get wrong: the same
 * text, renamed by the same minifier, comes out the same. So what is kept is keyed by all of what
 * the function was given, by the adapter's own code, and by the bundler it calls, and a key that
 * matches is the same question asked again.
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
}

/** A cache that keeps nothing: every question is answered afresh. */
export const NO_CACHE: BuildCache = { remember: (_question, _input, answer) => answer() };

/** Bumped when what an entry holds, or how its key is made, changes. */
const FORMAT = 1;
const DIRECTORY = path.join('cache', 'upwind');
const DAY_MS = 86_400_000;
/** How long an answer nobody asked for again is kept. */
const KEPT_DAYS = 30;
/** How long a file left half written, by a build that was stopped, is taken to be in use. */
const WRITING_DAYS = 1;
const ENTRY = '.json';
const WRITING = '.tmp';

interface Entry {
  readonly key: string;
  /** Absent where the answer was `undefined`, which JSON has no word for. */
  readonly answer?: unknown;
}

function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && 'key' in value;
}

/**
 * The adapter as it runs: the bytes of every file beside this one. A release changes them, and so
 * does a rebuild of a checkout, which no version number tells apart.
 */
function adapterCode(): string {
  const directory = import.meta.dirname;
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((each) => each.isFile())
    .map((each) => each.name)
    .toSorted((first, second) => first.localeCompare(second, 'en'));
  const hash = createHash('sha256');
  for (const file of files) {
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
    JSON.stringify([FORMAT, adapter, ROLLDOWN_VERSION, question, input.length]),
  );
  // Each part with its length before it, so that no two lists of parts run together the same.
  for (const part of input) hash.update(`\0${part.length}\0`).update(part);
  return hash.digest('hex');
}

/** Drop what was not asked for in a long while, and what a stopped build left half written. */
function prune(directory: string, now: number): void {
  const files = readdirSync(directory, { withFileTypes: true });
  for (const file of files) {
    if (!file.isFile()) continue;
    const days = file.name.endsWith(WRITING) ? WRITING_DAYS : KEPT_DAYS;
    const at = path.join(directory, file.name);
    try {
      if (now - statSync(at).mtimeMs > days * DAY_MS) unlinkSync(at);
    } catch {
      // Gone since it was listed: another build's, moved into place or dropped by it.
    }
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

function discard(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    // Never made, or not to be removed: a later build drops it (`prune`).
  }
}

function write(file: string, entry: Entry): void {
  // Written beside and moved into place, so that a build stopped half way, or another writing the
  // same answer, leaves a whole entry or none.
  const writing = `${file}.${randomUUID()}${WRITING}`;
  try {
    writeFileSync(writing, JSON.stringify(entry));
    renameSync(writing, file);
  } catch {
    // A cache that cannot be written is a build that works everything out, as it did before. What
    // was written of the entry goes: where the disk is full, every answer would leave its own.
    discard(writing);
  }
}

/**
 * The cache of the build whose output is `distDir`, or one that keeps nothing where there is no
 * such directory to keep it under, or where the adapter's code, which every key names, cannot be
 * read.
 */
export function buildCache(distDir: string): BuildCache {
  const directory = path.join(distDir, DIRECTORY);
  let adapter: string;
  try {
    if (!statSync(distDir).isDirectory()) return NO_CACHE;
    ownCode.hash ??= adapterCode();
    adapter = ownCode.hash;
    mkdirSync(directory, { recursive: true });
    prune(directory, Date.now());
  } catch {
    return NO_CACHE;
  }
  return {
    remember<T>(question: string, input: readonly string[], answer: () => T): T {
      const key = keyOf(adapter, question, input);
      const file = path.join(directory, `${key}${ENTRY}`);
      const kept = read(file, key);
      // The entry was written from a `T` under this very key, which is what makes it one.
      if (kept !== undefined) return kept.answer as T;
      const fresh = answer();
      write(file, { key, ...(fresh !== undefined && { answer: fresh }) });
      return fresh;
    },
  };
}
