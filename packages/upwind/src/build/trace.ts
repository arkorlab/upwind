import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * When each part of a build ran, as Next.js writes it down for itself: `trace-build` in the build's
 * directory, a list of JSON to a line. Every release this command builds with writes it, and none
 * documents it, so nothing here may fail for it: a part that is not found is not spoken of.
 */

/** A part of a build, by a name of ours: `--json` gives it, and Next.js may rename its own. */
export type PhaseName = 'compile' | 'types' | 'page-data' | 'prerender' | 'adapter';

export interface Phase {
  readonly name: PhaseName;
  readonly fromMs: number;
  readonly toMs: number;
}

const TRACE = 'trace-build';
const US_PER_MS = 1000;
const NAMES: ReadonlyMap<unknown, PhaseName> = new Map([
  ['adapter-handle-build-complete', 'adapter'],
  ['run-turbopack', 'compile'],
  ['run-typescript', 'types'],
  ['run-webpack', 'compile'],
  ['static-check', 'page-data'],
  ['static-generation', 'prerender'],
]);

function phaseOf(span: unknown): Phase | undefined {
  if (typeof span !== 'object' || span === null) return undefined;
  const name = NAMES.get(Reflect.get(span, 'name'));
  const fromMs: unknown = Reflect.get(span, 'startTime');
  const durationUs: unknown = Reflect.get(span, 'duration');
  if (name === undefined || typeof fromMs !== 'number' || typeof durationUs !== 'number') {
    return undefined;
  }
  return { name, fromMs, toMs: fromMs + durationUs / US_PER_MS };
}

/** The parts of the build that began at `sinceMs`, in the order they ran, as far as it came. */
export function phasesOf(distDir: string, sinceMs: number): Phase[] {
  try {
    const lines = readFileSync(path.join(distDir, TRACE), 'utf8').trim().split('\n');
    return lines
      .flatMap((line) => JSON.parse(line) as unknown)
      .map((span) => phaseOf(span))
      .filter((phase) => phase !== undefined)
      .filter(({ fromMs }) => fromMs >= sinceMs)
      .toSorted((a, b) => a.fromMs - b.fromMs);
  } catch {
    // None, or cut off where the build was: an earlier build's was removed as this one began.
    return [];
  }
}
