#!/usr/bin/env node
import {
  activeTelemetry,
  captureException,
  flush,
  note,
  startTelemetry,
  stateDirectory,
} from '@stayingupwind/telemetry';

import type { DevRequest } from './args.ts';
import {
  asksForHelp,
  asksForJson,
  asksForVersion,
  directoryAsked,
  HELP_FLAGS,
  VERSION_FLAGS,
} from './asked.ts';
import type { BuildRequest } from './build/args.ts';
import type { Answer } from './command-args.ts';
import type { CloudflareCredentials, EnvironmentCredentials } from './deploy/credentials.ts';
import { WORKER_ENV, WORKER_PORT_ENV } from './dev/worker-env.ts';
import { describeDiagnostics, diagnosticsOf, recordStage } from './diagnostics.ts';
import * as guide from './explain.ts';
import { helpText, unknownCommandMessage, usageErrorMessage } from './help.ts';
import { ownVersion } from './manifest.ts';
import { unsupportedNode } from './node-version.ts';
import { finishJson, setJson, startJsonOutput, toJson } from './output.ts';
import { inItsDirectory, type ProjectRequest, wouldMake } from './project-dir.ts';
import { stopWithRunner } from './runner.ts';
import { argumentProperties, hostnameKind, noteProject, runTelemetryCommand } from './telemetry.ts';

/**
 * `upwind` — the command in front of a Next.js application.
 *
 * `dev` runs the project's development server behind upwind's own front door; `build` runs the
 * project's build with the adapter named; `preview` serves that build on this machine as a
 * deployment serves it; `deploy` builds it for, and deploys it to, a Cloudflare account of the
 * developer's own, and `destroy` deletes what `deploy` made there. Each runs the
 * project's own Next.js: this CLI decides nothing about an application beyond where its platform
 * is.
 *
 * `dev` is one binary with two jobs. Run by a developer it is the supervisor: it forks itself and
 * starts the child again whenever the child asks to be restarted. Run by that supervisor —
 * `UPWIND_DEV_WORKER` set — it is the server. `supervise.ts` says why a restart has to be a new
 * process.
 */

/**
 * A command not understood: what was wrong and where that command's help is, on stderr, and an end.
 * Not the usage of every command — `help.ts` says why.
 */
function fail(message: string): never {
  // A usage error is a command not understood, which is worth counting; what was typed is not sent.
  note({ usage_error: true });
  console.error(`upwind: ${message}`);
  process.exit(1);
}

/**
 * `--help`, `--help-all` or `--version`, asked of `upwind` itself or of one of its commands: printed,
 * and nothing else done — no project read, no account reached, no file written, nothing asked.
 */
async function answer(what: Answer, command?: string): Promise<void> {
  if (what !== 'version') {
    process.stdout.write(helpText(command, what === 'help-all'));
    return;
  }
  console.log((await ownVersion()) ?? 'unknown');
}

/**
 * What a command understood of its own arguments, or what was wrong and an end if it did not. A
 * directory that is not there is one of the things wrong (`project-dir.ts`).
 */
async function orFail<T extends ProjectRequest>(
  command: string,
  parse: () => T,
  args: readonly string[],
): Promise<T> {
  try {
    return await inItsDirectory(parse());
  } catch (error) {
    const message = error instanceof Error ? usageErrorMessage(command, error) : String(error);
    if (asksForJson(command, args)) {
      // A program that asked for one JSON result gets one for arguments it could not use, too.
      startJsonOutput(command);
      note({ usage_error: true });
      console.error(`upwind: ${message}`);
      await finishJson(1, new Error(message));
      process.exit(1);
    }
    fail(message);
  }
}

/**
 * How a command that reaches an account, or judges a build, ended: its exit code set, a failure's
 * summary printed (`diagnostics.ts`), and its `--json` result written. The summary names no path,
 * account or value, so it can be printed wherever the failure was. `next` is what to run next where
 * the stage alone does not say it.
 */
