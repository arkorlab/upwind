import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import {
  isUpwindAuthPath,
  isUpwindInternalPath,
  UPWIND_DEV_ADDRESS_ENV,
  UPWIND_INTERNAL_PREFIX,
} from '@stayingupwind/core/paas';

import { prepareAuth } from '../auth/prepare.ts';
import { answerInternal } from '../internal/router.ts';
import { ownVersion } from '../manifest.ts';
import { takeRemoteAiCredentials } from '../resources/local-ai.ts';
import type { LocalResources } from '../resources/local.ts';
import { getOrStartLocalResources } from '../resources/shared.ts';
import { installAdapterPath } from './adapter.ts';
import { displayAddress, internalAddress } from './address.ts';
import { ensureAgentRules } from './agent-rules.ts';
import { attestLocalAuth } from './auth-boundary.ts';
import { printListening, printReady } from './banner.ts';
import { dropClaimedAddress } from './claimed-address.ts';
import { type StopWatching, watchConfigFiles, watchSourceFiles } from './config-watch.ts';
import { setEnv } from './env.ts';
import { listen } from './listen.ts';
import { type NextHandler, type RunningNext, startNextApp } from './next-app.ts';
import { reachable } from './probe.ts';
import { beforeRestart, restart, stopDuringStartup } from './restart.ts';
import { createSession } from './session.ts';
import { closeDevResources } from './shutdown.ts';
import { closeWebSocketDev } from './websocket-loader.ts';

/**
 * One `upwind dev` run: upwind holds the port, and Next.js is behind it.
 *
 * The order matters. The socket is bound first, so `/__upwind` answers from the first moment there is
 * anything to ask — including while Next.js is still starting, and including if it never does.
 * Next.js is then started with the port that was actually bound, and everything that is not
 * `/__upwind` waits for it.
 *
 * `/__upwind` is answered here rather than handed to Next.js and rewritten back out. That is the whole
 * arrangement: the prefix never enters the application's router, so no page, middleware or rewrite of
 * the project's can answer for it, shadow it, or see it.
 *
 * With one exception, written down where it is made (`internalPathname`): `/__upwind/auth` is handed
 * to Next.js like any other request, because the route that serves it is one the project built.
 */

export interface DevOptions {
  readonly projectDir: string;
  readonly hostname: string | undefined;
  readonly port: number;
  readonly remoteAi?: boolean;
}

const STATUS_INTERNAL_ERROR = 500;
/** How long a failed start waits for the answers it queued to go out before it takes the sockets. */
const DRAIN_MS = 1000;

/**
 * The pathname a request names, whatever form its target took, and `/` for one that parses as none.
 *
 * An origin-form target is a path even when it begins with `//`, so it is read as one: resolved against
 * a base, `//docs/__upwind` is a *scheme-relative* URL whose authority is `docs`, and the pathname that
 * falls out of it — `/__upwind` — is not the path anybody asked for. Next.js keeps the slashes and
 * canonicalises towards `/docs/__upwind`, which is the application's.
 */
function pathnameOf(target = '/'): string {
  try {
    return target.startsWith('/')
      ? new URL(`http://localhost${target}`).pathname
      : new URL(target, 'http://localhost').pathname;
  } catch {
    return '/';
  }
}

/**
 * The pathname with its escapes read, except for the ones a segment holds as data.
 *
 * `%2F` is not a separator to Next.js: it survives into the route parameter, so `/__upwind%2Freport` is
 * one segment that an application route may own rather than a child of this prefix. Decoding the whole
 * pathname at once would turn it into two segments and hand the application's path to the front door,
 * so each segment is read on its own and a slash that appears inside one is put back as the escape it
 * came from. Nothing, for escapes that are not escapes.
 */
function decodedPathname(pathname: string): string | undefined {
  try {
    return pathname
      .split('/')
      .map((segment) => decodeURIComponent(segment).replaceAll('/', '%2F'))
      .join('/');
  } catch {
    return undefined;
  }
}

