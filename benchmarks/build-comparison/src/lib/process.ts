/**
 * Runs one command to its end and measures it: wall time, and the memory of everything it started.
 *
 * A build is a tree of processes — the CLI, the bundler's workers, the prerender workers — and the
 * number that decides whether it fits in a CI container is what the whole tree holds at once. So
 * the command is started as the leader of a session of its own, and every process in that session
 * is sampled: `peakTreeRssBytes` is the largest sum of resident set sizes seen in one sample.
 * `maxProcessRssBytes` is the kernel's own high-water mark (`VmHWM`) of the largest single process.
 * It holds what a process reached between two samples, but is gone with the process: what one grew
 * by after its last sample, up to `SAMPLE_INTERVAL_MS` before it ended, is in neither number.
 */
import { spawn } from 'node:child_process';
import { closeSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const SAMPLE_INTERVAL_MS = 25;
/** How often the processes already ruled out are looked at again, since a pid can be reused. */
const FORGET_INTERVAL_MS = 2000;
const KILL_GRACE_MS = 5000;
const KIB = 1024;

export interface CommandSpec {
  readonly command: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Both output streams are written here, as the command wrote them. */
  readonly logFile: string;
  readonly timeoutMs: number;
}

export interface CommandResult {
  readonly command: readonly string[];
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  /** By the monotonic clock. */
  readonly wallMs: number;
  /** By the wall clock, for matching against timestamps the command itself wrote. */
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly peakTreeRssBytes: number;
  readonly maxProcessRssBytes: number;
  readonly samples: number;
  /** Processes of the command's session still alive when it exited; they are killed. */
  readonly leftoverProcesses: number;
  readonly spawnError: string | undefined;
}

interface ProcessMemory {
  readonly rssBytes: number;
  readonly hwmBytes: number;
}

interface ProcessState {
  readonly session: number;
  /** Ended, and kept in the table until whatever adopted it asks how: it runs nothing. */
  readonly isZombie: boolean;
}

/** What the process table says of a process, or nothing when it is gone. */
function stateOf(pid: number): ProcessState | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'latin1');
    // The command name is in parentheses and may itself hold spaces and parentheses, so the fields
    // are counted from the last one that closes it: state, ppid, pgrp, session.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { session: Number(fields[3]), isZombie: fields[0] === 'Z' };
  } catch {
    return undefined;
  }
}

function memoryOf(pid: number): ProcessMemory | undefined {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'latin1');
    const rss = /^VmRSS:\s+(\d+) kB$/mu.exec(status)?.[1];
    const hwm = /^VmHWM:\s+(\d+) kB$/mu.exec(status)?.[1];
    if (rss === undefined || hwm === undefined) {
      // A kernel thread or a process that is exiting has no address space to report.
      return undefined;
    }
    return { rssBytes: Number(rss) * KIB, hwmBytes: Number(hwm) * KIB };
  } catch {
    return undefined;
  }
}

function numericEntries(): number[] {
  const pids: number[] = [];
  for (const entry of readdirSync('/proc')) {
    const first = entry.codePointAt(0) ?? 0;
    if (first >= 48 && first <= 57) {
      pids.push(Number(entry));
    }
  }
  return pids;
}

/** Every live process in the session, found without reading the whole process table each time. */
export class SessionWatcher {
  readonly #session: number;
  readonly #members = new Set<number>();
  #strangers = new Set<number>();
  #forgotAt = performance.now();

  constructor(session: number) {
    this.#session = session;
  }

