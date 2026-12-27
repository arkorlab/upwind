/**
 * One case: put the application in a scenario's starting state, build it, measure what it built,
 * serve it, and probe it.
 *
 * A case is `ok` only when every one of those held: each build command exited 0, the phases could
 * be told apart, the artifacts were there to measure, the server came up, and every probe passed.
 * Anything else is recorded with the stage it failed at, and no timing from it is ever averaged.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type ArtifactSizes, measureArtifacts } from './lib/artifacts.ts';
import { commandFailure, type CommandResult, runMeasured } from './lib/process.ts';
import { freePort, startServer } from './lib/server.ts';
import {
  commandEnv,
  fixtureDir,
  INITIAL_EDIT_TOKEN,
  readyTemporaryDir,
  removeAll,
  resolveCommand,
  writeEditToken,
} from './lib/workspace.ts';
import { WIRE_MARKERS } from './probes/cache-components.ts';
import { type FeatureResult, type FixtureName, runProbes } from './probes/index.ts';
import { probeRoutes, type RouteProfile } from './probes/routes.ts';
import type { Phase, Step, Target, TargetName } from './targets/types.ts';

export type Scenario = 'clean' | 'cached' | 'edit';

export const SCENARIOS: readonly Scenario[] = ['clean', 'cached', 'edit'];

export type RunStatus =
  | 'ok'
  | 'precondition-failed'
  | 'build-failed'
  | 'phase-split-failed'
  | 'artifacts-failed'
  | 'server-failed'
  | 'probes-skipped'
  | 'probes-failed';

const BUILD_TIMEOUT_MS = 15 * 60_000;
const AUXILIARY_TIMEOUT_MS = 5 * 60_000;
const SERVER_READY_TIMEOUT_MS = 120_000;
const LOG_TAIL_LINES = 40;

export interface StepRecord {
  readonly name: string;
  readonly phase: Phase;
  readonly command: readonly string[];
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly wallMs: number;
  readonly peakTreeRssBytes: number;
  readonly maxProcessRssBytes: number;
  readonly leftoverProcesses: number;
}

export interface BuildRecord {
  readonly steps: readonly StepRecord[];
  /** The framework's own build: `next build`, or the whole build where there is no adapter. */
  readonly frameworkMs: number;
  /** Adapter work in or after the framework's build; `null` where the target has none. */
  readonly adapterMs: number | null;
  /** Start-up and wrappers outside both; `null` where the build is not divided that finely. */
  readonly otherMs: number | null;
  /** The wall time of every build command, summed. */
  readonly totalMs: number;
  /** The largest sum of resident set sizes over the build's process tree, over all steps. */
  readonly peakTreeRssBytes: number;
  /** The largest single process's own high-water mark. */
  readonly maxProcessRssBytes: number;
  readonly splitMethod: string;
}

export interface VerificationRecord {
  readonly ok: boolean;
  readonly serverReadyMs: number;
  readonly serverWarmup: readonly string[];
  readonly features: readonly FeatureResult[];
}

export interface RunRecord {
  readonly id: string;
  readonly fixture: FixtureName;
  readonly target: TargetName;
  readonly scenario: Scenario;
  readonly round: number;
  readonly sequence: number;
  readonly startedAt: string;
  /** The machine's one-minute load average as the run began: how quiet it was. */
  readonly loadAverage: number;
  readonly status: RunStatus;
  readonly failure: string | null;
  /** The end of the log of the stage that failed. */
  readonly failureLog: readonly string[] | null;
  readonly editToken: string;
  readonly build: BuildRecord | null;
  readonly artifacts: ArtifactSizes | null;
  readonly verification: VerificationRecord | null;
}