async function concluded(
  command: string,
  exitCode: number,
  error?: unknown,
  next?: string,
): Promise<void> {
  process.exitCode = exitCode;
  if (exitCode !== 0) {
    const diagnostics = diagnosticsOf({
      version: await ownVersion(),
      command,
      exitCode,
      error,
      next,
    });
    // Where it stopped, which is a word of this CLI's own (`recordStage`).
    note({ failure_stage: diagnostics.stage });
    console.error(describeDiagnostics(diagnostics));
    setJson({ diagnostics: toJson(diagnostics) });
  }
  await finishJson(exitCode, error);
}

/** The project's own `next build`, with the adapter named; it ends this process as that one ended. */
async function build(rest: readonly string[]): Promise<void> {
  const { parseBuildRequest } = await import('./build/args.ts');
  const request: BuildRequest = await orFail('build', () => parseBuildRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'build');
    return;
  }
  if (request.options.json === true) {
    startJsonOutput('build');
  }
  noteProject(request.options.projectDir);
  const { runBuild } = await import('./build/run.ts');
  await runBuild(request.options);
}

async function start(rest: readonly string[]): Promise<void> {
  const { parseStartRequest } = await import('./start/args.ts');
  const request = await orFail('start', () => parseStartRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'start');
    return;
  }
  const { options } = request;
  noteProject(options.projectDir);
  note({
    env_file_count: options.envFiles.length,
    has_port: options.port !== undefined,
    has_hostname: options.hostname !== undefined,
    has_origin: options.origin !== undefined,
    has_cache_dir: options.cacheDir !== undefined,
    has_keep_alive_timeout: options.keepAliveTimeout !== undefined,
  });
  // A server, which runs until it is stopped: counted as started now, not only once it stops.
  flush();
  guide.explain("We're starting the server in .arkor/node/. Press Ctrl-C to stop it.");
  const { runStart } = await import('./start/command.ts');
  process.exitCode = await runStart(request.options);
}

/**
 * `upwind preview`. Its stack loaded only when asked for: it runs the bundler's parser and
 * Miniflare, which no other command needs. The Cloudflare credentials come out of the environment
 * as they do for `deploy`, before the project's configuration runs: a preview reaches no account,
 * and hands its Functions nothing of one.
 */
async function preview(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  takeCredentials();
  const { parsePreviewRequest } = await import('./preview/args.ts');
  const request = await orFail('preview', () => parsePreviewRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'preview');
    return;
  }
  const { options } = request;
  if (options.json === true) {
    startJsonOutput('preview');
  }
  noteProject(options.projectDir);
  note({
    check: options.check,
    crons: options.crons,
    env_file_count: options.envFiles.length,
  });
  if (!options.check) {
    flush();
  }
  guide.explainPreview(options);
  const { runPreview } = await import('./preview/command.ts');
  const exitCode = await runPreview(request.options);
  await concluded('preview', exitCode);
  // Ended rather than returned from: a stack let go may still hold a socket or a timer of its own
  // for a moment, and nothing is waiting on it. Miniflare's exit hook stops its runtime as it ends.
  process.exit(exitCode);
}

/**
 * `upwind migrate`, or `upwind init`: one command under two names. It reads the project's files and
 * runs none of its code, so the credentials are taken out of the environment all the same.
 */
async function migrate(command: string, rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  takeCredentials();
  const { parseMigrateRequest } = await import('./migrate/args.ts');
  const request = await orFail(command, () => parseMigrateRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'migrate');
    return;
  }
  const { options } = request;
  if (options.json) {
    startJsonOutput(command);
  }
  noteProject(options.projectDir);
  note({ dry_run: options.dryRun, apply: options.apply });
  const { runMigrate } = await import('./migrate/command.ts');
  await concluded(command, await runMigrate(options));
}

/**
 * `upwind try`, which runs the app's own code in a copy, with none of this shell's variables but the
 * ones a program needs to run (`try/environment.ts`).
 */