/**
 * The internal path a request asks for, in the form this answers it under — or nothing, for a request
 * that is the application's.
 *
 * Both the prefix as written and the prefix as it decodes, because Next.js's own router does not treat
 * them alike: `/%5F%5Fupwind` is matched against the filesystem decoded, where a rewrite's `source` is
 * matched raw. So a path that *means* the prefix would otherwise reach a catch-all route of the
 * project's, past the front door and past the reservation both.
 *
 * `/__upwind/auth` is the application's, and so is nothing this answers. That subtree is served by a
 * route the project builds (`UPWIND_AUTH_BASE_PATH`), which is the one place where the prefix
 * belonging to upwind and the request belonging to the application are the same request — and the
 * adapter's reservation leaves the same subtree out, so handing it on does not send it back here.
 *
 * Which spelling counts follows from where the prefix was recognised, and is not the same on both
 * branches. Under a *literal* `/__upwind`, the subtree is the application's only when `auth` is
 * literal too: `/__upwind/%61uth/sign-in` is answered here, with this prefix's 404. That looks like
 * an oversight and is the opposite of one — the adapter's half of the seam is a rewrite whose
 * `source` is matched against the raw pathname, so it can exclude `auth` and cannot exclude the
 * unbounded set of ways to encode it (the same reason `dev-prefix.ts` gives for leaving an escaped
 * `/__upwind` alone). A front door that handed that spelling on would meet a reservation that still
 * claimed it, and the request would go round between them.
 *
 * Below, where the prefix itself was only found by decoding, the reservation never matched in the
 * first place — so there is no loop to avoid, and the decoded spelling of the subtree is handed on
 * like any other request of the application's.
 *
 * `..` needs no handling of its own: `pathnameOf` parses through `URL`, which resolves dot segments
 * before any of this sees them, so `/app/../__upwind` arrives here as `/__upwind`. What is deliberately
 * *not* done is resolving them again after decoding, for the same reason `%2F` is left alone above: the
 * second pass would claim paths the application is meant to answer. Nothing below reads a file or builds
 * a target out of the path either way — the endpoints are a fixed table.
 */
function internalPathname(pathname: string): string | undefined {
  if (isUpwindInternalPath(pathname)) {
    return isUpwindAuthPath(pathname) ? undefined : pathname;
  }
  const decoded = decodedPathname(pathname);
  if (decoded === undefined || !isUpwindInternalPath(decoded)) {
    return undefined;
  }
  return isUpwindAuthPath(decoded) ? undefined : decoded;
}

