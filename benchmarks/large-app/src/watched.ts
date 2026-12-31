/**
 * Runs one build to its end and watches it: what each process of it held, in which of the build's
 * phases, and how much JavaScript the adapter had written, kept as it goes along so that a build
 * that dies leaves what was seen of it.
 *
 * Memory is read from `/proc`. `rssBytes` is the sum of every process's resident set, which counts
 * the pages of a file two processes have mapped twice; `anonBytes` is their anonymous memory, which
 * no two share, in memory or swapped out. A heap, a native allocation and an `ArrayBuffer` are all
 * anonymous memory. `heldBytes` is that and the most any of them has mapped of files, which are the
 * same for nearly all of them, Node.js and Next.js's compiler: what the build needs of a machine,
 * and what `upwind build` says it held.
 *
 * Processor time is the kernel's own account of every process that was waited for, exact to 10 ms.
 * That of a phase is what each process had used when it was last seen, up to a sample before.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

import {
  activeSessions,
  endSession,
  SessionWatcher,
} from '../../build-comparison/src/lib/process.ts';

const SAMPLE_INTERVAL_MS = 50;
const KIB = 1024;
/** `/proc` counts processor time in hundredths of a second, on every Linux Node.js runs on. */
const MS_PER_TICK = 10;

/** The build's phases, each from the line that says it began. */
const PHASES = [
  { name: 'pages', begins: /Compiled successfully in |Finished TypeScript|Collecting page data/u },
  { name: 'adapter', begins: /Running onBuildComplete from /u },
] as const;
export type Phase = 'compile' | (typeof PHASES)[number]['name'];

interface ProcessMemory {
  readonly parent: number;
  readonly rssBytes: number;
  readonly anonBytes: number;
  readonly fileBytes: number;
  readonly hwmBytes: number;
}

export interface Peak {
  readonly rssBytes: number;
  readonly anonBytes: number;
  /** Left out by a harness that did not count it yet. */
  readonly heldBytes?: number | undefined;
  /** The most one process of the build held, by the kernel's own high-water mark. */
  readonly processRssBytes: number;
}

export interface WatchedRun {
  readonly command: readonly string[];
  readonly exitCode: number | null;
  readonly signal: string | null;
  /** Why this ended the build before it ended itself, if it did. */
  readonly stopped: 'memory-safeguard' | 'time-limit' | undefined;
  readonly wallMs: number;
  /** How long each phase took, as far as the build came. */
  readonly phaseMs: Readonly<Partial<Record<Phase, number>>>;
  /** The processor time of every process of the build together, and how much of it in each phase. */
  readonly cpuMs: number;
  readonly phaseCpuMs: Readonly<Partial<Record<Phase, number>>>;
  readonly peak: Peak;
  readonly phasePeak: Readonly<Partial<Record<Phase, Peak>>>;
  /** The JavaScript the adapter bundled, by file, at the largest each was seen. */
  readonly bundledBytes: Readonly<Record<string, number>>;
  readonly samples: number;
}

export interface WatchedCommand {
  readonly command: readonly string[];
  readonly appDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly logFile: string;
  /** One JSON line for every sample and every phase. */
  readonly samplesFile: string;
  readonly timeoutMs: number;
  /** The build is ended where its processes hold more than this between them. */
  readonly stopAboveBytes: number;
}

function memoryOf(pid: number): ProcessMemory | undefined {
  let status: string;
  try {
    status = readFileSync(`/proc/${pid}/status`, 'latin1');
  } catch {
    return undefined;
  }
  const number = (field: string): number => {
    const at = status.indexOf(`\n${field}:`);
    return at === -1 ? 0 : Number.parseInt(status.slice(at + field.length + 2), 10);
  };
  const bytes = (field: string): number => number(field) * KIB;
  return {
    parent: number('PPid'),
    rssBytes: bytes('VmRSS'),
    anonBytes: bytes('RssAnon') + bytes('RssShmem') + bytes('VmSwap'),
    fileBytes: bytes('RssFile'),
    hwmBytes: bytes('VmHWM'),
  };
}