async function tryOut(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  takeCredentials();
  const { parseTryRequest } = await import('./try/args.ts');
  const request = await orFail('try', () => parseTryRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'try');
    return;
  }
  const { options } = request;
  if (options.json) {
    startJsonOutput('try');
  }
  noteProject(options.projectDir);
  note({
    env_file_count: options.envFiles.length,
    try_path_count: options.paths.length,
    try_keep: options.keep,
  });
  const { runTry } = await import('./try/command.ts');
  const exitCode = await runTry(options, [process.execPath, import.meta.filename]);
  // Whatever stopped it, the copy is where to look: `upwind build` there is no step of the project's.
  await concluded('try', exitCode, undefined, 'upwind try --keep');
}

/**
 * `upwind inspect`, which serves the build as a preview does and asks one path of it. The
 * credentials come out of the environment as they do for `preview`: it reaches no account.
 */
async function inspect(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  takeCredentials();
  const { parseInspectRequest } = await import('./inspect/args.ts');
  const request = await orFail('inspect', () => parseInspectRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'inspect');
    return;
  }
  const { options } = request;
  if (options.json) {
    startJsonOutput('inspect');
  }
  noteProject(options.projectDir);
  note({ env_file_count: options.envFiles.length });
  guide.explainInspect();
  const { runInspect } = await import('./inspect/command.ts');
  const exitCode = await runInspect(options);
  await concluded('inspect', exitCode);
  // As a preview ends: a stack let go may hold a socket or a timer of its own for a moment.
  process.exit(exitCode);
}

/** The credentials the environment held, for a run that looks for no login. */
function environmentOnly(taken: EnvironmentCredentials): CloudflareCredentials | undefined {
  return taken.apiToken === undefined
    ? undefined
    : { apiToken: taken.apiToken, accountId: taken.accountId };
}

/**
 * The credentials of a command that reaches the account: `CLOUDFLARE_API_TOKEN` where the
 * environment held one, and a login of `cf` or Wrangler where it did not (`deploy/login.ts`). Read
 * once the arguments name the project, whose directory can select a CLI's profile, and before
 * anything of the project's runs. Nothing where there are none.
 *
 * Holding a login's token here gives the project's code nothing it does not have already. That code
 * — its `upwind.config.ts` and the adapter in its `node_modules`, both evaluated in this process,
 * and its build below it — runs as the user the login belongs to, and can read the login itself
 * where its CLI keeps it: the file, or the keychain through the same `security` or `secret-tool`
 * the CLI reads it with, along with the refresh token this process never hands on. Guarding the
 * token in this process (keeping `fetch` aside, say) would not change that, and could not hold
 * against code that can change any of this process's built-ins. As with a token from the
 * environment (`deploy/credentials.ts`), a project deployed is code run as its deployer.
 */
async function credentialsFor(
  taken: EnvironmentCredentials,
  projectDir: string,
): Promise<CloudflareCredentials | undefined> {
  const { credentialsProblem } = await import('./deploy/credentials.ts');
  const problem = credentialsProblem(taken);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  if (taken.apiToken !== undefined) {
    return environmentOnly(taken);
  }
  const { describeLogin, loginCredentials } = await import('./deploy/login.ts');
  const credentials = await loginCredentials({ cwd: projectDir, accountId: taken.accountId });
  if (credentials?.login !== undefined) {
    console.error(`upwind: reaching the account with ${describeLogin(credentials.login)}`);
  }
  return credentials;
}

/**
 * `upwind deploy`. The credentials come out of the environment first, before anything of the
 * project's runs — its configuration and its build both do (`deploy/credentials.ts`). A build for a
 * later deploy and a static dry run reach no account, so neither should renew a stored login.
 */
