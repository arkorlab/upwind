import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

import { configurePreview, previewedIn, PREVIEW_ENV, previewCommand } from './account/local.ts';
import { startCommand } from './account/next.ts';
import { NO_NEXT_ADAPTER } from './account/run.ts';
import { bundleProject } from './bundle-project.ts';
import type { EnvEntry } from './client.ts';
import { deploymentEnvironment } from './fixture-env.ts';
import { withinHook } from './hook.ts';
import { CLOUDFLARE_SERVING, NODE_LISTENING } from './local-protocol.ts';
import { isCompared, type LocalTarget } from './target.ts';

/**
 * A fixture served on this machine, for the targets that need no host (`target.ts`): on Cloudflare's
 * runtime, by a local stack on workerd (`serve-cloudflare.ts`), or on Node.js's, by the native server
 * `upwind start` runs; or, built by another adapter, by that adapter's own preview
 * (`account/local.ts`), and with none by `next start` (`account/next.ts`). Each is a process of its own, started apart from the deploy hook so that it
 * outlives it — the suite's tests run after the hook has printed the URL and exited — and stopped by
 * the cleanup hook, through the file that names it.
 *
 * What the server is given is the application's environment, as a host would give a deployment of it
 * (`deploymentEnvironment`): its `.env` files and the suite's variables. Nothing of this machine's
 * beyond what a process needs to start — no variable of the suite's harness, nor of this tool.
 */

/** What the server says, as it runs: kept apart from the deploy hook's own account. */
export const RUNTIME_LOG = '.adapter-runtime.log';
/** The server's process, which leads a group of its own: what the cleanup hook stops. */
const PID_FILE = '.adapter-server.pid';
/** The application's environment, for the server alone. */
const ENV_FILE = '.adapter-env.json';
const PRIVATE_FILE_MODE = 0o600;
/** How long a server may take to say it serves: a stack starts workerd and bundles its Workers. */
const START_MS = 180_000;
/** How long a server may take to stop once asked, before it is made to. */
const STOP_MS = 15_000;
const POLL_MS = 250;
/** How many servers are started for one on a port of its own under `localhost` (`servedBeside`). */
const START_ATTEMPTS = 5;
/** How long one connection of the readiness check may take. */
const ASK_MS = 5000;
/** How much of what a server said goes with a failure to start it. */
const TAIL_BYTES = 4000;
/**
 * How much of it the cleanup hook passes on: the end of a whole suite's serving, where a failure the
 * suite saw as a status alone left its stack.
 */
const SERVED_TAIL_BYTES = 32_000;

const REPO = path.join(import.meta.dirname, '..', '..', '..');
const UPWIND_CLI = path.join(REPO, 'packages', 'upwind', 'src', 'cli.ts');
const SERVE_CLOUDFLARE = path.join(import.meta.dirname, 'serve-cloudflare.ts');

export interface LocalServeInput {
  readonly appDir: string;
  readonly target: LocalTarget;
  readonly log: (message: string) => void;
  /** When the suite's hook stops waiting (`hook.ts`). */
  readonly deadline: number | undefined;
}

/** How each target serves, for the log. */
const SERVED_BY: Readonly<Record<LocalTarget, string>> = {
  cloudflare: "Cloudflare's runtime, by a local stack",
  node: 'Node.js, by `upwind start`',
  opennext: "Cloudflare's runtime, by OpenNext's preview",
  vinext: "Cloudflare's runtime, by vinext's preview",
  next: 'Node.js, by `next start`',
};

/** How long the native server keeps an idle connection open, for the suites' clients. */
const SUITE_KEEP_ALIVE_MS = 600_000;

/** What starts a server, and what it says before its address. */
interface Command {
  readonly file: string;
  readonly args: readonly string[];
  readonly ready: string;
}

