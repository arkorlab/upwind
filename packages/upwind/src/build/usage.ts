import { readdirSync, readFileSync } from 'node:fs';

/**
 * What a build uses of the machine: the processor time and the memory of this process and of every
 * one it comes to start. That is most of what a build costs, on a CI that is paid by it and on a
 * laptop where four agents build at once, and nothing says it of one.
 *
 * It is read from `/proc`, which only Linux has: anywhere else, how long a build took is all that is
 * said of it. Of the processes, only the build's own are read more than once. A sample takes about a
 * millisecond of processor time, which is one percent of what a small build takes.
 */

const SAMPLE_INTERVAL_MS = 100;
const BYTES_PER_KIB = 1024;
/** `/proc` counts processor time in hundredths of a second, on every Linux Node.js runs on. */
const MS_PER_TICK = 10;
/** Where `/proc/<pid>/stat` has `utime`, `stime`, `cutime` and `cstime`, after the command's name. */
const TIMES = { from: 11, to: 15 } as const;

/** The build's processes together, at one moment. */
export interface Moment {
  /** Since the epoch, which is what Next.js's trace of a build counts from as well. */
  readonly atMs: number;
  /** The processor time they had used by then, with that of the ones that had ended. */
  readonly cpuMs: number;
  /** The memory they held, with the files they had mapped counted once (`memoryOf`). */
  readonly bytes: number;
}

/** What a build used between two moments. */
export interface Used {
  readonly cpuMs: number;
  /** Missing where the time between the two was too short for a sample. */
  readonly peakMemoryBytes?: number | undefined;
}

function textOf(pid: number, file: 'cmdline' | 'stat' | 'status'): string | undefined {
  try {
    return readFileSync(`/proc/${String(pid)}/${file}`, 'latin1');
  } catch {
    // It has ended, or this is another system.
    return undefined;
  }
}

/** The parent of a process, and the processor time it and the children it waited for have used. */
function processOf(pid: number): { readonly parent: number; readonly cpuMs: number } | undefined {
  const stat = textOf(pid, 'stat');
  if (stat === undefined) return undefined;
  // From the last parenthesis on: the command's name, before it, may hold spaces and parentheses.
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  let ticks = 0;
  for (const time of fields.slice(TIMES.from, TIMES.to)) ticks += Number(time);
  return { parent: Number(fields[1]), cpuMs: ticks * MS_PER_TICK };
}

/**
 * The memory resident for a process: its own, and what it reads of files. The files are Node.js
 * itself and Next.js's compiler, the same for nearly every process of a build and in memory once.
 * Added up, they had a build that passed in a container of 1,024 MiB hold 1,173.
 */
function memoryOf(pid: number): { readonly own: number; readonly files: number } {
  const status = textOf(pid, 'status') ?? '';
  const bytesOf = (field: RegExp): number => Number(field.exec(status)?.[1] ?? 0) * BYTES_PER_KIB;
  return {
    own: bytesOf(/^RssAnon:\s+(\d+) kB$/mu) + bytesOf(/^RssShmem:\s+(\d+) kB$/mu),
    files: bytesOf(/^RssFile:\s+(\d+) kB$/mu),
  };
}

/** Watches the build's processes from the moment it is made until it is stopped. */
export class BuildUsage {
  /** One that watches; nothing where the system does not tell of its processes. */
  static watch(): BuildUsage | undefined {
    return processOf(process.pid) === undefined ? undefined : new BuildUsage();
  }

  readonly #moments: Moment[] = [];
  /** Every process there was at the last sample, and whether it is one of the build's. */
  #known: ReadonlyMap<number, boolean> = new Map([[process.pid, true]]);
  /** The build's processes that run a program of their own. */
  readonly #started = new Set([process.pid]);
  readonly #timer: NodeJS.Timeout;

  private constructor() {
    this.#sample();
    this.#timer = setInterval(() => {
      this.#sample();
    }, SAMPLE_INTERVAL_MS);
    this.#timer.unref();
  }

  /** Takes a sample, or none where the system does not answer: the build runs on, and so does this. */
  #sample(): void {
    try {
      this.#moments.push(this.#moment());
    } catch {
      // The next one may be answered.
    }
  }

  #isOwn(pid: number): boolean {
    const known = this.#known.get(pid);
    if (known !== undefined) return known;
    // Up to the first process there is, which in a container may be this one.
    const parent = processOf(pid)?.parent ?? 0;
    return parent > 0 && this.#isOwn(parent);
  }

  #ownProcesses(): number[] {
    const there = readdirSync('/proc')
      .map(Number)
      .filter((pid) => Number.isSafeInteger(pid));
    this.#known = new Map(there.map((pid) => [pid, this.#isOwn(pid)]));
    return there.filter((pid) => this.#known.get(pid) === true);
  }

  /**
   * Whether a process has started a program: until then it is a copy of its parent, whose memory
   * is resident for it as well. A build of 2 GiB that starts a worker would be seen to hold 4.
   */
  #hasStarted(pid: number, parent: number): boolean {
    if (this.#started.has(pid)) return true;
    if (textOf(pid, 'cmdline') === textOf(parent, 'cmdline')) return false;
    this.#started.add(pid);
    return true;
  }

  #moment(): Moment {
    let cpuMs = 0;
    let own = 0;
    let files = 0;
    for (const pid of this.#ownProcesses()) {
      const found = processOf(pid);
      if (found === undefined) continue;
      cpuMs += found.cpuMs;
      if (!this.#hasStarted(pid, found.parent)) continue;
      const memory = memoryOf(pid);
      own += memory.own;
      files = Math.max(files, memory.files);
    }
    return { atMs: Date.now(), cpuMs, bytes: own + files };
  }

  /**
   * Every sample, the last of them taken now: once the build has ended, its time is all in it.
   * Nothing where the system answered none of them, which is not a build that used nothing.
   */
  stop(): readonly Moment[] | undefined {
    clearInterval(this.#timer);
    this.#sample();
    return this.#moments.length === 0 ? undefined : this.#moments;
  }
}

/** The processor time used by a moment, taken as spent evenly between the samples around it. */
function cpuBy(moments: readonly Moment[], atMs: number): number {
  const next = moments.findIndex((moment) => moment.atMs >= atMs);
  const after = moments.at(next);
  if (after === undefined) return 0;
  const before = moments[next - 1];
  // Before the first sample, or after the last.
  if (before === undefined) return after.cpuMs;
  const share = (atMs - before.atMs) / (after.atMs - before.atMs);
  return before.cpuMs + (after.cpuMs - before.cpuMs) * share;
}

/** What the build used from one moment to another, by the samples taken of it. */
export function usedBetween(moments: readonly Moment[], fromMs: number, toMs: number): Used {
  const held = moments
    .filter(({ atMs }) => atMs >= fromMs && atMs <= toMs)
    .map(({ bytes }) => bytes);
  return {
    cpuMs: Math.round(cpuBy(moments, toMs) - cpuBy(moments, fromMs)),
    ...(held.length > 0 && { peakMemoryBytes: Math.max(...held) }),
  };
}