async function deploy(rest: readonly string[]): Promise<void> {
  const { takeEnvironmentCredentials } = await import('./deploy/credentials.ts');
  const taken = takeEnvironmentCredentials();
  const { parseDeployRequest } = await import('./deploy/args.ts');
  const request = await orFail('deploy', () => parseDeployRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'deploy');
    return;
  }
  const { options } = request;
  if (options.json === true) {
    startJsonOutput('deploy');
  }
  guide.explainDeploy(options);
  const credentials =
    options.buildOnly || (options.staticAssets === true && options.dryRun)
      ? environmentOnly(taken)
      : await credentialsFor(taken, options.projectDir);
  noteProject(options.projectDir);
  note({
    has_credentials: credentials !== undefined,
    dry_run: options.dryRun,
    build_only: options.buildOnly,
    prebuilt: options.prebuilt,
    keep: options.keep,
    has_message: options.message !== undefined,
    reset_cache_key: options.resetCacheKey,
    env_file_count: options.envFiles.length,
  });
  const { runDeploy } = await import('./deploy/command.ts');
  const { offerStar, watchWarnings } = await import('./star.ts');
  const outcome: { kind?: string } = {};
  // A deploy that warned — of a cleanup or a lock release that failed, among others — is not one
  // to follow with a question about a star.
  const warnings = watchWarnings();
  let exitCode: number;
  try {
    exitCode = await runDeploy(request.options, credentials, {
      observe: ({ kind }) => {
        outcome.kind = kind;
      },
    });
  } finally {
    warnings.stop();
  }
  await concluded('deploy', exitCode);
  // Only now — the deployment live and confirmed, cleaned up, its lock let go, its result printed and
  // the exit code set — and only for a person at a terminal: `star.ts` says when, and why.
  await offerStar({
    run: {
      outcome: outcome.kind,
      exitCode,
      json: options.json === true,
      dryRun: options.dryRun,
      buildOnly: options.buildOnly,
      warned: warnings.warned(),
    },
    env: process.env,
    terminals: {
      stdin: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
      input: process.stdin,
      output: process.stdout,
    },
    configDir: stateDirectory(process.env),
    projectDir: options.projectDir,
    // The run is reported as it ended, before the question: a wait for an answer is no deploy's.
    beforeAsking: () => {
      activeTelemetry()?.finish(exitCode);
    },
  });
}

/** `upwind deployments`, with the credentials taken out of the environment as `deploy` takes them. */
async function deployments(rest: readonly string[]): Promise<void> {
  const { takeEnvironmentCredentials } = await import('./deploy/credentials.ts');
  const taken = takeEnvironmentCredentials();
  const { parseDeploymentsRequest } = await import('./deploy/args.ts');
  const request = await orFail('deployments', () => parseDeploymentsRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'deployments');
    return;
  }
  if (request.options.json === true) {
    startJsonOutput('deployments');
  }
  guide.explain("We're checking what's live on Cloudflare. This only lists deployments.");
  const credentials = await credentialsFor(taken, request.options.projectDir);
  noteProject(request.options.projectDir);
  note({ has_credentials: credentials !== undefined });
  const { runDeployments } = await import('./deploy/deployments.ts');
  await concluded('deployments', await runDeployments(request.options, credentials));
}

/** `upwind rollback`, with the credentials taken out of the environment as `deploy` takes them. */
async function rollback(rest: readonly string[]): Promise<void> {
  const { takeEnvironmentCredentials } = await import('./deploy/credentials.ts');
  const taken = takeEnvironmentCredentials();
  const { parseRollbackRequest } = await import('./deploy/args.ts');
  const request = await orFail('rollback', () => parseRollbackRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'rollback');
    return;
  }
  guide.explainRollback(request.options);
  const credentials = await credentialsFor(taken, request.options.projectDir);
  noteProject(request.options.projectDir);
  note({
    has_credentials: credentials !== undefined,
    to_named: request.options.to !== undefined,
    env_file_count: request.options.envFiles?.length ?? 0,
  });
  const { runRollback } = await import('./deploy/rollback.ts');
  await concluded('rollback', await runRollback(request.options, credentials));
}