/** A port nothing listens on, for a server that cannot be asked to take one of the system's. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') {
    throw new Error('the system gave no port');
  }
  return address.port;
}

async function commandOf(
  target: LocalTarget,
  projectDir: string,
  envFile: string,
  entries: readonly EnvEntry[],
): Promise<Command> {
  if (target === 'next') {
    return startCommand(projectDir, await freePort(), SUITE_KEEP_ALIVE_MS);
  }
  if (isCompared(target)) {
    const [server, inspector] = await Promise.all([freePort(), freePort()]);
    configurePreview(target, projectDir, entries, server);
    return previewCommand(target, projectDir, { server, inspector });
  }
  const file = process.execPath;
  if (target === 'cloudflare') {
    return {
      file,
      args: [SERVE_CLOUDFLARE, path.join(projectDir, '.arkor'), envFile],
      ready: CLOUDFLARE_SERVING,
    };
  }
  return {
    file,
    args: [
      UPWIND_CLI,
      'start',
      projectDir,
      '--port',
      '0',
      '--hostname',
      '127.0.0.1',
      // The suites' clients reuse pooled connections and do not send again when one is reset: one
      // sent as the server closed an idle connection, 6 s after its last answer by Node.js's
      // default, failed with ECONNRESET. No suite leaves a connection idle this long.
      '--keepAliveTimeout',
      String(SUITE_KEEP_ALIVE_MS),
    ],
    ready: NODE_LISTENING,
  };
}

/**
 * What the build had that a server evaluating `next.config` again needs too. `VERCEL` is the hook's for
 * two fixtures alone (`e2e-deploy.sh`), whose configuration names a cache handler of its own without it:
 * built with it and served without, `next start` read a handler that keeps nothing, and the reference
 * failed a case (`non-ascii-cache-item-name`) that Next.js passes.
 */
function whatTheBuildHad(): Readonly<Record<string, string>> {
  const names = ['NEXT_DEPLOYMENT_ID', '__NEXT_NODE_NATIVE_TS_LOADER_ENABLED', 'VERCEL'];
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value] as const];
    }),
  );
}

/** The environment a server process starts with: what it needs to run, and the application's own. */
export function serverEnvironment(
  target: LocalTarget,
  application: Readonly<Record<string, string>>,
): NodeJS.ProcessEnv {
  const base: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    ...(process.env['PATH'] !== undefined && { PATH: process.env['PATH'] }),
    ...(process.env['HOME'] !== undefined && { HOME: process.env['HOME'] }),
  };
  if (target === 'vinext') {
    // Its preview evaluates the application's `next.config` again, which may refuse to load without
    // what the build had: `deployment-skew`'s throws when it finds no deployment id.
    return {
      ...application,
      ...base,
      ...PREVIEW_ENV,
      ...NO_NEXT_ADAPTER,
      ...whatTheBuildHad(),
    };
  }
  if (target === 'opennext') {
    return { ...base, ...PREVIEW_ENV };
  }
  if (target === 'next') {
    // `next start` evaluates `next.config` again, with what the build had, and is the application's
    // own process besides.
    return {
      ...application,
      ...base,
      NEXT_TELEMETRY_DISABLED: '1',
      NEXT_PRIVATE_TEST_MODE: 'e2e',
      ...NO_NEXT_ADAPTER,
      ...whatTheBuildHad(),
    };
  }
  // The native server reads the application's environment as its own process's; the stack hands
  // its Functions the file's, and its own process needs none of it.
  return target === 'node' ? { ...application, ...base } : base;
}

/** The address a server's output says it serves on, once it has said so: the rest of that line. */
export function addressIn(output: string, ready: string): string | undefined {
  const lines = stripVTControlCharacters(output).split('\n');
  const address = lines
    .find((printed) => printed.includes(ready))
    ?.split(ready, 2)[1]
    ?.trim();
  return address === undefined || address === '' ? undefined : address;
}

function printedIn(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function tailOf(file: string, bytes = TAIL_BYTES): string {
  const all = printedIn(file);
  return all.length > bytes ? `…${all.slice(-bytes)}` : all;
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is gone already.
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Wait for the server to say where it serves, or to end first. */
async function servedAt(
  child: ChildProcess,
  logFile: string,
  ready: string,
  end: number,
): Promise<string> {
  while (Date.now() < end) {
    const address = addressIn(printedIn(logFile), ready);
    if (address !== undefined) {
      return address;
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`the server ended before it served:\n${tailOf(logFile)}`);
    }
    await sleep(POLL_MS);
  }
  throw new Error(`the server did not say it serves in time:\n${tailOf(logFile)}`);
}

/** Whether a connection to the address is taken, before `ASK_MS`: nothing is asked over it. */
function accepts(url: URL): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({
      host: url.hostname.replace(/^\[(.*)\]$/u, '$1'),
      port: Number(url.port),
      timeout: ASK_MS,
    });
    const settle = (taken: boolean): void => {
      socket.destroy();
      resolve(taken);
    };
    socket.once('connect', () => {
      settle(true);
    });
    socket.once('timeout', () => {
      settle(false);
    });
    socket.once('error', () => {
      settle(false);
    });
  });
}

