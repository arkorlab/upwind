/**
 * Starts a build's local server, waits until it answers, and stops everything it started.
 *
 * `startedAtMs` is read before the process exists: whatever the server later says was rendered
 * before that moment was rendered by the build, which is how a probe tells a prerender from a
 * render on demand.
 */
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { performance } from 'node:perf_hooks';

import { type HttpResult, NAVIGATION, request } from './http.ts';
import { activeSessions, endSession, unlessInterrupted } from './process.ts';

const READY_POLL_MS = 200;
const READY_LOG_POLL_MS = 25;
const READY_REQUEST_TIMEOUT_MS = 20_000;

export interface ServerSpec {
  readonly command: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly port: number;
  readonly logFile: string;
  readonly navigationMarkers?: readonly string[];
  readonly readyPath: string;
  /**
   * A line the server prints once it is ready. Where given, nothing is asked of the server until
   * the log has it: a server may accept connections before it can answer them, and what it says
   * to a request that came too early is not what a visitor would ever be told.
   */
  readonly readyLog: RegExp | undefined;
  readonly readyTimeoutMs: number;
}

export interface RunningServer {
  readonly initialResponse: HttpResult;
  readonly baseUrl: string;
  readonly startedAtMs: number;
  readonly readyMs: number;
  /** What the server answered while it was coming up, before the first complete `200`. */
  readonly warmup: readonly string[];
  stop: () => Promise<void>;
}

export interface ServerFailure {
  readonly failure: string;
  readonly warmup: readonly string[];
}

/** A port nothing is listening on now. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === 'string') {
          reject(new Error('no port was assigned'));
        } else {
          resolve(address.port);
        }
      });
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function startServer(spec: ServerSpec): Promise<RunningServer | ServerFailure> {
  const [file, ...args] = spec.command;
  if (file === undefined) {
    throw new Error('a server needs a program to run');
  }
  await unlessInterrupted(() => Promise.resolve());
  const log = openSync(spec.logFile, 'a');
  const startedAtMs = Date.now();
  const started = performance.now();
  const child = spawn(file, args, {
    cwd: spec.cwd,
    env: spec.env as NodeJS.ProcessEnv,
    detached: true,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  if (child.pid !== undefined) {
    activeSessions.add(child.pid);
  }
  let exited: string | undefined;
  child.on('error', (error) => {
    exited = `could not start: ${error.message}`;
  });
  child.on('exit', (code, signal) => {
    exited = `the server process exited (${signal ?? `code ${code}`}) before it was stopped`;
  });
  const stop = async (): Promise<void> => {
    if (child.pid !== undefined) {
      await endSession(child.pid);
    }
  };

  const baseUrl = `http://127.0.0.1:${spec.port}`;
  const warmup: string[] = [];
  const note = (line: string): void => {
    if (warmup.at(-1) !== line) {
      warmup.push(line);
    }
  };
  if (spec.readyLog !== undefined) {
    while (exited === undefined && performance.now() - started < spec.readyTimeoutMs) {
      if (spec.readyLog.test(readFileSync(spec.logFile, 'utf8'))) {
        break;
      }
      await sleep(READY_LOG_POLL_MS);
    }
  }
  while (performance.now() - started < spec.readyTimeoutMs) {
    if (exited !== undefined) {
      await stop();
      return { failure: exited, warmup };
    }
    // No request is waited for past the time the server has: an answer after it is not in time.
    const leftMs = spec.readyTimeoutMs - (performance.now() - started);
    const response = await request(`${baseUrl}${spec.readyPath}`, {
      ...(spec.navigationMarkers && { headers: NAVIGATION, markers: spec.navigationMarkers }),
      timeoutMs: Math.min(READY_REQUEST_TIMEOUT_MS, Math.max(1, Math.ceil(leftMs))),
    });
    const readyMs = performance.now() - started;
    if (response.status === 200 && response.complete && readyMs <= spec.readyTimeoutMs) {
      return { initialResponse: response, baseUrl, startedAtMs, readyMs, warmup, stop };
    }
    note(
      response.status === undefined ? (response.error ?? 'no answer') : `HTTP ${response.status}`,
    );
    await sleep(READY_POLL_MS);
  }
  await stop();
  return {
    failure: `no complete HTTP 200 from ${spec.readyPath} within ${spec.readyTimeoutMs} ms (last: ${warmup.at(-1) ?? 'nothing'})`,
    warmup,
  };
}