/**
 * `upwind destroy`, with the credentials taken out of the environment as `deploy` takes them. One
 * not confirmed with `--yes` is refused before the account is reached, so it looks for no login:
 * reading one can renew its token.
 */
async function destroy(rest: readonly string[]): Promise<void> {
  const { takeEnvironmentCredentials } = await import('./deploy/credentials.ts');
  const taken = takeEnvironmentCredentials();
  const { parseDestroyRequest } = await import('./deploy/args.ts');
  const request = await orFail('destroy', () => parseDestroyRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'destroy');
    return;
  }
  guide.explainDestroy(request.options);
  const credentials = request.options.yes
    ? await credentialsFor(taken, request.options.projectDir)
    : environmentOnly(taken);
  noteProject(request.options.projectDir);
  note({
    has_credentials: credentials !== undefined,
    yes: request.options.yes,
    include_storage: request.options.includeStorage,
  });
  const { runDestroy } = await import('./deploy/destroy.ts');
  await concluded('destroy', await runDestroy(request.options, credentials));
}

async function dev(rest: readonly string[], argv: readonly string[]): Promise<void> {
  const { parseDevRequest } = await import('./args.ts');
  const request: DevRequest = await orFail('dev', () => parseDevRequest(rest), rest);
  if (request.answer !== undefined) {
    await answer(request.answer, 'dev');
    return;
  }
  if (process.env[WORKER_ENV] === '1') {
    // Read once, and then gone: everything the project runs — `next.config`, the application, whatever
    // either of them spawns — inherits this environment, and an `upwind dev` started from inside it
    // would take itself for a worker of a supervisor that is not watching, on a port it was not asked
    // for.
    const restarted = process.env[WORKER_PORT_ENV] !== undefined;
    Reflect.deleteProperty(process.env, WORKER_ENV);
    Reflect.deleteProperty(process.env, WORKER_PORT_ENV);
    const { serveDev } = await import('./dev/serve.ts');
    await serveDev(request.options, restarted);
    return;
  }
  noteProject(request.options.projectDir);
  note({
    hostname: hostnameKind(request.options.hostname),
    remote_ai: request.options.remoteAi,
  });
  // A server, which runs until it is stopped: counted as started now, not only once it stops.
  flush();
  // The child is this same file, with the same arguments: one place says what a run is.
  const { supervise } = await import('./dev/supervise.ts');
  await supervise(import.meta.filename, argv);
}

/** Each command that runs once and ends, by its name; `dev` runs itself again, and is not among them. */
const RUN: ReadonlyMap<string, (rest: readonly string[]) => Promise<void>> = new Map([
  ['build', build],
  ['deploy', deploy],
  ['deployments', deployments],
  ['destroy', destroy],
  ['init', (rest: readonly string[]) => migrate('init', rest)],
  ['inspect', inspect],
  ['migrate', (rest: readonly string[]) => migrate('migrate', rest)],
  ['preview', preview],
  ['rollback', rollback],
  ['start', start],
  ['try', tryOut],
]);

const COMMANDS: ReadonlySet<string> = new Set([...RUN.keys(), 'dev']);

/** What runs until it is stopped, and `try`, which leaves nothing once it is. */
const SERVING: ReadonlySet<string> = new Set(['dev', 'preview', 'start', 'try']);

/** The command a run is reported as: a word of this CLI's own, never what was typed instead. */
function reportedCommand(command: string | undefined): string {
  if (command === undefined || HELP_FLAGS.has(command)) {
    return 'help';
  }
  if (VERSION_FLAGS.has(command)) {
    return 'version';
  }
  return COMMANDS.has(command) ? command : 'unknown';
}