export async function serveDev(options: DevOptions, restarted = false): Promise<void> {
  /** How far along a run is, for the signal handler to know what there is to close. */
  type Phase = 'starting' | 'running' | 'stopping';

  const remoteAiAuth = options.remoteAi === true ? takeRemoteAiCredentials() : undefined;
  const devSession = createSession({
    projectDir: options.projectDir,
    hostname: options.hostname,
    upwindVersion: await ownVersion(),
  });
  const adapter = installAdapterPath(options.projectDir);
  devSession.adapterPath = adapter.path;

  // What everything but `/__upwind` waits on: the handler itself, once there is one. If Next.js never
  // starts it is resolved all the same, with a handler that fails — so a request that arrived while it
  // was starting is answered, with the 500 `answerOrFail` writes, instead of holding a connection that
  // the exit resets under it. Resolved rather than rejected, so a failure nobody happened to be waiting
  // for is never an unhandled rejection: the drain below yields to the loop, which is where Node looks.
  const nextReady: PromiseWithResolvers<NextHandler> = Promise.withResolvers();

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const internal = internalPathname(pathnameOf(req.url));
    if (internal !== undefined) {
      answerInternal(internal, req, res, devSession);
      return;
    }
    dropClaimedAddress(req);
    const handle = await nextReady.promise;
    await handle(req, res);
  }

  /** Answers, or says that it could not: what the request listener starts and never has to watch. */
  async function answerOrFail(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      await answer(req, res);
    } catch (error) {
      console.error(`upwind: failed to answer ${req.url ?? '(no url)'}`);
      console.error(error);
      if (res.headersSent) {
        // Part of an answer is already on the wire, and its status said this went well. Appending to
        // it would leave a document that says it is complete; breaking the connection is the only
        // thing left that a client will read as the failure it is.
        res.destroy();
        return;
      }
      res.writeHead(STATUS_INTERNAL_ERROR, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
  }

  const server = createServer((req, res) => {
    // A request listener returns nothing, and this promise cannot reject: `answerOrFail` is where a
    // failure becomes a response.
    // eslint-disable-next-line @typescript-eslint/no-floating-promises -- answered above, not awaited.
    void answerOrFail(req, res);
  });

  const bound = await listen(server, options.port, options.hostname ?? '127.0.0.1');
  using localAuth = attestLocalAuth(bound, options.hostname);
  devSession.address = displayAddress(options.hostname, bound.port);
  // The supervisor is told, so that a restart lands on this port rather than on another one the kernel
  // picks for a `--port 0` run, or on a port that has since been taken by something else. `connected`
  // and not just `send`: a supervisor that died leaves the method behind on a channel that refuses,
  // and what it refuses with would end a server that is otherwise fine.
  if (process.connected) {
    process.send?.({ port: bound.port });
  }
  // Where the adapter's reservation sends `/__upwind`, set in the process that loads `next.config` —
  // which is this one, since Next.js runs here. A socket whose address cannot be written as a URL
  // leaves the reservation unmade rather than pointing it somewhere that will not parse; the front
  // door answers the prefix either way.
  const internal = internalAddress(bound, options.hostname);
  // Asked rather than assumed: `internalAddress` answers IPv4 loopback for a wildcard socket because
  // that is what a rewrite destination can spell, and on a host that is not dual-stack the socket is
  // not there — or is somebody else's. The run asks its own door and reads back the identity it stamps
  // on every answer (`probe.ts`).
  const usable = internal !== undefined && (await reachable(internal, devSession.runId));
  if (!usable) {
    console.warn(
      `upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves ${UPWIND_INTERNAL_PREFIX} inside Next.js's own routing — this server still answers it first`,
    );
  }
  // Set for the config load and no longer (`env.ts`). Cleared rather than left alone when there is no
  // address to give: an inherited value names some other run's front door, and the adapter would
  // reserve this project's prefix for a server that is not this one.
  const restoreAddress = setEnv(UPWIND_DEV_ADDRESS_ENV, usable ? internal : undefined);
  printListening(devSession, options.remoteAi, restarted);

  // Installed here, with the port, rather than once Next.js is ready.
  // An interrupt during a long first compile is the same interruption as one a minute later.
  // It drains any pending local/remote setup even before Next has produced an application to close.
  //
  // A repeat is ignored, which is why these are `process.on` and not `process.once`.
  // One interactive Ctrl-C arrives twice: from the terminal, and from the supervisor that forwards it.
  // Under `once` the second would find no listener, and the default disposition would kill a shutdown
  // that had only just started. A shutdown that will not finish is bounded by the supervisor instead.
  const stop: PromiseWithResolvers<void> = Promise.withResolvers();
  let phase: Phase = 'starting';
  const isStopping = (): boolean => phase === 'stopping';
  const onStop = (): void => {
    if (phase === 'stopping') {
      return;
    }
    if (phase === 'starting') {
      phase = 'stopping';
      stopDuringStartup();
      return;
    }
    phase = 'stopping';
    stop.resolve();
  };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);

  // Before Next.js is started, not after: `prepare()` reads `next.config` and can take seconds, and a
  // config written during those seconds would otherwise be one this run never hears about — it would
  // serve the old config until something changed again.
  const shutdown: {
    local?: Promise<LocalResources>;
    app?: Promise<RunningNext>;
    closeApp?: Promise<void>;
    config?: StopWatching;
    objects?: StopWatching;
  } = {};
  const closeApp = async (): Promise<void> => {
    let current: RunningNext | undefined;
    try {
      current = await shutdown.app;
    } catch {
      // Startup reports its own failure; no RunningNext was returned to this caller.
      return;
    }
    if (current !== undefined) {
      shutdown.closeApp ??= current.close();
      await shutdown.closeApp;
    }
  };
  const startup = new AbortController();
  beforeRestart(async () => {
    phase = 'stopping';
    startup.abort();
    shutdown.config?.();
    shutdown.objects?.();
    server.close();
    server.closeAllConnections();
    await closeDevResources(async () => {
      await closeWebSocketDev();
      await (await shutdown.local)?.dispose();
    }, closeApp);
    localAuth[Symbol.dispose]();
  });
  const stopWatching = await watchConfigFiles(options.projectDir);
  shutdown.config = stopWatching;
  // Before Next.js as well, and for the plainest reason of the three: the route that serves
  // `/__upwind/auth` has to be on disk before the bundler reads `app`, and the secret it signs with
  // has to be in the environment before a module that reads it is evaluated. Assigned rather than
  // set through `env.ts`, which puts a variable back once the config is loaded: this one is read at
  // request time, which is after that. It reaches the project's own child processes, which is right
  // — it is the project's secret, for this machine, and they are the project's processes.
  Object.assign(process.env, await prepareAuth(options.projectDir));
  // Also before Next.js, and for a harder reason: the application's own modules may look for their
  // storage as they are evaluated, and everything Next.js evaluates it evaluates after this line.
  // In this process, because Next.js runs in this one — a supervisor's bindings would reach nothing.
  const startingLocal = getOrStartLocalResources(options.projectDir, {
    // This run answers its own interrupts, above, and disposes of the runtime on its way out.
    answersSignals: true,
    mode: 'development',
    remoteAi: options.remoteAi === true,
    ...(remoteAiAuth !== undefined && { remoteAiAuth }),
    signal: startup.signal,
  });
  shutdown.local = startingLocal;
  const local = await startingLocal;
  // A signal can arrive while setup is awaiting a local runtime or a remote session.
  if (isStopping()) return;
  const stopWatchingObjects = watchSourceFiles(local.watchedFiles ?? []);
  shutdown.objects = stopWatchingObjects;
  if (local.sourcesChanged?.() === true) {
    restart('Durable Object sources changed during startup');
    return;
  }
  let app: RunningNext;
  try {
    const startingApp = startNextApp({
      projectDir: options.projectDir,
      hostname: options.hostname,
      port: bound.port,
      httpServer: server,
    });
    shutdown.app = startingApp;
    app = await startingApp;
  } catch (error) {
    // No longer starting: a signal arriving during the drain below would otherwise be read as a stop of
    // a run that had not begun, and leave with the 0 that says nothing went wrong.
    phase = 'stopping';
    // Every request already waiting on the handler is told, so it is answered rather than left to a
    // connection that resets under it, and the socket stops taking new ones. The connections it still
    // has are left open long enough for those answers to go out; `cli.ts` ends the process once it has
    // said why. The watch goes with it: a config saved while this was failing would otherwise ask the
    // supervisor to restart a run that is already over.
    const reason = error instanceof Error ? error : new Error(String(error));
    nextReady.resolve(() => Promise.reject(reason));
    stopWatching();
    stopWatchingObjects();
    server.close();
    // Waited for rather than merely closed. The 500s are written in continuations of that rejection, and
    // `cli.ts` ends the process the moment this throw reaches it — so without this the answers this
    // promised would be the reset connections it promised they would not be. `close` comes once they are
    // out; the wait is bounded, for a connection holding itself open with nothing to say.
    try {
      await Promise.race([once(server, 'close'), delay(DRAIN_MS)]);
    } catch {
      // `events.once` rejects if the server has something to say while this waits, and whatever that
      // is, it is not the failure being reported — nor a reason to leave the sockets open.
    }
    server.closeAllConnections();
    // The runtime this run started goes with the run. Its own exit hook would kill it anyway; doing
    // it here means the directories under `.upwind/` are released before `cli.ts` ends the process,
    // rather than while it is ending.
    await closeDevResources(async () => {
      await closeWebSocketDev();
      await local.dispose();
    }, closeApp);
    throw error;
  }
  if (isStopping()) {
    await closeDevResources(async () => {
      await closeWebSocketDev();
      await local.dispose();
    }, closeApp);
    return;
  }
  // Next.js has read the config, and with it the adapter this run named and the address it gave;
  // what is in the environment from here on is the project's own.
  adapter.restore();
  restoreAddress();
  devSession.nextVersion = app.version;
  devSession.readyTick = performance.now();
  nextReady.resolve(app.handle);
  phase = 'running';
  printReady(devSession, app.target, restarted);
  // After the banner, because it is not what anybody is waiting for, and before the wait, because an
  // agent reading the project is reading it now. Nothing here can fail the run (`agent-rules.ts`).
  //
  // Raced against the stop rather than awaited, because on a run where it has something to decide it
  // loads the config — every run, from Next.js 16.4 on — which took a second in testing, and a Ctrl-C
  // arriving in that second would be a shutdown that had not started yet when the supervisor's two
  // seconds (`EXIT_GRACE_MS`) ran out and killed this outright.
  //
  // What losing the race abandons is almost always the config load, which is the slow part and costs
  // nothing to drop. Next.js writes the files themselves synchronously, so a write that has begun has
  // finished before anything here runs again. A release that made that write asynchronous would put a
  // `process.exit(0)` and a half-written `AGENTS.md` in the same window — everything shutdown does
  // first, `app.close()` most of all, stands between them, and if that ever stops being enough the
  // answer is to stop racing here rather than to bound the wait with a timer.
  //
  // Nothing on the failure path above, deliberately. `next dev` calls this after its own startup has
  // succeeded and not in the `catch`, so a start that failed writes nothing there either, and an
  // error path is the last place to add a second thing that can go wrong.
  await Promise.race([ensureAgentRules(options.projectDir), stop.promise]);

  await stop.promise;
  // A config change is no longer this run's business: the developer asked it to stop, and a restart
  // would start again the server they stopped.
  stopWatching();
  stopWatchingObjects();
  server.close();
  // A keep-alive connection would otherwise hold the close open for as long as a browser felt like.
  server.closeAllConnections();
  // Both start together because this shutdown has a deadline outside it: the supervisor kills a
  // child two seconds after it signals one, and a `SIGKILL` runs
  // no exit hook, so a runtime still up at that point is a runtime nothing reaps. Nothing is left to
  // read storage by now — the port is closed and the connections with it.
  await closeDevResources(async () => {
    await closeWebSocketDev();
    await local.dispose();
  }, closeApp);
  // Next.js's dev bundler keeps handles of its own, so this process would not end on its own. What
  // was asked for is over.
  localAuth[Symbol.dispose]();
  process.exit(0);
}
