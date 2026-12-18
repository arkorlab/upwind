#!/usr/bin/env node
import { captureException, flush, note, startTelemetry } from '@stayingupwind/telemetry';

import type { DevRequest } from './args.ts';
import type { BuildRequest } from './build/args.ts';
import { WORKER_ENV, WORKER_PORT_ENV } from './dev/worker-env.ts';
import { describeDiagnostics, diagnosticsOf } from './diagnostics.ts';
import { commandHelp, unknownCommandMessage, usageErrorMessage } from './help.ts';
import { ownVersion } from './manifest.ts';
import { finishJson, setJson, startJsonOutput, toJson } from './output.ts';
import { argumentProperties, noteProject, runTelemetryCommand } from './telemetry.ts';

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

/** What answers for itself before a command names one. */
const HELP_FLAGS: ReadonlySet<string> = new Set(['--help', '-h']);
const VERSION_FLAGS: ReadonlySet<string> = new Set(['--version', '-v']);

const USAGE = `upwind — the front door of a Next.js application

Usage
  upwind migrate [directory] [--dry-run | --apply]
  upwind dev [directory]
  upwind build [directory]
  upwind start [directory]
  upwind preview [directory]
  upwind inspect <path> [directory]
  upwind deploy [directory]
  upwind deployments [directory]
  upwind rollback [directory] [--to <deployment>] [--env-file <file>]...
  upwind destroy [directory] --yes
  upwind telemetry [status|enable|disable]

Options
  -p, --port <port>      Port to listen on, \`dev\`, \`preview\` and \`start\` (default: $PORT, else 3000)
  -H, --hostname <host>  Hostname to bind, \`dev\` (default: 127.0.0.1) and \`start\`
                         (default: $UPWIND_NODE_HOSTNAME, else 0.0.0.0)
      --target <target> Build for \`cloudflare\` (default) or native \`node\`
      --origin <url>    Trusted public origin, \`start\` only
      --cache-dir <dir> Persistent native cache directory, \`start\` only
      --keepAliveTimeout <ms>  Idle connection lifetime after an answer, \`start\` only (default: Node.js's)
      --remote-ai        Enable declared Workers AI bindings using your Cloudflare account, \`dev\` only
      --check            Ask the build once and stop, rather than serve it, \`preview\` only
      --crons            Fire the build's cron jobs on their schedules, \`preview\` only
      --dry-run          Say what a deploy would do and change nothing, \`deploy\` only
      --build-only       Build for a deploy and stop, \`deploy\` only
      --prebuilt         Deploy what --build-only built, \`deploy\` only
      --env-file <file>  Secrets for \`deploy\`, \`preview\` and \`start\`; CRON_SECRET,
                         for \`rollback\`; may repeat
      --keep <n>         Deployments kept to roll back to, \`deploy\` only (default: 5)
      --message <text>   What the deployment is noted as, \`deploy\` only
      --reset-cache-key  Give the runtime cache a new key, \`deploy\` only
      --to <deployment>  The deployment to go back to, \`rollback\` only (default: the one before)
      --yes              Delete everything a deploy made, \`destroy\` only
      --include-storage  And the storage deploy.storage names, with its data, \`destroy\` only
  -v, --version          Print upwind's version
  -h, --help             Print this
      --                 Everything after this is the directory, even \`--help\`

\`upwind migrate\` (or \`upwind init\`) reads an existing Next.js app, says what upwind can run as
it is, what is left to you and what is not supported, and shows the changes it would make to
package.json, next.config and .gitignore. It writes them only with --apply, or once you say yes.

\`upwind dev\` runs the project's own Next.js development server behind upwind, and answers
/__upwind itself: a request for that prefix is never handed to Next.js.

\`upwind build\` runs the project's own \`next build\` with the deployment adapter named, which
writes the deployment bundle under .arkor/. On Vercel (VERCEL set, NEXT_ADAPTER_PATH not) it
names no adapter and writes no bundle: the build there is Vercel's.

\`upwind build --target=node\` writes a relocatable native artifact under .arkor/node/.
\`upwind start\` serves that artifact with Node.js and its own persistent local cache. It
needs no Cloudflare account or runtime. The generated server.mjs can also run directly.

\`upwind preview\` serves the bundle \`upwind build\` wrote on this machine, as a deployment of
it is served: the edge in front, the runtime cache behind it, and the build's Functions. It
builds nothing and deploys nothing, and listens on the loopback alone. \`--check\` asks every
route and file of the build once, and the paths deploy.checks names, and ends. \`--crons\` fires
the build's cron jobs on their schedules while it serves, which it does not otherwise.

\`upwind inspect /path\` asks one path of that build, served the same way, as an anonymous GET
and as a browser's navigation, and says how each was served: its status, Next.js's cache, and the
edge's decision, reason and cache source, as the answer's own headers say them.

\`upwind deploy\` builds the project and deploys it to a Cloudflare account of your own: the
edge in front, the runtime cache behind it, each deployment's Functions as Workers of their own,
and the edge switched to the new deployment once it answers. It reads CLOUDFLARE_API_TOKEN and
CLOUDFLARE_ACCOUNT_ID from the environment, and the project's \`deploy\` settings from
upwind.config.ts. \`upwind deployments\` lists the deployments it made, \`upwind rollback\` gives
the edge back to one of them, and \`upwind destroy\` deletes everything it made. One deploy or
rollback of a project runs at a time.

\`upwind telemetry\` says whether upwind reports anonymous usage data, and turns it off or on for
this machine; UPWIND_TELEMETRY_DISABLED=1 or DO_NOT_TRACK=1 turns it off wherever they are set.

Run \`upwind <command> --help\` for a command's examples and its options alone.
`;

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

