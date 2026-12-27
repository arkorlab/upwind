import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * What the adapter tells of the build it is part of (`build-notes.ts` there), and nothing else
 * knows: where the build is written, what it found there of an earlier one, and how much of its own
 * work it did not have to do again. An adapter of another version may tell less, or nothing.
 */
export interface AdapterNotes {
  readonly distDir?: string;
  /**
   * The caches of Turbopack's that were there as the build began, each by its path in `distDir`;
   * missing where the build reads and keeps none.
   */
  readonly caches?: readonly string[];
  readonly serverFiles?: { readonly compiled: number; readonly reused: number };
}

/** A file for the adapter to write to, for one build. */
export interface NotesFile {
  readonly file: string;
  /** What it wrote, once the build has ended. The file is gone after it. */
  readonly take: () => AdapterNotes;
}

/**
 * The notes of a file, a JSON object to a line. Of two that tell the same thing the first is right:
 * each process of a build that reads the configuration has the adapter begin anew, and the first of
 * them did before anything was built.
 */
function notesIn(text: string): AdapterNotes {
  let notes: AdapterNotes = {};
  for (const line of text.split('\n')) {
    try {
      notes = { ...(JSON.parse(line) as AdapterNotes), ...notes };
    } catch {
      // The end of the file, or a line cut off as the build was.
    }
  }
  return notes;
}

/** A new file for the notes of a build; nothing where the system has no room for one. */
export function notesFile(): NotesFile | undefined {
  let directory: string;
  try {
    directory = mkdtempSync(path.join(tmpdir(), 'upwind-build-'));
  } catch {
    return undefined;
  }
  const file = path.join(directory, 'notes.jsonl');
  return {
    file,
    take: () => {
      try {
        return notesIn(readFileSync(file, 'utf8'));
      } catch {
        // Another adapter, or a build that ended before it came to one.
        return {};
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}
