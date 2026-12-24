import { readFile, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { constants } from 'node:os';
import path from 'node:path';

import {
  appFunctions,
  type DeploymentBundle,
  deploymentBundleSchema,
} from '@stayingupwind/core/bundle';
import type { CronJob } from '@stayingupwind/core/cron';
import {
  checkStack,
  type LocalStack,
  type LocalStorage,
  startStack,
  type StackOptions,
} from '@stayingupwind/local';
import { ciOf, isVersion, note } from '@stayingupwind/telemetry';

import { authLayout } from '../auth/layout.ts';
import type { StorageBinding, StorageKind } from '../deploy/config.ts';
import { readSecrets, reservedNames } from '../deploy/env.ts';
import { type CheckResult, type DeployCheck, describeResult } from '../deploy/path-checks.ts';
import {
  assertWorkerCliBundle,
  AUTH_SECRETS,
  BUNDLE_PATH,
  carriesCacheHost,
} from '../deploy/preflight.ts';
import { shippedStackScripts } from '../deploy/shipped.ts';
import { CRON_SECRET } from '../deploy/workers/protocol.ts';
import { recordStage } from '../diagnostics.ts';
import { setJson, toJson } from '../output.ts';
import type { PreviewOptions } from './args.ts';
import { checkedPaths, failedChecks } from './checks.ts';
import { type RunningCronJobs, startCronJobs } from './crons.ts';
import { drawsInPlace, type Progress, startProgress } from './progress.ts';
import { type PreviewSettings, readPreviewSettings } from './settings.ts';
import { changedSinceBuild } from './staleness.ts';

/**
 * `upwind preview`: the build `upwind build` left, served on this machine as a deployment of it is
 * served — the edge in front, the runtime cache behind it, the prefetch Worker, and the build's
 * Functions, under one Miniflare (`@stayingupwind/local`). It builds nothing, as `next start`
 * builds nothing, and deploys nothing: it listens on this machine's loopback alone.
 *
 * What a deployment is given that the build does not say comes from the project's `deploy` section,
 * as a deploy reads it: the secrets, the nonce, the hostnames the site is reached on, the paths a
 * deploy asks before it switches, the storage its Functions bind — each a store of the preview's
 * own, empty — and whether the edge transforms images. The build's cron jobs fire only where
 * `--crons` asks (`crons.ts`), which a preview that fires none says; and a build older than the
 * project it serves is said rather than left to be found.
 */

/** What a run waits on and is told of, where a test runs it: in place of a signal, the stack. */
export interface PreviewIo {
  /** Ends a serving preview, as a signal does. */
  readonly stopped?: Promise<unknown> | undefined;
  /** Told the stack once it serves. */
  readonly serving?: ((stack: LocalStack) => void) | undefined;
}

/** The signals a serving preview stops on. */
const SIGNALS: readonly NodeJS.Signals[] = ['SIGHUP', 'SIGINT', 'SIGTERM'];
/** What a process a signal ends exits with, as a shell reports it: this, and the signal's number. */
const SIGNAL_EXIT_BASE = 128;
/** How long a stopped preview waits for its stack to be let go before it ends regardless. */
const DISPOSE_MS = 10_000;
/** How long a port is asked whether something answers on it already. */
const PROBE_MS = 1000;

export interface Build {
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
}

/** The build in the project, or nothing where no build is there to serve. */
export async function readBuild(projectDir: string): Promise<Build | undefined> {
  const file = path.join(projectDir, BUNDLE_PATH);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  const parsed = deploymentBundleSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `${BUNDLE_PATH} in ${projectDir} is no bundle this upwind reads (${parsed.error.message}); build it again with \`upwind build\``,
    );
  }
  assertWorkerCliBundle(parsed.data);
  return { bundleDir: path.dirname(file), bundle: parsed.data };
}

/**
 * Whether something answers on the port at `localhost` already — a development server, say, which
 * a bind to the loopback alone would not run into on every system.
 */
