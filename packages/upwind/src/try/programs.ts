import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';

import type { Environment } from './environment.ts';

/**
 * A program of the run — the install, the build, a check — started in a group of its own, so that a
 * run stopped part way, or one that takes too long, stops everything the program started with it.
 */

export interface Program {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Environment;
  readonly timeoutMs: number;
  /**
   * Whether it is a package manager, which on Windows is a `.cmd` that only a shell starts: its
   * arguments are this program's own words, and never the project's.
   */
  readonly launcher?: boolean | undefined;
  /** Where all it writes is kept. */
  readonly logFile?: string | undefined;
  /** Stops it. */
  readonly signal: AbortSignal;
}

export interface Ended {
  /** What it exited with; nothing where it never started, or was stopped. */
  readonly exitCode: number | undefined;
  /** Why it did not end by itself, where it did not. */
  readonly stopped: 'interrupted' | 'timed-out' | 'unstarted' | undefined;
  readonly ms: number;
  /** What it wrote on stdout, or the first of it where that is more than is kept. */
  readonly stdout: string;
  /** Whether it wrote more than that. */
  readonly truncated: boolean;
  /** The last of what it wrote, on either. */
  readonly tail: string;
}

/** How long a program asked to stop is waited on before it is ended. */
const GRACE_MS = 5000;
/** How much of its stdout is kept: a JSON result, or Git's list of a repository's files. */
const MAX_STDOUT = 64_000_000;
const MAX_TAIL = 200_000;

/** The programs running now. */
const running = new Set<number>();

/** End every program of the run, now: for a run that is not waited for. */
export function endPrograms(): void {
  for (const pid of running) {
    stopGroup(pid, 'SIGKILL');
  }
}

/** Send the program's whole group a signal; on Windows, where there is none, end its whole tree. */
function stopGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) {
    return;
  }
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-pid, signal);
    }
  } catch {
    // Gone already.
  }
}

/** Run the program to its end, or until it is stopped. */
export async function run(program: Program): Promise<Ended> {
  const startedAt = performance.now();
  const windows = process.platform === 'win32';
  const child = spawn(program.command, [...program.args], {
    cwd: program.cwd,
    env: program.env as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: !windows,
    shell: windows && program.launcher === true,
    windowsHide: true,
  });
  if (child.pid !== undefined) {
    running.add(child.pid);
  }
  const log = program.logFile === undefined ? undefined : createWriteStream(program.logFile);
  // A full disk, most likely: the program is ended, and the run stops with that as its reason.
  let unlogged: Error | undefined;
  log?.on('error', (error) => {
    unlogged ??= error;
    stopGroup(child.pid, 'SIGKILL');
  });
  let stdout = '';
  let truncated = false;
  let tail = '';
  const keep = (text: string): void => {
    tail = (tail + text).slice(-MAX_TAIL);
    log?.write(text);
  };
  child.stdout.setEncoding('utf8').on('data', (text: string) => {
    truncated ||= stdout.length + text.length > MAX_STDOUT;
    stdout = truncated ? stdout : stdout + text;
    keep(text);
  });
  child.stderr.setEncoding('utf8').on('data', keep);
  let stopped: Ended['stopped'];
  let ending: NodeJS.Timeout | undefined;
  const stop = (why: 'interrupted' | 'timed-out'): void => {
    stopped ??= why;
    stopGroup(child.pid, 'SIGTERM');
    ending ??= setTimeout(stopGroup, GRACE_MS, child.pid, 'SIGKILL');
  };
  const interrupted = (): void => {
    stop('interrupted');
  };
  const timer = setTimeout(stop, program.timeoutMs, 'timed-out');
  program.signal.addEventListener('abort', interrupted, { once: true });
  if (program.signal.aborted) {
    interrupted();
  }
  if (!windows) {
    // What it left running ends with it: a helper of a build would outlive the copy, and one that
    // holds the program's output would keep it from closing. Windows has no such group, and the tree
    // of a program that has ended is no longer known there: what one leaves running is left.
    child.once('exit', () => {
      stopGroup(child.pid, 'SIGKILL');
    });
  }
  try {
    await once(child, 'close');
  } catch {
    stopped ??= 'unstarted';
  } finally {
    clearTimeout(timer);
    clearTimeout(ending);
    program.signal.removeEventListener('abort', interrupted);
  }
  if (child.pid !== undefined) {
    running.delete(child.pid);
  }
  if (log !== undefined) {
    log.end();
    try {
      await finished(log);
    } catch (error) {
      throw unlogged ?? error;
    }
  }
  return {
    exitCode: stopped === undefined ? (child.exitCode ?? 1) : undefined,
    stopped,
    ms: Math.round(performance.now() - startedAt),
    stdout,
    truncated,
    tail,
  };
}