/**
 * This run's telemetry, started before anything else is: a run that fails as it starts is the one
 * most worth hearing about. Not for `upwind telemetry`, which is about telemetry and records none,
 * not for the development server's worker, whose supervisor reports the run it is part of, and not
 * for help, which reads no project, writes nothing and sends nothing — not even its first notice.
 * Nor where its state is kept in a directory the command was given that is not there: making the
 * one would make the other, and the command would go on in it (`project-dir.ts`).
 */
async function startRun(command: string | undefined, rest: readonly string[]): Promise<void> {
  if (
    command === 'telemetry' ||
    (command === 'dev' && process.env[WORKER_ENV] === '1') ||
    asksForHelp(command === undefined ? [] : [command, ...rest]) ||
    (command !== undefined &&
      (await wouldMake(stateDirectory(process.env), directoryAsked(command, rest))))
  ) {
    return;
  }
  startTelemetry({ tool: 'upwind', version: await ownVersion() }).start(
    reportedCommand(command),
    argumentProperties(rest),
  );
}

/** Whether `upwind build`, given these arguments, is Vercel's own build of the project. */
async function buildsForVercel(rest: readonly string[]): Promise<boolean> {
  const { parseBuildRequest } = await import('./build/args.ts');
  const vercel = await import('./build/vercel.ts');
  try {
    const request = parseBuildRequest(rest);
    return request.answer === undefined && vercel.buildsForVercel(request.options);
  } catch {
    return false;
  }
}

/**
 * Whether this Node.js is too old to run the command asked for, which is then said and the run ended
 * (`node-version.ts`). Not asked of help or of a version, which run on it, nor of a build on Vercel,
 * which is the project's own `next build` (`build/vercel.ts`).
 */
async function refusedByNode(argv: readonly string[]): Promise<boolean> {
  const [command = '', ...rest] = argv;
  if (!COMMANDS.has(command) || asksForHelp(argv) || asksForVersion(command, rest)) {
    return false;
  }
  const unsupported = await unsupportedNode((await ownVersion()) ?? 'latest');
  if (unsupported === undefined || (command === 'build' && (await buildsForVercel(rest)))) {
    return false;
  }
  try {
    await startRun(command, rest);
  } catch {
    // Counted where this Node.js can count it: one old enough lacks what that is written with, too.
  }
  if (asksForJson(command, rest)) {
    startJsonOutput(command);
  }
  recordStage('unsupported-node');
  console.error(`upwind: ${unsupported.message}`);
  setJson({ error: { message: unsupported.message } });
  await concluded(command, 1, undefined, unsupported.next);
  return true;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const [command, ...rest] = argv;
  await startRun(command, rest);
  // Before a command, these are the whole of what was asked. After one they are that command's own
  // options, and each command's parser reads them where it can see what else was given — which is
  // also what makes a directory named `--help` reachable, after a `--`.
  if (command === undefined || HELP_FLAGS.has(command)) {
    await answer(command === '--help-all' ? 'help-all' : 'help');
    return;
  }
  if (VERSION_FLAGS.has(command)) {
    await answer('version');
    return;
  }
  if (SERVING.has(command)) {
    stopWithRunner();
  }
  const runCommand = RUN.get(command);
  if (runCommand !== undefined) {
    await runCommand(rest);
    return;
  }
  if (command === 'telemetry') {
    process.exitCode = await runTelemetryCommand(rest);
    return;
  }
  if (command !== 'dev') {
    fail(unknownCommandMessage(command));
  }
  await dev(rest, argv);
}

try {
  if (!(await refusedByNode(process.argv.slice(2)))) {
    await main();
  }
} catch (error) {
  // Reported before it is printed: the `exit` below is what delivers it.
  captureException(error);
  console.error(error instanceof Error ? `upwind: ${error.message}` : error);
  await concluded(reportedCommand(process.argv[2]), 1, error);
  // Left rather than returned from: a run that failed after Next.js had started holds whatever
  // Next.js still holds, and nothing that was asked for is waiting on it. `next dev` ends the same
  // way for the same reason.
  process.exit(1);
}