export interface CaseInput {
  readonly routes?: { readonly profile: RouteProfile };
  readonly id: string;
  readonly fixture: FixtureName;
  readonly target: Target;
  readonly scenario: Scenario;
  readonly round: number;
  readonly sequence: number;
  readonly appDir: string;
  readonly logDir: string;
  /** For `edit`, the token to write; the other scenarios keep the source as it is. */
  readonly editToken: string;
  /** Whether the directory holds a build this scenario may build on. */
  readonly previousBuildOk: boolean;
  /** Keep every check of every probe, not only the ones that failed. */
  readonly keepPassingChecks: boolean;
  /** Also load the page in a browser. */
  readonly browser: boolean;
}

async function tailOf(file: string): Promise<string[]> {
  try {
    const lines = (await readFile(file, 'utf8')).trimEnd().split('\n');
    return lines.slice(-LOG_TAIL_LINES);
  } catch {
    return [];
  }
}

function stepRecord(step: Step, phase: Phase, result: CommandResult): StepRecord {
  return {
    name: step.name,
    phase,
    command: step.command,
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    wallMs: result.wallMs,
    peakTreeRssBytes: result.peakTreeRssBytes,
    maxProcessRssBytes: result.maxProcessRssBytes,
    leftoverProcesses: result.leftoverProcesses,
  };
}