/** The processor time a process has used, and the children it has waited for, with theirs. */
function cpuOf(pid: number | 'self'): { own: number; children: number } | undefined {
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, 'latin1');
  } catch {
    return undefined;
  }
  // From the last parenthesis on: the command's name, before it, may hold spaces. The fields after
  // it that count are `utime`, `stime`, `cutime` and `cstime`.
  const [user = 0, system = 0, childUser = 0, childSystem = 0] = stat
    .slice(stat.lastIndexOf(')') + 2)
    .split(' ')
    .slice(11, 15)
    .map(Number);
  return { own: (user + system) * MS_PER_TICK, children: (childUser + childSystem) * MS_PER_TICK };
}

function commandLineOf(pid: number): string | undefined {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'latin1');
  } catch {
    return undefined;
  }
}

/**
 * Tells a program from the copy of its parent that a process is until it starts one: a fork of a
 * build that holds 3 GiB has 3 GiB resident as well, for the moment before it runs another program,
 * and all of it is the memory its parent is counted with.
 */
class Programs {
  readonly #started = new Set<number>();

  has(pid: number, parent: number, among: ReadonlySet<number>): boolean {
    if (this.#started.has(pid)) return true;
    if (among.has(parent) && commandLineOf(pid) === commandLineOf(parent)) return false;
    this.#started.add(pid);
    return true;
  }
}

function larger(peak: Peak | undefined, seen: Peak): Peak {
  if (peak === undefined) return seen;
  return {
    rssBytes: Math.max(peak.rssBytes, seen.rssBytes),
    anonBytes: Math.max(peak.anonBytes, seen.anonBytes),
    heldBytes: Math.max(peak.heldBytes ?? 0, seen.heldBytes ?? 0),
    processRssBytes: Math.max(peak.processRssBytes, seen.processRssBytes),
  };
}

/** The JavaScript in the adapter's working directory, which a failed build leaves there. */
function bundledIn(appDir: string, into: Record<string, number>): void {
  const workDir = path.join(appDir, '.arkor', 'work');
  try {
    for (const name of readdirSync(workDir)) {
      if (!name.endsWith('.cjs') || name.endsWith('-entry.cjs')) continue;
      into[name] = Math.max(into[name] ?? 0, statSync(path.join(workDir, name)).size);
    }
  } catch {
    // Not there yet, or already taken away.
  }
}

export function runWatched(spec: WatchedCommand): Promise<WatchedRun> {
  const [file, ...args] = spec.command;
  if (file === undefined) throw new Error('a build needs a command');
  writeFileSync(spec.logFile, '');
  writeFileSync(spec.samplesFile, '');
  const started = performance.now();
  const cpuBefore = cpuOf('self')?.children ?? 0;
  const child = spawn(file, args, {
    cwd: spec.appDir,
    env: spec.env as NodeJS.ProcessEnv,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { pid } = child;
  const watcher = pid === undefined ? undefined : new SessionWatcher(pid);
  if (pid !== undefined) activeSessions.add(pid);

  let phase: Phase = 'compile';
  let phaseStarted = 0;
  const phaseMs: Partial<Record<Phase, number>> = {};
  const phaseCpuMs: Partial<Record<Phase, number>> = {};
  const phasePeak: Partial<Record<Phase, Peak>> = {};
  /** What each process had used when it was last seen. */
  const cpu = new Map<number, number>();
  let phaseCpuStarted = 0;
  const bundledBytes: Record<string, number> = {};
  let peak: Peak = { rssBytes: 0, anonBytes: 0, heldBytes: 0, processRssBytes: 0 };
  let samples = 0;
  let stopped: WatchedRun['stopped'];
  const programs = new Programs();

  const since = (): number => Math.round(performance.now() - started);
  const record = (line: object): void => {
    appendFileSync(spec.samplesFile, `${JSON.stringify(line)}\n`);
  };
  const leave = (now: number, cpuMs: number): void => {
    phaseMs[phase] = now - phaseStarted;
    phaseCpuMs[phase] = cpuMs - phaseCpuStarted;
    phaseCpuStarted = cpuMs;
  };
  const enter = (next: Phase): void => {
    const now = since();
    leave(
      now,
      [...cpu.values()].reduce((sum, ms) => sum + ms, 0),
    );
    record({ ms: now, ended: phase, began: next });
    phase = next;
    phaseStarted = now;
  };
  const read = (stream: Readable): Promise<void> =>
    new Promise((resolve) => {
      createInterface({ input: stream })
        .on('line', (line) => {
          appendFileSync(spec.logFile, `[${(since() / 1000).toFixed(2)}] ${line}\n`);
          const order = PHASES.findIndex(({ name }) => name === phase);
          const next = PHASES.slice(order + 1).find(({ begins }) => begins.test(line));
          if (next !== undefined) enter(next.name);
        })
        .on('close', resolve);
    });
  const stop = (why: NonNullable<WatchedRun['stopped']>): void => {
    if (stopped !== undefined || pid === undefined) return;
    stopped = why;
    record({ ms: since(), stopped: why });
    void endSession(pid);
  };
  const sample = (): void => {
    const pids = new Set(watcher?.pids());
    const processes = [...pids].flatMap((each) => {
      cpu.set(each, cpuOf(each)?.own ?? cpu.get(each) ?? 0);
      const memory = memoryOf(each);
      if (memory === undefined || memory.rssBytes === 0) return [];
      return programs.has(each, memory.parent, pids) ? [{ pid: each, ...memory }] : [];
    });
    const anonBytes = processes.reduce((sum, each) => sum + each.anonBytes, 0);
    const seen: Peak = {
      rssBytes: processes.reduce((sum, { rssBytes }) => sum + rssBytes, 0),
      anonBytes,
      heldBytes: anonBytes + Math.max(0, ...processes.map(({ fileBytes }) => fileBytes)),
      processRssBytes: Math.max(0, ...processes.map(({ hwmBytes }) => hwmBytes)),
    };
    peak = larger(peak, seen);
    // The high-water mark is the process's own, whichever phase it reached it in: within a phase it
    // is what the largest process held then.
    phasePeak[phase] = larger(phasePeak[phase], {
      ...seen,
      processRssBytes: Math.max(0, ...processes.map(({ rssBytes }) => rssBytes)),
    });
    bundledIn(spec.appDir, bundledBytes);
    samples += 1;
    record({
      ms: since(),
      phase,
      rss: seen.rssBytes,
      anon: seen.anonBytes,
      processes: processes.map((each) => [each.pid, each.rssBytes, each.anonBytes]),
    });
    if (seen.anonBytes > spec.stopAboveBytes) stop('memory-safeguard');
  };

  const sampler = setInterval(sample, SAMPLE_INTERVAL_MS);
  const timer = setTimeout(() => {
    stop('time-limit');
  }, spec.timeoutMs);
  const stopWatching = (): void => {
    clearInterval(sampler);
    clearTimeout(timer);
  };
  const output = Promise.all([read(child.stdout), read(child.stderr)]);
  return new Promise((resolve, reject) => {
    // A command that could not be started has no exit.
    child.on('error', (error) => {
      stopWatching();
      reject(error);
    });
    child.on('exit', (exitCode, signal) => {
      const wallMs = since();
      const cpuMs = (cpuOf('self')?.children ?? 0) - cpuBefore;
      sample();
      stopWatching();
      leave(wallMs, cpuMs);
      void (async () => {
        if (pid !== undefined) await endSession(pid);
        await output;
        resolve({
          command: spec.command,
          exitCode,
          signal,
          stopped,
          wallMs,
          phaseMs,
          cpuMs,
          phaseCpuMs,
          // No build held less than its largest process did.
          peak: { ...peak, rssBytes: Math.max(peak.rssBytes, peak.processRssBytes) },
          phasePeak,
          bundledBytes,
          samples,
        });
      })();
    });
  });
}