function answering(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: 'localhost', port, timeout: PROBE_MS });
    const done = (answered: boolean): void => {
      socket.destroy();
      resolve(answered);
    };
    socket.once('connect', () => {
      done(true);
    });
    socket.once('timeout', () => {
      done(false);
    });
    socket.once('error', () => {
      done(false);
    });
  });
}

/**
 * What a build older than the project would serve otherwise than the project is: said of the files
 * changed since it was written, as far as their times say. Nothing where none is newer.
 */
async function staleness(projectDir: string, build: Build): Promise<string | undefined> {
  let builtAt: number;
  try {
    builtAt = (await stat(path.join(build.bundleDir, path.basename(BUNDLE_PATH)))).mtimeMs;
  } catch {
    return undefined;
  }
  const { count, named } = await changedSinceBuild(projectDir, builtAt);
  if (count === 0) {
    return undefined;
  }
  const more = count - named.length;
  const rest = more > 0 ? ` and ${String(more)} more` : '';
  const listed = named.join(', ') + rest;
  return `the build is older than ${String(count)} ${count === 1 ? 'file' : 'files'} of the project (${listed}), and serves them as they were before; build it again with \`upwind build\``;
}

/** The stores of `deploy.storage`, by kind, as a stack binds them. */
export function storageOf(bindings: readonly StorageBinding[]): LocalStorage {
  const named = (kind: StorageKind): string[] =>
    bindings.filter((binding) => binding.kind === kind).map(({ name }) => name);
  return { kv: named('kv'), r2: named('r2'), d1: named('d1') };
}

/** What a preview serves otherwise than a deployment would, or than the project may expect. */
async function warningsOf(
  options: PreviewOptions,
  build: Build,
  settings: PreviewSettings,
  secrets: ReadonlyMap<string, string>,
): Promise<string[]> {
  const { projectDir, crons } = options;
  const warnings: string[] = [];
  const stale = await staleness(projectDir, build);
  if (stale !== undefined) {
    warnings.push(stale);
  }
  for (const [name, spec] of appFunctions(build.bundle)) {
    if (!(await carriesCacheHost(build.bundleDir, spec))) {
      warnings.push(
        `the ${name} Function was built without the runtime cache's host, so every cache read is a miss; build it again with \`upwind build\``,
      );
    }
  }
  if (settings.storage.length > 0) {
    const named = settings.storage.map(({ name, kind }) => `${name} (${kind})`).join(', ');
    warnings.push(
      `the storage deploy.storage names — ${named} — is bound to stores of the preview's own, empty as it starts and gone when it stops`,
    );
  }
  if (settings.bindings.length > 0) {
    const named = settings.bindings.map(({ name, type }) => `${name} (${type})`).join(', ');
    warnings.push(
      `deploy.bindings — ${named} — are bound only once deployed: a preview reaches no account, binds nothing in their place, and code that reads them finds nothing here`,
    );
  }
  const jobs = build.bundle.crons?.length ?? 0;
  if (!crons && jobs > 0) {
    warnings.push(
      `the build declares ${String(jobs)} cron ${jobs === 1 ? 'job' : 'jobs'}, which a preview fires only with --crons`,
    );
  }
  if (crons && jobs === 0) {
    warnings.push('--crons is given, and the build declares no cron job to fire');
  }
  const signsIn = authLayout(projectDir) !== undefined;
  if (signsIn && AUTH_SECRETS.every((name) => (secrets.get(name) ?? '') === '')) {
    warnings.push(
      `the project signs users in, and none of ${AUTH_SECRETS.join(', ')} is among the secrets with a value; unless its auth configuration names its secret itself, sign-in will refuse to answer — name one in deploy.secrets or an --env-file`,
    );
  }
  if (secrets.has('PORT')) {
    warnings.push(
      'PORT is among the secrets, and a preview gives its Functions the port it serves on instead',
    );
  }
  return warnings;
}