  pids(): number[] {
    if (performance.now() - this.#forgotAt > FORGET_INTERVAL_MS) {
      this.#strangers = new Set();
      this.#forgotAt = performance.now();
    }
    const live = new Set(numericEntries());
    for (const pid of this.#members) {
      if (!live.has(pid)) {
        this.#members.delete(pid);
      }
    }
    for (const pid of live) {
      if (this.#members.has(pid) || this.#strangers.has(pid)) {
        continue;
      }
      if (stateOf(pid)?.session === this.#session) {
        this.#members.add(pid);
      } else {
        this.#strangers.add(pid);
      }
    }
    return [...this.#members];
  }

  /**
   * The ones still running. In a container whose first process reaps nothing, a process that was
   * killed stays in the table for good, and waiting for it to leave would never end.
   */
  running(): number[] {
    return this.pids().filter((pid) => stateOf(pid)?.isZombie === false);
  }
}

/** Sessions this process started and has not yet seen end, for a caller that must stop early. */
export const activeSessions = new Set<number>();

/**
 * Set once this process was asked to stop. What is running is then ended, which its caller takes for
 * a command that finished and goes on to the next: nothing may be started for it after that.
 */
export const interruption = { requested: false };

/** For whatever would start something after that: this process exits before it is answered. */
export function unlessInterrupted<T>(start: () => Promise<T>): Promise<T> {
  return interruption.requested
    ? new Promise<T>(() => {
        // Never settled.
      })
    : start();
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/** On an interrupt: end what this process started, start nothing more, and exit as interrupted. */
export function stopOnSignals(): void {
  const stop = (): void => {
    interruption.requested = true;
    process.stderr.write('\ninterrupted: stopping what was started\n');
    void Promise.all([...activeSessions].map((session) => endSession(session))).then(() => {
      process.exit(130);
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Ends every process of a session: asked first, then killed. A process that left the leader's
 * process group is still in its session, so each is signalled by its own pid as well.
 */
export async function endSession(session: number): Promise<number> {
  try {
    return await ended(session);
  } finally {
    // Only now: an interrupt while it was being ended has to see it through, not exit beside it.
    activeSessions.delete(session);
  }
}

async function ended(session: number): Promise<number> {
  const watcher = new SessionWatcher(session);
  const initial = watcher.running();
  if (initial.length === 0) {
    return 0;
  }
  const signalAll = (signal: NodeJS.Signals): void => {
    signalGroup(session, signal);
    for (const pid of watcher.running()) {
      try {
        process.kill(pid, signal);
      } catch {
        // Gone between the listing and the signal.
      }
    }
  };
  signalAll('SIGTERM');
  const deadline = performance.now() + KILL_GRACE_MS;
  while (performance.now() < deadline && watcher.running().length > 0) {
    await sleep(50);
  }
  if (watcher.running().length > 0) {
    signalAll('SIGKILL');
    while (watcher.running().length > 0) {
      await sleep(50);
    }
  }
  return initial.length;
}

export function runMeasured(spec: CommandSpec): Promise<CommandResult> {
  return unlessInterrupted(() => measured(spec));
}

function measured(spec: CommandSpec): Promise<CommandResult> {
  return new Promise((resolve) => {
    const [file, ...args] = spec.command;
    if (file === undefined) {
      throw new Error('a command needs a program to run');
    }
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

    let peakTreeRssBytes = 0;
    let maxProcessRssBytes = 0;
    let samples = 0;
    let timedOut = false;
    let spawnError: string | undefined;
    let watcher: SessionWatcher | undefined;

    const sample = (): void => {
      if (watcher === undefined) {
        return;
      }
      let tree = 0;
      for (const pid of watcher.pids()) {
        const memory = memoryOf(pid);
        if (memory !== undefined) {
          tree += memory.rssBytes;
          maxProcessRssBytes = Math.max(maxProcessRssBytes, memory.hwmBytes);
        }
      }
      peakTreeRssBytes = Math.max(peakTreeRssBytes, tree);
      samples += 1;
    };

    const { pid } = child;
    if (pid !== undefined) {
      watcher = new SessionWatcher(pid);
      activeSessions.add(pid);
    }
    sample();
    const sampler = setInterval(sample, SAMPLE_INTERVAL_MS);
    const timer = setTimeout(() => {
      timedOut = true;
      if (pid !== undefined) {
        void endSession(pid);
      }
    }, spec.timeoutMs);

    let wallMs: number | undefined;
    let settled = false;
    const settle = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      wallMs ??= performance.now() - started;
      clearInterval(sampler);
      clearTimeout(timer);
      const measuredMs = wallMs;
      const finish = (leftoverProcesses: number): void => {
        resolve({
          command: spec.command,
          exitCode,
          signal,
          timedOut,
          wallMs: measuredMs,
          startedAtMs,
          endedAtMs: startedAtMs + measuredMs,
          // A process tree is never smaller than its largest member was at its own peak.
          peakTreeRssBytes: Math.max(peakTreeRssBytes, maxProcessRssBytes),
          maxProcessRssBytes,
          samples,
          leftoverProcesses,
          spawnError,
        });
      };
      if (pid === undefined) {
        finish(0);
      } else {
        void endSession(pid).then(finish);
      }
    };
    child.on('error', (error) => {
      spawnError = error.message;
      if (pid === undefined) {
        settle(null, null);
      }
    });
    // The clock stops when the command itself exits, not when whatever it left behind does.
    child.on('exit', () => {
      wallMs = performance.now() - started;
      sample();
    });
    child.on('close', settle);
  });
}

/** Whether a measured command ended the way a successful one does. */
export function commandFailure(result: CommandResult): string | undefined {
  if (result.spawnError !== undefined) {
    return `could not start: ${result.spawnError}`;
  }
  if (result.timedOut) {
    return `timed out after ${Math.round(result.wallMs)} ms`;
  }
  if (result.signal !== null) {
    return `ended by ${result.signal}`;
  }
  if (result.exitCode !== 0) {
    return `exited with code ${result.exitCode}`;
  }
  return undefined;
}
