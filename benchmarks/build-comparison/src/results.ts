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