function log(message: string): void {
  process.stderr.write(`${message}\n`);
}

/**
 * A stop a serving preview is asked for by a signal. While the stack is still starting, a signal
 * ends the process at once — Miniflare's exit hook stops its runtime as the process exits; once it
 * serves, the first ends the wait, for the stack to be let go, and a second ends the process at once.
 */
function signalStop(): { readonly asked: Promise<void>; serving(): void; release(): void } {
  const asked = Promise.withResolvers<undefined>();
  const state = { serving: false, stopping: false };
  const handlers = SIGNALS.map((signal) => {
    const handler = (): void => {
      if (!state.serving || state.stopping) {
        process.exit(SIGNAL_EXIT_BASE + constants.signals[signal]);
      }
      state.stopping = true;
      asked.resolve(undefined);
    };
    process.on(signal, handler);
    return [signal, handler] as const;
  });
  return {
    asked: asked.promise,
    serving: () => {
      state.serving = true;
    },
    release: () => {
      for (const [signal, handler] of handlers) {
        process.off(signal, handler);
      }
    },
  };
}

/** The stack let go, within a time: a process that ends regardless stops its runtime as it ends. */
async function disposed(stack: LocalStack): Promise<void> {
  const { promise: late, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(resolve, DISPOSE_MS, undefined);
  try {
    await Promise.race([stack.dispose(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask a serving preview the paths a deploy asks, and say which fail — beside the wait for a stop
 * rather than before it, so that a stop does not wait on them: it ends the asking.
 */
async function warnOfChecks(
  site: URL,
  paths: readonly DeployCheck[],
  signal: AbortSignal,
): Promise<void> {
  const failures = await failedChecks(site, paths, { signal });
  for (const failure of failures) {
    console.warn(`upwind: ${failure}, which a deploy would not switch to`);
  }
}

/** The build's cron jobs a serving preview fires (`--crons`), and the secret each is sent. */
interface CronFiring {
  readonly jobs: readonly CronJob[];
  readonly secret: string | undefined;
}

/** Fire the build's cron jobs on their schedules at the site, saying when the first fires. */
function firingCrons(site: URL, firing: CronFiring): RunningCronJobs {
  const running = startCronJobs({ jobs: firing.jobs, site, secret: firing.secret });
  const [first] = running.next.toSorted((a, b) => a.at - b.at);
  const count = firing.jobs.length;
  const when =
    first === undefined
      ? 'though no schedule of them comes round again'
      : `the first on "${first.schedule}", at ${new Date(first.at).toISOString()}`;
  const jobs = count === 1 ? 'cron job on its schedule' : 'cron jobs on their schedules';
  console.log(`upwind: firing ${String(count)} ${jobs}, in UTC — ${when}`);
  return running;
}

/** Serve until stopped; what the run exits with. */
async function serve(
  stackOptions: StackOptions,
  settings: PreviewSettings,
  io: PreviewIo,
  crons: CronFiring | undefined,
): Promise<number> {
  const signals = io.stopped === undefined ? signalStop() : undefined;
  let stack: LocalStack;
  try {
    stack = await startStack({ ...stackOptions, signals: 'caller' });
  } catch (error) {
    signals?.release();
    throw new Error(
      `the preview did not start: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const asking = new AbortController();
  let fired: RunningCronJobs | undefined;
  try {
    signals?.serving();
    console.log(`upwind: serving ${stack.deploymentId} at ${stack.url.href} (Ctrl-C to stop)`);
    fired = crons === undefined ? undefined : firingCrons(stack.url, crons);
    const checked = warnOfChecks(stack.url, settings.checks, asking.signal);
    io.serving?.(stack);
    await (io.stopped ?? signals?.asked);
    asking.abort();
    await checked;
  } finally {
    asking.abort();
    // Before the stack goes: no job fires on a stack being let go, and none under way is waited on.
    await fired?.stop();
    await disposed(stack);
    signals?.release();
  }
  return 0;
}

const MS_PER_SECOND = 1000;

/** What each part of the build is called while a check asks it. */
const PHASE_NAMES: Readonly<Record<string, string>> = {
  rules: "reading the build's routing rules",
  routes: "asking the build's routes",
  files: "asking the build's files",
  functions: "asking the build's Functions",
};

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** What a check found, said: each failure, then one summary that tells apart what it did not judge. */
function sayChecked(input: {
  readonly deploymentId: string;
  readonly progress: Progress;
  readonly paths: readonly CheckResult[];
  readonly checked: number;
  readonly failures: readonly { readonly path: string; readonly reason: string }[];
  readonly skipped: readonly { readonly path: string; readonly reason: string }[];
}): void {
  const { paths, checked, failures, skipped } = input;
  for (const { path: asked, reason } of skipped) {
    console.log(`upwind: ${asked}: not judged, ${reason}`);
  }
  for (const failure of paths) {
    if (failure.reason !== undefined) {
      console.error(`upwind: ${failure.reason}`);
    }
  }
  for (const { path: asked, reason } of failures) {
    console.error(`upwind: ${asked}: ${reason}`);
  }
  const took = Math.round(input.progress.elapsedMs() / MS_PER_SECOND);
  console.log(
    `upwind: ${input.deploymentId}: ${String(checked - failures.length)} of ${String(checked)} answered as deployed; ${String(paths.filter((result) => result.ok).length)} of ${String(paths.length)} deploy.checks answered`,
  );
  console.log(
    `  the build's routes, files and Functions: ${plural(checked, 'request', 'requests')} judged — ${String(checked - failures.length)} passed, ${String(failures.length)} failed; ${String(skipped.length)} not judged, as the application's own to answer`,
  );
  if (paths.length > 0) {
    console.log(`  deploy.checks: ${paths.map((result) => describeResult(result)).join('; ')}`);
  }
  console.log(`  what the build lists was asked, in ${String(took)} s; no link was followed`);
}

/** Ask the build once, as a deploy asks it and as every deployment's edge has to answer it. */
async function check(
  stackOptions: StackOptions,
  settings: PreviewSettings,
  progress: Progress,
): Promise<number> {
  let stack: LocalStack;
  progress.phase(
    'starting the stack: the edge, the runtime cache and the Functions, under workerd',
  );
  try {
    // Miniflare's own handling of the signals: a check stopped part way exits as one that failed.
    stack = await startStack(stackOptions);
  } catch (error) {
    progress.stop();
    throw new Error(
      `the preview did not start: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  setJson({ deploymentId: stack.deploymentId });
  try {
    progress.phase('asking deploy.checks', plural(settings.checks.length, 'path', 'paths'));
    const paths = await checkedPaths(stack.url, settings.checks);
    const { checked, failures, skipped } = await checkStack(stack, {
      // Every page and file of the application once: that the edge answers each browser alike is
      // proved by its own tests.
      visitors: 'one',
      progress: (at) => {
        const name = PHASE_NAMES[at.phase] ?? at.phase;
        const detail = `${String(at.checked)} judged, ${String(at.failed)} failed, ${String(at.skipped)} not judged`;
        progress.phase(name, detail);
      },
    });
    progress.stop();
    const pathFailures = paths.filter((result) => !result.ok).length;
    note({
      checked,
      check_failures: failures.length,
      check_skipped: skipped.length,
      deploy_checks: settings.checks.length,
      deploy_check_failures: pathFailures,
    });
    sayChecked({ deploymentId: stack.deploymentId, progress, paths, checked, failures, skipped });
    setJson({
      elapsedMs: progress.elapsedMs(),
      build: {
        judged: checked,
        passed: checked - failures.length,
        failed: failures.length,
        notJudged: skipped.length,
      },
      failures: toJson(failures),
      notJudged: toJson(skipped),
      deployChecks: toJson(paths.map((result) => ({ ...result, expect: result.expect ?? null }))),
    });
    const passed = pathFailures === 0 && failures.length === 0;
    if (!passed) {
      recordStage('checks-failed');
    }
    return passed ? 0 : 1;
  } catch (error) {
    progress.stop();
    recordStage('check-unfinished');
    // The stack itself failed the check — rather than an answer it judged.
    const why = error instanceof Error ? error.message : String(error);
    console.error(`upwind: ${stack.deploymentId}: the check could not finish: ${why}`);
    // In the result too, where one is asked for: what stopped it, not only that it stopped.
    setJson({ error: { message: `the check could not finish: ${why}` } });
    return 1;
  } finally {
    await disposed(stack);
  }
}

/** A check's progress, on stderr: in place on a terminal, a line a phase anywhere else. */
function progressOf(options: PreviewOptions): Progress | undefined {
  if (!options.check) {
    return undefined;
  }
  const inPlace = drawsInPlace(process.stderr, ciOf(process.env).isCi);
  return startProgress({
    isTTY: inPlace,
    write: (text) => {
      process.stderr.write(text);
    },
  });
}

/** What `upwind preview` exits with. */
export async function runPreview(options: PreviewOptions, io: PreviewIo = {}): Promise<number> {
  const progress = progressOf(options);
  progress?.phase('reading the build');
  try {
    return await previewWith(options, io, progress);
  } finally {
    progress?.stop();
  }
}

async function previewWith(
  options: PreviewOptions,
  io: PreviewIo,
  progress: Progress | undefined,
): Promise<number> {
  const build = await readBuild(options.projectDir);
  if (build === undefined) {
    note({ stage: 'no-build' });
    recordStage('no-build');
    console.error(
      `upwind: ${BUNDLE_PATH} is not in ${options.projectDir}; build the project first, with \`upwind build\``,
    );
    return 1;
  }
  const settings = await readPreviewSettings(options.projectDir);
  // Read as a deploy reads them, and refused as a deploy refuses them: a preview of a project
  // whose deploy would be refused would serve what no deployment of it will.
  const secrets = await readSecrets({
    files: options.envFiles,
    names: settings.secrets,
    env: process.env,
    reserved: reservedNames(settings.storage),
  });
  if (options.port !== 0 && (await answering(options.port))) {
    console.error(
      `upwind: something answers on port ${String(options.port)} already; serve on another with --port`,
    );
    return 1;
  }
  const warnings = await warningsOf(options, build, settings, secrets);
  note({
    warning_count: warnings.length,
    secret_count: secrets.size,
    storage_count: settings.storage.length,
    hostname_count: settings.hostnames.length,
    cron_count: build.bundle.crons?.length ?? 0,
    next_version_built: isVersion(build.bundle.nextVersion) ? build.bundle.nextVersion : 'other',
  });
  for (const warning of warnings) {
    const warn = (): void => {
      console.warn(`upwind: ${warning}`);
    };
    if (progress === undefined) {
      warn();
    } else {
      progress.above(warn);
    }
  }
  const stackOptions: StackOptions = {
    bundleDir: build.bundleDir,
    port: options.port,
    env: Object.fromEntries(secrets),
    hostnames: settings.hostnames,
    cspNonce: settings.cspNonce,
    storage: storageOf(settings.storage),
    images: settings.images,
    scripts: await shippedStackScripts(),
    log:
      progress === undefined
        ? log
        : (message: string) => {
            progress.above(() => {
              log(message);
            });
          },
  };
  if (progress !== undefined) {
    return check(stackOptions, settings, progress);
  }
  const jobs = build.bundle.crons ?? [];
  const crons =
    options.crons && jobs.length > 0 ? { jobs, secret: secrets.get(CRON_SECRET) } : undefined;
  return serve(stackOptions, settings, io, crons);
}