/**
 * Wait until the server takes a connection. A connection and no request: a request is one of the
 * suite's to make, and the first the application sees is one of its tests' — a suite counts its
 * renders (`root-layout-render-once`), or which runtime registered its instrumentation first
 * (`instrumentation-hook`), and a `GET /` of this tool's ran the root layout and the middleware ahead
 * of them.
 */
export async function accepting(url: string, end: number): Promise<void> {
  const address = new URL(url);
  while (Date.now() < end) {
    if (await accepts(address)) {
      return;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`${url} did not take a connection in time`);
}

/**
 * The URL the suite is given for a server that says it serves on a loopback address: the same port
 * under `localhost`. Next.js names every loopback address `localhost` in the URLs it builds
 * (`NextURL`), so an application that redirects to `new URL(path, request.url)` sends the browser to
 * `localhost` whatever address it was reached on. A browser keeps a cookie for the host it was set on,
 * and one set on `127.0.0.1` is not sent to `localhost`: a draft-mode cookie, set before such a
 * redirect, was lost on the node target (`adapter-rsc-query-leak`). The local stack serves under
 * `localhost` for the same reason (`stack.ts`). The server still listens on the address it bound; a
 * client that resolves `localhost` to `::1` first falls back to it, as browsers and Node.js do.
 */
function handedOut(bound: string): string {
  const url = new URL(bound);
  if (url.hostname === '127.0.0.1' || url.hostname === '[::1]') {
    url.hostname = 'localhost';
  }
  return url.origin;
}

/**
 * Whether another process serves the same port on `::1`, where this server bound `127.0.0.1` alone.
 * A port the system hands out is free on the address it was asked for, and `localhost`, the name the
 * suite is given, is tried as `::1` first. Next.js's harness has one browser server for a whole run,
 * on `::1`: on the rare port the two shared, every request of a suite went to it and was answered
 * `Running`, with a 200.
 */
export async function servedBeside(bound: string): Promise<boolean> {
  const { hostname, port } = new URL(bound);
  return hostname === '127.0.0.1' && (await accepts(new URL(`http://[::1]:${port}`)));
}

class PreviewPortCollisionError extends Error {
  constructor(message: string, options: ErrorOptions) {
    super(message, options);
    this.name = 'PreviewPortCollisionError';
  }
}

/** A reported bind conflict on a port we picked. Never retry a failure after readiness. */
export function previewPortCollision(output: string, args: readonly string[]): boolean {
  const message = stripVTControlCharacters(output);
  return args.some((arg, index) => {
    if (arg !== '--port' && arg !== '--inspector-port') return false;
    const port = args[index + 1];
    if (port === undefined || !/^[1-9]\d*$/u.test(port)) return false;
    return (
      message.includes(`Address already in use (127.0.0.1:${port}).`) ||
      message.includes(`Port ${port} is already in use`) ||
      // As `next start` has it.
      message
        .split('\n')
        .some((line) => line.includes('EADDRINUSE') && line.trimEnd().endsWith(`:${port}`))
    );
  });
}

/** Serve the fixture here; its URL, once it answers. */
export async function serveLocally(input: LocalServeInput): Promise<string> {
  const { appDir, target } = input;
  const projectDir = isCompared(target)
    ? appDir
    : await bundleProject(appDir, process.env['NEXT_DEPLOYMENT_ID'], target);
  const { entries, said } = await deploymentEnvironment(projectDir, process.env);
  input.log(`the environment: ${said}`);
  const end = withinHook(Date.now() + START_MS, input.deadline);
  for (let attempt = 0; attempt < START_ATTEMPTS; attempt += 1) {
    let bound: string;
    try {
      bound = await startServer(input, projectDir, entries, end);
    } catch (error) {
      if (
        !(error instanceof PreviewPortCollisionError) ||
        attempt + 1 >= START_ATTEMPTS ||
        Date.now() >= end
      ) {
        throw error;
      }
      // startServer has already stopped the whole process group. Retain the failed
      // attempt in the hook log before the next launch replaces the runtime log.
      input.log(`preview port collision on attempt ${String(attempt + 1)}: ${error.message}`);
      continue;
    }
    if (!(await servedBeside(bound))) {
      const url = handedOut(bound);
      input.log(`served at ${url}`);
      return url;
    }
    input.log(`another process serves the port of ${bound} on [::1]: starting on another`);
    await stopLocally(appDir);
  }
  throw new Error('no server got a port nothing else serves under localhost');
}

/** One server for the fixture, in a process of its own: the address it bound, once it answers. */
async function startServer(
  input: LocalServeInput,
  projectDir: string,
  entries: readonly EnvEntry[],
  end: number,
): Promise<string> {
  const { appDir, target } = input;
  const application = Object.fromEntries(
    entries.flatMap(({ name, value }) => (value === null ? [] : [[name, value] as const])),
  );
  const envFile = path.join(appDir, ENV_FILE);
  writeFileSync(envFile, JSON.stringify(application), { mode: PRIVATE_FILE_MODE });
  const { file, args, ready } = await commandOf(target, projectDir, envFile, entries);
  const logFile = path.join(appDir, RUNTIME_LOG);
  // Each server's own log, begun afresh: a server started again in the same directory would otherwise
  // find the address an earlier one said, and wait on a port nothing serves any more (greptile).
  const output = openSync(logFile, 'w');
  let child: ChildProcess;
  try {
    // A group of its own (`detached`), so that the cleanup hook stops what it started — workerd under
    // the stack, the server under `upwind start` — and not the harness that started the hook.
    child = spawn(file, args, {
      cwd: target !== 'next' && isCompared(target) ? previewedIn(target, appDir) : appDir,
      detached: true,
      env: serverEnvironment(target, application),
      stdio: ['ignore', output, output],
    });
  } finally {
    closeSync(output);
  }
  child.unref();
  if (child.pid === undefined) {
    throw new Error(`the server could not be started:\n${tailOf(logFile)}`);
  }
  writeFileSync(path.join(appDir, PID_FILE), String(child.pid));
  input.log(`serving on ${SERVED_BY[target]} (process ${String(child.pid)})`);
  try {
    const bound = new URL(await servedAt(child, logFile, ready, end)).origin;
    await accepting(bound, end);
    return bound;
  } catch (error) {
    const outputText = printedIn(logFile);
    const collision =
      isCompared(target) &&
      child.exitCode !== null &&
      addressIn(outputText, ready) === undefined &&
      previewPortCollision(outputText, args);
    await stopLocally(appDir);
    if (collision && error instanceof Error) {
      throw new PreviewPortCollisionError(error.message, { cause: error });
    }
    throw error;
  }
}

/**
 * Stop the server serving the fixture here, if there is one: asked first, then made to. Whether there
 * was one to stop.
 */
export async function stopLocally(appDir: string): Promise<boolean> {
  const file = path.join(appDir, PID_FILE);
  if (!existsSync(file)) {
    return false;
  }
  const pid = Number(readFileSync(file, 'utf8'));
  rmSync(file, { force: true });
  rmSync(path.join(appDir, ENV_FILE), { force: true });
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  signalGroup(pid, 'SIGTERM');
  const end = Date.now() + STOP_MS;
  while (Date.now() < end && alive(pid)) {
    await sleep(POLL_MS);
  }
  // Whatever of the group is left — workerd under a stack that did not let it go — is ended now.
  signalGroup(pid, 'SIGKILL');
  return true;
}

/** The end of what the server serving the fixture here said, to its last line: its stopping too. */
export function servedLog(appDir: string): string {
  return tailOf(path.join(appDir, RUNTIME_LOG), SERVED_TAIL_BYTES);
}
