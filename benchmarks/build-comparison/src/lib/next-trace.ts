/**
 * Reads how long `next build` spent in its own work and how long in an adapter, from the trace
 * Next.js itself writes.
 *
 * An adapter on Next.js's Adapter API runs inside `next build`: there is no second command to
 * time. But every build writes `.next/trace-build`, a list of spans, and Next.js wraps the call
 * into the adapter in a span of its own, `adapter-handle-build-complete`, inside the `next-build`
 * span that covers the whole build. Reading the two needs no change to the build and no change to
 * any package. The file is an internal of Next.js 16, not a documented interface: a release that
 * renames a span makes this throw, which fails the run rather than guess.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const US_PER_MS = 1000;
/** Clocks in two processes, and a span that starts a moment after its process: allow a little. */
const WINDOW_SLACK_MS = 2000;

interface Span {
  readonly name: string;
  /** Microseconds. */
  readonly duration: number;
  /** Milliseconds since the epoch. */
  readonly startTime: number;
}

export interface NextBuildTrace {
  /** The `next-build` span: everything `next build` did, the adapter included. */
  readonly nextBuildMs: number;
  /** The `adapter-handle-build-complete` span, or `undefined` where no adapter was named. */
  readonly adapterMs: number | undefined;
}

/**
 * The trace of the build that ran inside the given wall-clock window. A trace left by an earlier
 * build — which is what a build that failed before writing its own leaves behind — is refused.
 */
export async function readNextBuildTrace(
  appDir: string,
  window: { readonly startedAtMs: number; readonly endedAtMs: number },
): Promise<NextBuildTrace> {
  const file = path.join(appDir, '.next', 'trace-build');
  let spans: Span[];
  try {
    spans = JSON.parse(await readFile(file, 'utf8')) as Span[];
  } catch (error) {
    throw new Error(`cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
  const build = spans.find((span) => span.name === 'next-build');
  if (build === undefined) {
    throw new Error(`${file} has no next-build span`);
  }
  if (
    build.startTime < window.startedAtMs - WINDOW_SLACK_MS ||
    build.startTime > window.endedAtMs + WINDOW_SLACK_MS
  ) {
    throw new Error(
      `${file} is not this build's: its next-build span started at ${new Date(build.startTime).toISOString()}, outside the build that ran from ${new Date(window.startedAtMs).toISOString()} to ${new Date(window.endedAtMs).toISOString()}`,
    );
  }
  const adapter = spans.find((span) => span.name === 'adapter-handle-build-complete');
  return {
    nextBuildMs: build.duration / US_PER_MS,
    adapterMs: adapter === undefined ? undefined : adapter.duration / US_PER_MS,
  };
}
