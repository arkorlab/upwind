import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { AdapterNotes } from './notes.ts';
import { phasesOf, type PhaseName } from './trace.ts';
import { type Moment, usedBetween } from './usage.ts';

/**
 * What a build took: how long, how much processor time and memory, in which of its parts, and how
 * much of an earlier build it could start from.
 *
 * A build that is slow because it found no cache looks like any other, and so does one that needs
 * nearly all the memory there is. Somebody who pays for a CI sees neither until the bill comes or
 * the first build is killed, and a coding agent, which builds many times a day, sees neither at all.
 *
 * Everything here was measured, or is left out. Nothing of it leaves this machine.
 */

/** Of a build, or of a part of one. The processor time and the memory are Linux's to tell. */
export interface Took {
  readonly durationMs: number;
  readonly cpuMs?: number | undefined;
  readonly peakMemoryBytes?: number | undefined;
}

export interface BuildReport extends Took {
  readonly phases: readonly PhaseTook[];
  /** What was there of an earlier build; missing where the adapter does not say. */
  readonly reused?: Reused | undefined;
  /** The build before this one, in the same directory or the one whose cache was restored to it. */
  readonly before?: Took | undefined;
}

export interface PhaseTook extends Took {
  readonly name: PhaseName;
}

export interface Reused {
  /**
   * Whether Turbopack, which this command builds with, started from what an earlier build compiled;
   * missing where it keeps nothing for the next build.
   */
  readonly nextCache?: boolean | undefined;
  /** The server files the adapter took as an earlier build had compiled them, and how many there are. */
  readonly serverFiles?: number | undefined;
  readonly allServerFiles?: number | undefined;
}

/** Where Turbopack keeps its caches in the build's directory, and what the last build took is noted. */
const CACHES = path.join('cache', 'turbopack');
const LAST_BUILD = path.join('cache', 'upwind', 'last-build.json');

/** What a directory holds, by name; nothing where there is none, or it cannot be read. */
function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}

function holdsFileFromBefore(directory: string, atMs: number): boolean {
  return namesIn(directory).some((name) => {
    const found = statSync(path.join(directory, name), { throwIfNoEntry: false });
    return found !== undefined && found.mtimeMs < atMs;
  });
}

/**
 * Whether Turbopack started from a cache, by those that were there as the build began. It has one
 * for each version of Next.js, and leaves the one of the version before for some days. Where this
 * build made one, that is the one it used: filled by it, or taken from another checkout, whose files
 * are older than the build. Where it made none, the one it used was there.
 */
function foundCache(distDir: string, before: readonly string[], sinceMs: number): boolean {
  const made = namesIn(path.join(distDir, CACHES))
    .map((name) => path.join(CACHES, name))
    .filter((cache) => !before.includes(cache));
  if (made.length === 0) return before.length > 0;
  return made.some((cache) => holdsFileFromBefore(path.join(distDir, cache), sinceMs));
}

function reusedBy({ caches, serverFiles }: AdapterNotes, distDir: string, sinceMs: number): Reused {
  return {
    ...(caches !== undefined && { nextCache: foundCache(distDir, caches, sinceMs) }),
    ...(serverFiles !== undefined && {
      serverFiles: serverFiles.reused,
      allServerFiles: serverFiles.reused + serverFiles.compiled,
    }),
  };
}

/** What the build before this one took, and in its place what this one did. */
function replaceLast(distDir: string, took: Took): Took | undefined {
  const file = path.join(distDir, LAST_BUILD);
  let before: Took | undefined;
  try {
    before = JSON.parse(readFileSync(file, 'utf8')) as Took;
  } catch {
    // The first build here.
  }
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(took));
  } catch {
    // The next build has nothing to be compared with.
  }
  return before;
}

/** What is known of a build that has ended, well or not. */
export function reportOf(build: {
  readonly fromMs: number;
  readonly toMs: number;
  /** What was seen of its processes, where the system shows them. */
  readonly moments: readonly Moment[] | undefined;
  readonly notes: AdapterNotes;
  readonly failed: boolean;
}): BuildReport {
  const { fromMs, toMs, moments, notes, failed } = build;
  const tookFrom = (start: number, end: number): Took => {
    return {
      durationMs: Math.round(end - start),
      ...(moments !== undefined && usedBetween(moments, start, end)),
    };
  };
  const whole = tookFrom(fromMs, toMs);
  const { distDir } = notes;
  if (distDir === undefined) return { ...whole, phases: [] };
  return {
    ...whole,
    phases: phasesOf(distDir, fromMs).map((phase) => {
      return {
        name: phase.name,
        ...tookFrom(phase.fromMs, phase.toMs),
      };
    }),
    reused: reusedBy(notes, distDir, fromMs),
    ...(!failed && { before: replaceLast(distDir, whole) }),
  };
}