/** `--help` or `--version`, asked of `upwind` itself or of one of its commands. */
async function answer(what: 'help' | 'version', command?: string): Promise<void> {
  if (what === 'help') {
    console.log((command === undefined ? undefined : commandHelp(command)) ?? USAGE);
    return;
  }
  console.log((await ownVersion()) ?? 'unknown');
}

/** What a command understood of its own arguments, or what was wrong and an end if it did not. */
function orFail<T>(command: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    fail(error instanceof Error ? usageErrorMessage(command, error) : String(error));
  }
}

/**
 * How a command that reaches an account, or judges a build, ended: its exit code set, a failure's
 * summary printed (`diagnostics.ts`), and its `--json` result written. The summary names no path,
 * account or value, so it can be printed wherever the failure was.
 */
async function concluded(command: string, exitCode: number, error?: unknown): Promise<void> {
  process.exitCode = exitCode;
  if (exitCode !== 0) {
    const diagnostics = diagnosticsOf({
      version: await ownVersion(),
      command,
      exitCode,
      error,
    });
    console.error(describeDiagnostics(diagnostics));
    setJson({ diagnostics: toJson(diagnostics) });
  }
  finishJson(exitCode, error);
}

/** The project's own `next build`, with the adapter named; it ends this process as that one ended. */
async function build(rest: readonly string[]): Promise<void> {
  const { parseBuildRequest } = await import('./build/args.ts');
  const request: BuildRequest = orFail('build', () => parseBuildRequest(rest));
  if (request.answer !== undefined) {
    await answer(request.answer, 'build');
    return;
  }
  noteProject(request.options.projectDir);
  const { runBuild } = await import('./build/run.ts');
  await runBuild(request.options);
}

