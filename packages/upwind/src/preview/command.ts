import { connect } from 'node:net';
import { constants } from 'node:os';

import { appFunctions } from '@stayingupwind/core/bundle';
import type { CronJob } from '@stayingupwind/core/cron';
import {
  type CheckFailure,
  checkOnDemand,
  checkStack,
  type LocalStack,
  type LocalStorage,
  type ServedStack,
  startStack,
  type StackOptions,
} from '@stayingupwind/local';
import { isVersion, note } from '@stayingupwind/telemetry';

import { authLayout } from '../auth/layout.ts';
import type { StorageBinding, StorageKind } from '../deploy/config.ts';
import { cronSecretProblem } from '../deploy/crons.ts';
import { readSecrets, reservedNames } from '../deploy/env.ts';
import { type ExistingBinding, storesIn } from '../deploy/existing-bindings.ts';
import { type CheckResult, type DeployCheck, describeResult } from '../deploy/path-checks.ts';
import { AUTH_SECRETS, carriesCacheHost, carriesWorkflowWorld } from '../deploy/preflight.ts';
import { shippedStackScripts } from '../deploy/shipped.ts';
import { CRON_SECRET } from '../deploy/workers/protocol.ts';
import { recordStage } from '../diagnostics.ts';
import { listed } from '../listed.ts';
import { setJson, toJson } from '../output.ts';
import { terminal } from '../terminal.ts';
import type { PreviewOptions } from './args.ts';
import { ageOf, type Build, buildToServe } from './build.ts';
import { checkedPaths, failedChecks } from './checks.ts';
import { type RunningCronJobs, startCronJobs } from './crons.ts';
import { type Progress, stderrProgress } from './progress.ts';
import { type PreviewSettings, readPreviewSettings } from './settings.ts';
import { unloadedOf } from './unloaded.ts';

/**
 * `upwind preview`: the build `upwind build` left, served on this machine as a deployment of it is
 * served — the edge in front, the runtime cache behind it, the prefetch Worker, and the build's
 * Functions, under one Miniflare (`@stayingupwind/local`). It builds nothing, as `next start`
 * builds nothing, and deploys nothing: it listens on this machine's loopback alone.
 *
 * What a deployment is given that the build does not say comes from the project's `deploy` section,
 * as a deploy reads it: the secrets, the nonce, the hostnames the site is reached on, the paths a
 * deploy asks before it switches, the storage its Functions bind, made for the project or on the
 * account already — each a store of the preview's own, empty — and whether the edge transforms
 * images. The build's cron jobs fire only where `--crons` asks (`crons.ts`), which a preview that
 * fires none says; and a build older than the project it serves is said rather than left to be
 * found.
 */

/** What a run waits on and is told of, where a test runs it: in place of a signal, the stack. */
export interface PreviewIo {
  /** Ends a serving preview, as a signal does. */
  readonly stopped?: Promise<unknown> | undefined;
  /** Told the stack once it serves. */
  readonly serving?: ((stack: ServedStack) => void) | undefined;
}

/** The signals a serving preview stops on. */
const SIGNALS: readonly NodeJS.Signals[] = ['SIGHUP', 'SIGINT', 'SIGTERM'];
/** What a process a signal ends exits with, as a shell reports it: this, and the signal's number. */
const SIGNAL_EXIT_BASE = 128;
/** How long a stopped preview waits for its stack to be let go before it ends regardless. */
const DISPOSE_MS = 10_000;
/** How long a port is asked whether something answers on it already. */
const PROBE_MS = 1000;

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

/** Every store a deployment's Functions are bound to: the project's, and the account's it names. */
export function storesOf({
  storage,
  bindings,
}: Pick<PreviewSettings, 'bindings' | 'storage'>): readonly StorageBinding[] {
  return [...storage, ...storesIn(bindings)];
}

/** Those stores, by kind, as a stack binds them. */
export function storageOf(stores: readonly StorageBinding[]): LocalStorage {
  const named = (kind: StorageKind): string[] =>
    stores.filter((store) => store.kind === kind).map(({ name }) => name);
  return { kv: named('kv'), r2: named('r2'), d1: named('d1') };
}

/** The bindings a preview has nothing in place of: every one that is not a store. */
function unboundOf(bindings: readonly ExistingBinding[]): readonly ExistingBinding[] {
  const stores = new Set(storesIn(bindings).map(({ name }) => name));
  return bindings.filter(({ name }) => !stores.has(name));
}

