/** The shape of `results.json`: everything a run of the benchmark observed, before any arithmetic. */
import type { Environment } from './lib/environment.ts';
import type { PreparedApp } from './prepare.ts';
import type { FixtureName } from './probes/index.ts';
import type { RunRecord, Scenario } from './run-case.ts';
import type { Change, Gap, TargetName } from './targets/types.ts';

export const RESULTS_SCHEMA_VERSION = 1;

export interface TargetDescription {
  readonly name: TargetName;
  readonly title: string;
  readonly summary: string;
  readonly bundler: string;
  readonly localServer: string;
  readonly buildCommands: readonly { readonly phase: string; readonly command: string }[];
  readonly changes: readonly Change[];
  readonly gaps: readonly Gap[];
  /** Files the target adds to or replaces in each fixture. */
  readonly overlay: Readonly<
    Record<string, readonly { path: string; kind: 'added' | 'replaced' }[]>
  >;
}

export interface Results {
  readonly schemaVersion: typeof RESULTS_SCHEMA_VERSION;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly environment: Environment;
  readonly settings: {
    readonly routes?: { readonly profile: 'ssr' | 'static'; readonly count: number };
    readonly rounds: number;
    readonly scenarios: readonly Scenario[];
    readonly fixtures: readonly FixtureName[];
    readonly targets: readonly TargetName[];
    readonly includeMismatched: boolean;
    readonly order: string;
    readonly rssSampleIntervalMs: number;
  };
  readonly targets: readonly TargetDescription[];
  readonly apps: readonly PreparedApp[];
  /** One clean build of every application, fully probed, before anything is timed. */
  readonly preflight: readonly RunRecord[];
  /** The timed runs, in the order they ran. */
  readonly runs: readonly RunRecord[];
  /** Applications left out of the timed runs, and why. */
  readonly excluded: readonly {
    readonly fixture: FixtureName;
    readonly target: TargetName;
    readonly reason: string;
  }[];
}

/** A timed run no number is made of, with the stage it is out for and why. */
export interface UncountedRun {
  readonly run: RunRecord;
  readonly status: string;
  readonly failure: string;
}

/**
 * The timed runs that are in no median: each that failed, and each of an application that did not
 * pass the preflight, which is timed only on request and is not held to everything the preflight
 * is. One of those may have passed all it was asked, and is no more counted for it.
 */
export function uncountedRuns(results: Results): UncountedRun[] {
  return results.runs.flatMap((run) => {
    if (run.status !== 'ok') {
      return [{ run, status: run.status, failure: run.failure ?? '' }];
    }
    const isExcluded = results.excluded.some(
      (entry) => entry.fixture === run.fixture && entry.target === run.target,
    );
    return isExcluded
      ? [{ run, status: 'preflight', failure: 'the application did not pass the preflight' }]
      : [];
  });
}