async function start(rest: readonly string[]): Promise<void> {
  const { parseStartRequest } = await import('./start/args.ts');
  const request = orFail('start', () => parseStartRequest(rest));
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
  const request = orFail('preview', () => parsePreviewRequest(rest));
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
  const request = orFail(command, () => parseMigrateRequest(rest));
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
 * `upwind inspect`, which serves the build as a preview does and asks one path of it. The
 * credentials come out of the environment as they do for `preview`: it reaches no account.
 */
async function inspect(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  takeCredentials();
  const { parseInspectRequest } = await import('./inspect/args.ts');
  const request = orFail('inspect', () => parseInspectRequest(rest));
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
  const { runInspect } = await import('./inspect/command.ts');
  const exitCode = await runInspect(options);
  await concluded('inspect', exitCode);
  // As a preview ends: a stack let go may hold a socket or a timer of its own for a moment.
  process.exit(exitCode);
}

/**
 * `upwind deploy`. The credentials come out of the environment first, before anything of the
 * project's runs — its configuration and its build both do (`deploy/credentials.ts`).
 */
async function deploy(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  const credentials = takeCredentials();
  const { parseDeployRequest } = await import('./deploy/args.ts');
  const request = orFail('deploy', () => parseDeployRequest(rest));
  if (request.answer !== undefined) {
    await answer(request.answer, 'deploy');
    return;
  }
  const { options } = request;
  if (options.json === true) {
    startJsonOutput('deploy');
  }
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
  await concluded('deploy', await runDeploy(request.options, credentials));
}

/** `upwind deployments`, with the credentials taken out of the environment as `deploy` takes them. */
async function deployments(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  const credentials = takeCredentials();
  const { parseDeploymentsRequest } = await import('./deploy/args.ts');
  const request = orFail('deployments', () => parseDeploymentsRequest(rest));
  if (request.answer !== undefined) {
    await answer(request.answer, 'deployments');
    return;
  }
  if (request.options.json === true) {
    startJsonOutput('deployments');
  }
  noteProject(request.options.projectDir);
  note({ has_credentials: credentials !== undefined });
  const { runDeployments } = await import('./deploy/deployments.ts');
  await concluded('deployments', await runDeployments(request.options, credentials));
}

/** `upwind rollback`, with the credentials taken out of the environment as `deploy` takes them. */
async function rollback(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  const credentials = takeCredentials();
  const { parseRollbackRequest } = await import('./deploy/args.ts');
  const request = orFail('rollback', () => parseRollbackRequest(rest));
  if (request.answer !== undefined) {
    await answer(request.answer, 'rollback');
    return;
  }
  noteProject(request.options.projectDir);
  note({
    has_credentials: credentials !== undefined,
    to_named: request.options.to !== undefined,
    env_file_count: request.options.envFiles?.length ?? 0,
  });
  const { runRollback } = await import('./deploy/rollback.ts');
  await concluded('rollback', await runRollback(request.options, credentials));
}

/** `upwind destroy`, with the credentials taken out of the environment as `deploy` takes them. */
async function destroy(rest: readonly string[]): Promise<void> {
  const { takeCredentials } = await import('./deploy/credentials.ts');
  const credentials = takeCredentials();
  const { parseDestroyRequest } = await import('./deploy/args.ts');
  const request = orFail('destroy', () => parseDestroyRequest(rest));
  if (request.answer !== undefined) {
    await answer(request.answer, 'destroy');
    return;
  }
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
  const request: DevRequest = orFail('dev', () => parseDevRequest(rest));
  if (request.answer !== undefined) {
    await answer(request.answer, 'dev');
    return;
  }
  if (process.env[WORKER_ENV] === '1') {
    // Read once, and then gone: everything the project runs — `next.config`, the application, whatever
    // either of them spawns — inherits this environment, and an `upwind dev` started from inside it
    // would take itself for a worker of a supervisor that is not watching, on a port it was not asked
    // for.
    Reflect.deleteProperty(process.env, WORKER_ENV);
    Reflect.deleteProperty(process.env, WORKER_PORT_ENV);
    const { serveDev } = await import('./dev/serve.ts');
    await serveDev(request.options);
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

const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);
const ANY_ADDRESS: ReadonlySet<string> = new Set(['0.0.0.0', '::']);

/** What a hostname a server was asked to bind is, without saying which. */
function hostnameKind(hostname: string | undefined): string {
  if (hostname === undefined) {
    return 'default';
  }
  if (ANY_ADDRESS.has(hostname)) {
    return 'any';
  }
  return LOOPBACK.has(hostname) ? 'loopback' : 'other';
}

const COMMANDS: ReadonlySet<string> = new Set([
  'build',
  'deploy',
  'deployments',
  'destroy',
  'dev',
  'init',
  'inspect',
  'migrate',
  'preview',
  'rollback',
  'start',
]);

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
 * and not for the development server's worker, whose supervisor reports the run it is part of.
 */
async function startRun(command: string | undefined, rest: readonly string[]): Promise<void> {
  if (command === 'telemetry' || (command === 'dev' && process.env[WORKER_ENV] === '1')) {
    return;
  }
  startTelemetry({ tool: 'upwind', version: await ownVersion() }).start(
    reportedCommand(command),
    argumentProperties(rest),
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const [command, ...rest] = argv;
  await startRun(command, rest);
  // Before a command, these are the whole of what was asked. After one they are that command's own
  // options, and each command's parser reads them where it can see what else was given — which is
  // also what makes a directory named `--help` reachable, after a `--`.
  if (command === undefined || HELP_FLAGS.has(command)) {
    await answer('help');
    return;
  }
  if (VERSION_FLAGS.has(command)) {
    await answer('version');
    return;
  }
  if (command === 'build') {
    await build(rest);
    return;
  }
  if (command === 'preview') {
    await preview(rest);
    return;
  }
  if (command === 'start') {
    await start(rest);
    return;
  }
  if (command === 'inspect') {
    await inspect(rest);
    return;
  }
  if (command === 'migrate' || command === 'init') {
    await migrate(command, rest);
    return;
  }
  if (command === 'deploy') {
    await deploy(rest);
    return;
  }
  if (command === 'deployments') {
    await deployments(rest);
    return;
  }
  if (command === 'rollback') {
    await rollback(rest);
    return;
  }
  if (command === 'destroy') {
    await destroy(rest);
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
  await main();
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