/** What the build was made without, and serves otherwise for: the cache's host, the workflows' World. */
async function missingOf(build: Build): Promise<string[]> {
  const warnings: string[] = [];
  for (const [name, spec] of appFunctions(build.bundle)) {
    if (!(await carriesCacheHost(build.bundleDir, spec))) {
      warnings.push(
        `the ${name} Function was built without the runtime cache's host, so every cache read is a miss; build it again with \`upwind build\``,
      );
    }
  }
  if (!(await carriesWorkflowWorld(build.bundleDir, build.bundle))) {
    warnings.push(
      'the build uses the Workflow SDK, and was built without the World a preview runs it on, so no workflow will start; build it again with `upwind build`',
    );
  }
  return warnings;
}

/** What a preview serves otherwise than a deployment would, or than the project may expect. */
async function warningsOf(
  options: PreviewOptions,
  build: Build,
  settings: PreviewSettings,
  secrets: ReadonlyMap<string, string>,
): Promise<string[]> {
  const { projectDir, crons } = options;
  const warnings = [...(await ageOf(projectDir, build)), ...(await missingOf(build))];
  if (settings.storage.length > 0) {
    const named = settings.storage.map(({ name, kind }) => `${name} (${kind})`).join(', ');
    warnings.push(
      `the storage deploy.storage names — ${named} — is bound to stores of the preview's own, empty as it starts and gone when it stops`,
    );
  }
  const stores = storesIn(settings.bindings);
  if (stores.length > 0) {
    const named = stores.map(({ name, kind }) => `${name} (${kind})`).join(', ');
    warnings.push(
      `the stores deploy.bindings names — ${named} — are not the account's here, which a preview does not reach: each is bound to one of the preview's own, empty as it starts and gone when it stops`,
    );
  }
  const unbound = unboundOf(settings.bindings);
  if (unbound.length > 0) {
    const named = unbound.map(({ name, type }) => `${name} (${type})`).join(', ');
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
async function disposed(stack: ServedStack): Promise<void> {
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
    console.warn(`upwind: A deployment check failed locally. ${failure}`);
  }
}

/** The build's cron jobs a serving preview fires (`--crons`), and the secret each is sent. */
interface CronFiring {
  readonly jobs: readonly CronJob[];
  readonly secret: string | undefined;
}

/** The cron jobs a serving preview is asked to fire; nothing where it is not, or there are none. */
function cronsToFire(
  options: PreviewOptions,
  build: Build,
  secrets: ReadonlyMap<string, string>,
): CronFiring | undefined {
  const jobs = options.crons ? (build.bundle.crons ?? []) : [];
  return jobs.length > 0 ? { jobs, secret: secrets.get(CRON_SECRET) } : undefined;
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
  let stack: ServedStack;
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
    const screen = terminal();
    if (screen.interactive) {
      console.log('');
      console.log(screen.heading('upwind preview'));
      console.log('');
      console.log(screen.row('Local', stack.url.href, true));
      console.log(screen.dim(screen.row('Build', stack.deploymentId)));
      console.log('');
      console.log(screen.indent('Running on local Workers. Ctrl-C to stop.'));
      console.log(screen.indent('Made changes? Rebuild and restart the preview.'));
    } else {
      // Consumers of the piped output read the URL from this line.
      console.log(`upwind: serving ${stack.deploymentId} at ${stack.url.href} (Ctrl-C to stop)`);
      console.log('  Open that URL to try your build on local Workers (workerd).');
      console.log('  Made changes? Rebuild and restart the preview to see them.');
    }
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
  rules: 'Checking routing rules',
  routes: 'Checking prerendered routes',
  files: 'Checking static files',
  functions: 'Checking Functions',
};

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** Keep the same counts during a check and in its summary. Skipped requests are outside the total. */
function counts(checked: number, failed: number, skipped: number): string {
  return `${String(checked - failed)} passed, ${String(failed)} failed, ${String(skipped)} skipped`;
}

/** Keep checks of the build separate from the paths the project names in deploy.checks. */
function sayChecked(input: {
  readonly deploymentId: string;
  readonly progress: Progress;
  readonly paths: readonly CheckResult[];
  readonly checked: number;
  readonly failures: readonly CheckFailure[];
  readonly skipped: readonly CheckFailure[];
  readonly notAsked: readonly CheckFailure[];
}): void {
  const { paths, checked, failures, skipped, notAsked } = input;
  for (const { path: asked, reason } of skipped) {
    console.log(`upwind: Skipped ${asked} — ${reason}`);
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
  const screen = terminal();
  if (
    screen.interactive &&
    checked > 0 &&
    failures.length === 0 &&
    skipped.length === 0 &&
    notAsked.length === 0 &&
    paths.every((path) => path.ok)
  ) {
    console.log('');
    console.log(screen.heading(`Local checks passed in ${String(took)} s.`));
    const detail = screen.indent(`${input.deploymentId} · No links followed.`);
    console.log(screen.dim(detail));
  } else {
    console.log(
      `upwind: Checked ${input.deploymentId} locally in ${String(took)} s. No links followed.`,
    );
  }
  console.log(`  Build checks    ${counts(checked, failures.length, skipped.length)}`);
  if (checked === 0) {
    console.log(
      "  We couldn't verify any build requests. Open the app with `upwind preview` to check it yourself.",
    );
  }
  if (paths.length > 0) {
    const passed = paths.filter((result) => result.ok).length;
    console.log(
      `  deploy.checks   ${String(passed)} passed, ${String(paths.length - passed)} failed`,
    );
    for (const path of paths) {
      console.log(`    ${describeResult(path)}`);
    }
  }
  if (notAsked.length > 0) {
    console.log(
      `  We didn't verify the responses for ${listed(notAsked.map(({ path }) => path))}.`,
    );
    console.log('  Run `upwind inspect <path>` with a real URL path to try one locally.');
  }
}

/** Ask the build once, as a deploy asks it and as every deployment's edge has to answer it. */
async function check(
  stackOptions: StackOptions,
  settings: PreviewSettings,
  progress: Progress,
): Promise<number> {
  let stack: LocalStack;
  progress.phase('Starting the local Workers runtime');
  try {
    // Miniflare's own handling of the signals: a check stopped part way exits as one that failed.
    stack = await startStack({ ...stackOptions, backstage: true });
  } catch (error) {
    progress.stop();
    throw new Error(
      `the preview did not start: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  setJson({ deploymentId: stack.deploymentId });
  try {
    progress.phase('Running deploy.checks', plural(settings.checks.length, 'path', 'paths'));
    const paths = await checkedPaths(stack.url, settings.checks);
    const build = await checkStack(stack, {
      // Every page and file of the application once: that the edge answers each browser alike is
      // proved by its own tests.
      visitors: 'one',
      progress: (at) => {
        const name = PHASE_NAMES[at.phase] ?? at.phase;
        progress.phase(name, counts(at.checked, at.failed, at.skipped));
      },
    });
    progress.phase('Checking that Route Handlers load');
    const onDemand = await checkOnDemand(stack);
    progress.stop();
    const { notAsked } = onDemand;
    const checked = build.checked + onDemand.checked;
    const failures = [...build.failures, ...unloadedOf(onDemand.failures)];
    const { skipped } = build;
    const pathFailures = paths.filter((result) => !result.ok).length;
    note({
      checked,
      check_failures: failures.length,
      check_skipped: skipped.length,
      deploy_checks: settings.checks.length,
      deploy_check_failures: pathFailures,
    });
    const found = { paths, checked, failures, skipped, notAsked };
    sayChecked({ deploymentId: stack.deploymentId, progress, ...found });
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
      notAsked: toJson(notAsked),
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

/** What `upwind preview` exits with. */
export async function runPreview(options: PreviewOptions, io: PreviewIo = {}): Promise<number> {
  const progress = options.check ? stderrProgress() : undefined;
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
  const build = await buildToServe(options.projectDir, options.check);
  if (build === undefined) {
    return 1;
  }
  progress?.phase('Reading your preview settings');
  const settings = await readPreviewSettings(options.projectDir);
  // Read as a deploy reads them, and refused as a deploy refuses them: a preview of a project
  // whose deploy would be refused would serve what no deployment of it will.
  const secrets = await readSecrets({
    files: options.envFiles,
    names: settings.secrets,
    env: process.env,
    reserved: reservedNames(storesOf(settings), build.bundle),
  });
  const crons = cronsToFire(options, build, secrets);
  const unsent = cronSecretProblem(crons?.secret);
  if (unsent !== undefined) {
    progress?.stop();
    console.error(`upwind: ${unsent}`);
    return 1;
  }
  if (options.port !== 0 && (await answering(options.port))) {
    progress?.stop();
    console.error(
      `upwind: Port ${String(options.port)} is already in use. Stop the other server or use \`--port 0\` to pick a free port.`,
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
  setJson({ warnings });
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
    storage: storageOf(storesOf(settings)),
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
  return serve(stackOptions, settings, io, crons);
}