/** Runs untimed helper steps; the first failure is returned as a sentence. */
async function runSteps(
  steps: readonly Step[],
  appDir: string,
  logFile: string,
): Promise<string | undefined> {
  for (const step of steps) {
    const result = await runMeasured({
      command: resolveCommand(appDir, step.command),
      cwd: appDir,
      env: { ...commandEnv(appDir), ...step.env },
      logFile,
      timeoutMs: AUXILIARY_TIMEOUT_MS,
    });
    const failure = commandFailure(result);
    if (failure !== undefined) {
      return `${step.name}: ${failure}`;
    }
  }
  return undefined;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function compact(features: readonly FeatureResult[], keepPassing: boolean): FeatureResult[] {
  return features.map((feature) => ({
    ...feature,
    checks: keepPassing ? feature.checks : feature.checks.filter((check) => !check.ok),
  }));
}

export async function runCase(input: CaseInput): Promise<RunRecord> {
  const { target, appDir, fixture, scenario } = input;
  const startedAt = new Date().toISOString();
  const [loadAverage = 0] = os.loadavg();
  const buildLog = path.join(input.logDir, `${input.id}.build.log`);
  const serveLog = path.join(input.logDir, `${input.id}.serve.log`);
  const auxLog = path.join(input.logDir, `${input.id}.aux.log`);
  let build: BuildRecord | null = null;
  let artifacts: ArtifactSizes | null = null;
  let verification: VerificationRecord | null = null;

  const record = async (
    status: RunStatus,
    failure: string | null,
    log: string | undefined,
  ): Promise<RunRecord> => ({
    id: input.id,
    fixture,
    target: target.name,
    scenario,
    round: input.round,
    sequence: input.sequence,
    startedAt,
    loadAverage,
    status,
    failure,
    failureLog: log === undefined ? null : await tailOf(log),
    editToken: input.editToken,
    build,
    artifacts,
    verification,
  });

  // 1. The scenario's starting state.
  if (scenario === 'clean') {
    await removeAll(appDir, [...target.clean, ...target.runtimeState]);
  } else if (!input.previousBuildOk) {
    return record(
      'precondition-failed',
      `a ${scenario} build needs a successful build in the directory first, and the last one there failed`,
      undefined,
    );
  }
  await readyTemporaryDir(appDir, { empty: scenario === 'clean' });
  await writeEditToken(appDir, input.editToken);

  // 2. The build, step by step.
  const env = commandEnv(appDir);
  const results: CommandResult[] = [];
  const steps: StepRecord[] = [];
  for (const step of target.build) {
    const result = await runMeasured({
      command: resolveCommand(appDir, step.command),
      cwd: appDir,
      env: { ...env, ...step.env },
      logFile: buildLog,
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    results.push(result);
    steps.push(stepRecord(step, step.phase, result));
    const failure = commandFailure(result);
    if (failure !== undefined) {
      return record('build-failed', `${step.name}: ${failure}`, buildLog);
    }
  }

  // 3. Which part of it was the framework's build and which the adapter's.
  const totalMs = sum(steps.map((step) => step.wallMs));
  const peaks = {
    peakTreeRssBytes: Math.max(...steps.map((step) => step.peakTreeRssBytes)),
    maxProcessRssBytes: Math.max(...steps.map((step) => step.maxProcessRssBytes)),
  };
  try {
    const split = await target.splitPhases(appDir, results);
    build = {
      steps,
      frameworkMs: split.frameworkMs,
      adapterMs: split.adapterMs ?? null,
      otherMs: split.otherMs ?? null,
      totalMs,
      ...peaks,
      splitMethod: split.method,
    };
  } catch (error) {
    return record(
      'phase-split-failed',
      error instanceof Error ? error.message : String(error),
      buildLog,
    );
  }

  // 4. What it built.
  const artifactFailure = await runSteps(target.beforeArtifacts ?? [], appDir, auxLog);
  if (artifactFailure !== undefined) {
    return record('artifacts-failed', artifactFailure, auxLog);
  }
  try {
    const files = await target.artifacts(appDir);
    const workerFiles = files.worker?.flatMap((part) => part.files);
    for (const file of [...(workerFiles ?? []), ...files.assets]) {
      if (!existsSync(path.join(appDir, file.path))) {
        throw new Error(`the build did not write ${file.path}`);
      }
    }
    if (workerFiles?.length === 0) {
      throw new Error('the build wrote no Worker module');
    }
    if (files.assets.length === 0) {
      throw new Error('the build wrote no static asset');
    }
    artifacts = await measureArtifacts(appDir, files);
  } catch (error) {
    return record(
      'artifacts-failed',
      error instanceof Error ? error.message : String(error),
      auxLog,
    );
  }

  // 5. Whether what it built works.
  await removeAll(appDir, target.runtimeState);
  const serveFailure = await runSteps(target.beforeServe ?? [], appDir, serveLog);
  if (serveFailure !== undefined) {
    return record('server-failed', serveFailure, serveLog);
  }
  const port = await freePort();
  const serve = target.serve(port, await freePort());
  const server = await startServer({
    command: resolveCommand(appDir, serve.command),
    cwd: appDir,
    env: { ...env, ...serve.env },
    port,
    logFile: serveLog,
    ...(fixture === 'cache-components' && { navigationMarkers: WIRE_MARKERS }),
    readyPath: '/',
    readyLog: serve.readyLog,
    readyTimeoutMs: SERVER_READY_TIMEOUT_MS,
  });
  if ('failure' in server) {
    return record('server-failed', server.failure, serveLog);
  }
  try {
    const context = {
      initialResponse: server.initialResponse,
      baseUrl: server.baseUrl,
      serverStartedAtMs: server.startedAtMs,
      editToken: input.editToken,
      fixtureDir: fixtureDir(fixture),
      browser: input.browser,
    };
    const report = await runProbes(fixture, context);
    const features = [...report.features];
    if (input.routes) features.push(await probeRoutes(context, input.routes.profile));
    verification = {
      ok: features.every((feature) => feature.ok),
      serverReadyMs: server.readyMs,
      serverWarmup: server.warmup,
      features: compact(features, input.keepPassingChecks),
    };
  } finally {
    await server.stop();
  }
  if (!verification.ok) {
    const failed = verification.features.filter((feature) => !feature.ok);
    return record(
      failed.every((feature) => feature.skipped !== undefined) ? 'probes-skipped' : 'probes-failed',
      failed
        .map((feature) => {
          if (feature.skipped !== undefined)
            return `${feature.feature} skipped (${feature.skipped})`;
          const first = feature.checks.find((check) => !check.ok);
          return `${feature.feature}: ${first?.name ?? 'failed'} (${first?.detail ?? 'no detail'})`;
        })
        .join('; '),
      serveLog,
    );
  }
  return record('ok', null, undefined);
}

export { INITIAL_EDIT_TOKEN };
