/**
 * What the harness has to know about one way of building a fixture.
 *
 * Everything that differs between Next.js, Upwind, OpenNext and vinext is stated here and nowhere
 * else: the commands, what each leaves on disk, how its output is served on this machine, and
 * which files it would put on a host. The runner (`run-case.ts`) is the same for all of them.
 */
import type { ArtifactFiles } from '../lib/artifacts.ts';
import type { CommandResult } from '../lib/process.ts';
import type { FixtureName } from '../probes/index.ts';

export type TargetName = 'next' | 'upwind' | 'opennext' | 'vinext';

export type Phase = 'framework' | 'adapter';

export interface Step {
  readonly name: string;
  /** Paths are relative to the application directory; its `node_modules/.bin` is on `PATH`. */
  readonly command: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

/** The command that serves a build, and how it says it is ready. */
export interface ServeStep extends Step {
  /** A line the server prints once it can answer; see `ServerSpec.readyLog`. */
  readonly readyLog?: RegExp;
}

/** A timed part of the build, counted as the framework's own build or as adapter work. */
export interface BuildStep extends Step {
  readonly phase: Phase;
}

export interface PhaseSplit {
  /** The framework's own build work. */
  readonly frameworkMs: number;
  /** Adapter work in or after the framework's build; `undefined` where the target has none. */
  readonly adapterMs: number | undefined;
  /**
   * What is left of the wall time: process start-up and command wrappers outside both.
   * `undefined` where the build cannot be divided that finely.
   */
  readonly otherMs: number | undefined;
  /** How the parts were told apart, in a sentence the report can quote. */
  readonly method: string;
}

export interface Change {
  /** `fixture` names one fixture; absent means both. */
  readonly fixture?: FixtureName;
  readonly kind: 'dependency' | 'configuration' | 'application' | 'harness';
  readonly what: string;
  readonly why: string;
}

export interface Gap {
  readonly fixture: FixtureName;
  readonly feature: string;
  readonly why: string;
}

export interface Target {
  readonly name: TargetName;
  readonly title: string;
  /** What this target is, in a sentence. */
  readonly summary: string;
  /** Packages whose installed versions identify the target. */
  readonly packages: readonly string[];
  /** What `next build` or its stand-in bundles with. */
  readonly bundler: string;
  /** What serves the build locally for the probes. */
  readonly localServer: string;
  readonly build: readonly BuildStep[];
  /**
   * Divides the build's wall time into its phases, from the timed steps and from what the build
   * left behind. Throwing fails the run.
   */
  readonly splitPhases: (appDir: string, steps: readonly CommandResult[]) => Promise<PhaseSplit>;
  /** Removed before a clean build: every output and every cache a build writes. */
  readonly clean: readonly string[];
  /** Removed before each server start, so a server never inherits another run's state. */
  readonly runtimeState: readonly string[];
  /** Run, untimed, after the build and before the server; a failure fails the run. */
  readonly beforeServe?: readonly Step[];
  /** `sparePort` is a second free port, for a server that insists on opening one more. */
  readonly serve: (port: number, sparePort: number) => ServeStep;
  /** Run, untimed, before `artifacts` reads the disk; a failure fails the run. */
  readonly beforeArtifacts?: readonly Step[];
  readonly artifacts: (appDir: string) => Promise<ArtifactFiles>;
  /** What had to change, relative to the fixture as plain Next.js builds it. */
  readonly changes: readonly Change[];
  /** Features this target is known not to provide, with the reason. */
  readonly gaps: readonly Gap[];
}
