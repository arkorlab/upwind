import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { SECURITY_RELEASE_URL, securityFloorOf } from '@stayingupwind/core/next';

import type { EdgeEntry } from './edge.ts';

/**
 * What a timed run reads the time from and writes its lines to: the process's own, by default, and
 * a test's own when it wants to see the lines.
 */
export interface PhaseClock {
  /** Milliseconds from any origin: only the difference between two readings is used. */
  readonly now: () => number;
  /** One line, without its newline. */
  readonly write: (line: string) => void;
}

const PROCESS_CLOCK: PhaseClock = {
  now: () => performance.now(),
  write: (line) => {
    console.log(line);
  },
};

const MS_PER_SECOND = 1000;

/** Ends the part of the run that is under way, writing how long it took, and begins `phase`. */
export type BeginPhase = (phase: string) => void;

/** The line for a part that took `ms`, and ended or did not. */
export function phaseLine(phase: string, ms: number, ended: boolean): string {
  const seconds = (ms / MS_PER_SECOND).toFixed(1);
  return `@stayingupwind/adapter: ${phase} ${ended ? 'in' : 'failed after'} ${seconds}s`;
}

/**
 * Run `run`, writing how long each of its parts took and then how long the whole of it did.
 *
 * A build that is slow on one machine and quick on another says nothing on its own about where the
 * time went, and `onBuildComplete` is a long run of steps that each read, bundle or write a part of
 * the application. `run` says where each part begins (`BeginPhase`), and a part ends where the next
 * begins, so the parts are contiguous: they add up to the whole, with nothing between them left
 * uncounted. Each line is written as its part ends rather than at the end of the run, so a run that
 * never ends has said how far it got.
 *
 * Written in a `finally` as well: a run that throws writes the part under way as failed, and the
 * whole as failed, and the error is passed on unchanged — as is the run's value when it ends. A line
 * the log refuses is dropped: reporting never changes how the run ends, and the lines after it are
 * still written.
 */
export async function timePhases<T>(
  name: string,
  run: (begin: BeginPhase) => Promise<T>,
  clock: PhaseClock = PROCESS_CLOCK,
): Promise<T> {
  const started = clock.now();
  const say = (line: string): void => {
    try {
      clock.write(line);
    } catch {
      // A line the log refuses is dropped rather than put in place of the run's own outcome.
    }
  };
  let current: { readonly phase: string; readonly since: number } | undefined;
  let begun = false;
  const end = (at: number, ended: boolean): void => {
    if (current !== undefined) say(phaseLine(current.phase, at - current.since, ended));
    current = undefined;
  };
  let ended = false;
  try {
    const value = await run((phase) => {
      const at = clock.now();
      end(at, true);
      // The first part begins where the run did, so that the parts add up to the whole.
      current = { phase, since: begun ? at : started };
      begun = true;
    });
    ended = true;
    return value;
  } finally {
    const at = clock.now();
    end(at, ended);
    say(phaseLine(name, at - started, ended));
  }
}

/**
 * What a reader of the build is told once it is written, rather than in the middle of it.
 *
 * A page on the edge runtime renders with no postponed state, so nothing of it can be served ahead
 * of its render the way a Node.js page's shell is.
 *
 * And a build before 16.3 classifies none of its prerenders, which is a thing worth saying once:
 * what the platform makes of such a bundle is read off the outputs themselves
 * (`@stayingupwind/core/bundle`, `documentPrerenders`), and while that answers the same as the
 * classification wherever there is one to compare it with, there is no classification here to
 * compare it with.
 *
 * And a Next.js older than the newest release that carried security fixes (`SECURITY_FLOOR`, or
 * `SECURITY_CANARY_FLOOR` for a canary numbered past it; `@stayingupwind/core/next`) is said here
 * rather than refused, because the range this adapter
 * supports is a claim about what its rewrites still find and not a judgement about advisories. A
 * static export is the one build this says nothing to: it carries no Next.js server code for a fix
 * inside Next.js to be missing from.
 */
export function reportWhatTravels(
  bundle: DeploymentBundle,
  edgeEntries: readonly EdgeEntry[],
  nextVersion: string,
  exported: boolean,
): void {
  if (edgeEntries.length > 0) {
    const ids = edgeEntries.map((entry) => entry.id).join(', ');
    console.warn(
      `@stayingupwind/adapter: on the deprecated edge runtime: ${ids}. Their code travels in the Function's own edge bundle, and a page among them is answered in full — the edge serves no shell ahead of a route that cannot resume one.`,
    );
  }
  const unclassified =
    bundle.prerenders.length > 0 && bundle.prerenders.every((one) => one.routeType === undefined);
  if (unclassified) {
    console.warn(
      `@stayingupwind/adapter: Next.js ${nextVersion} does not classify its prerenders, which Next.js 16.3 is the first to do. This deployment's ${String(bundle.prerenders.length)} prerenders are read as their outputs describe them instead; \`/_next/static/immutable/*\` is off, since 16.2 does not offer it.`,
    );
  }
  const floor = exported ? undefined : securityFloorOf(nextVersion);
  if (floor !== undefined) {
    console.warn(
      `@stayingupwind/adapter: Next.js ${nextVersion} is older than ${floor.version}, the first ${floor.canary ? 'canary' : 'release'} with the newest Next.js security fixes that this adapter knows of. What answers a request is the Next.js this project installed: how it keys what \`use cache\` stores, and what its Edge adapter and Node response writer leave on an answer, travel into the Function, and nothing here stands in for them. Upgrade and build again — ${SECURITY_RELEASE_URL}`,
    );
  }
}
