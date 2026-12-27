/**
 * What trees of processes hold and have used, and what the whole machine does meanwhile.
 *
 * Run by itself, it samples the trees whose command line matches, as lines of JSON, until it is
 * stopped. That is how a remote machine is measured, through whatever connection reaches it:
 *
 *     ssh <host> node resources.ts --match 'next-server|next dev' --interval 1000
 *
 * On Linux, from `/proc`: the proportional set size, so that memory two processes share is counted
 * once, beside the resident set size, which counts it for each. Elsewhere, from `ps`: resident only.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const MIB = 2 ** 20;
/** `sysconf(_SC_CLK_TCK)`, which is 100 on every Linux that Node.js runs on. */
const TICKS_PER_SECOND = 100;

interface Process {
  readonly pid: number;
  readonly parent: number;
  readonly rssMib: number;
  readonly cpuSeconds: number;
  /** With the pid, one process: pids are used again. */
  readonly started: string;
}

export interface TreeUsage {
  readonly processes: number;
  readonly rssMib: number;
  /** Null where the system does not say, as on macOS. */
  readonly pssMib: number | null;
  /** Since the sampler first saw the tree, with the processes of it that have ended. */
  readonly cpuSeconds: number;
}

export interface MachineUsage {
  readonly availableMib: number;
  readonly totalMib: number;
  /** Of all processors, since the machine started. Null where the system does not say. */
  readonly busySeconds: number | null;
  readonly cpus: number;
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null; // A process that ended while it was being looked at.
  }
}

function linuxProcesses(): Process[] {
  const processes: Process[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/u.test(name)) continue;
    const stat = readText(`/proc/${name}/stat`);
    if (stat === null) continue;
    // The command is in parentheses and may hold spaces and parentheses of its own.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    processes.push({
      pid: Number(name),
      parent: Number(fields[1]),
      cpuSeconds: (Number(fields[11]) + Number(fields[12])) / TICKS_PER_SECOND,
      started: fields[19] ?? '',
      rssMib: (Number(fields[21]) * 4096) / MIB,
    });
  }
  return processes;
}

/** `[[days-]hours:]minutes:seconds`, as `ps` writes the time a process has used. */
export function secondsOf(time: string): number {
  const [clock = '', days = '0'] = time.split('-').toReversed();
  return (
    Number(days) * 86_400 + clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  );
}

function psProcesses(): Process[] {
  const table = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,time='], { encoding: 'utf8' });
  return table
    .trim()
    .split('\n')
    .map((line) => {
      const [pid, parent, rss, time = '0'] = line.trim().split(/\s+/u);
      return {
        pid: Number(pid),
        parent: Number(parent),
        rssMib: Number(rss) / 1024,
        cpuSeconds: secondsOf(time),
        started: '',
      };
    });
}

const onLinux = process.platform === 'linux';

function proportionalMib(pid: number): number {
  const rollup = readText(`/proc/${pid}/smaps_rollup`);
  return Number(/^Pss:\s+(\d+)/mu.exec(rollup ?? '')?.[1] ?? 0) / 1024;
}

export function machineUsage(): MachineUsage {
  const cpus = os.cpus().length;
  if (!onLinux) {
    return { availableMib: os.freemem() / MIB, totalMib: os.totalmem() / MIB, busySeconds: null, cpus };
  }
  const available = /^MemAvailable:\s+(\d+)/mu.exec(readText('/proc/meminfo') ?? '')?.[1];
  // user nice system idle iowait irq softirq steal: idle and iowait are time nothing ran in.
  const ticks = (readText('/proc/stat') ?? '').split('\n')[0]?.split(/\s+/u).slice(1, 9).map(Number);
  const busy = (ticks ?? []).filter((_, at) => at !== 3 && at !== 4);
  return {
    availableMib: Number(available) / 1024,
    totalMib: os.totalmem() / MIB,
    busySeconds: busy.reduce((sum, each) => sum + each, 0) / TICKS_PER_SECOND,
    cpus,
  };
}

/** Follows named trees of processes, each from the process at its root. */
export class Sampler {
  readonly #roots = new Map<string, Set<number>>();
  readonly #cpu = new Map<string, Map<string, number>>();

  follow(name: string, pid: number): void {
    const roots = this.#roots.get(name) ?? new Set();
    roots.add(pid);
    this.#roots.set(name, roots);
  }

  unfollow(name: string): void {
    this.#roots.delete(name);
  }

  sample(): Record<string, TreeUsage> {
    const processes = onLinux ? linuxProcesses() : psProcesses();
    const children = Map.groupBy(processes, (each) => each.parent);
    const byPid = new Map(processes.map((each) => [each.pid, each]));
    const usage: Record<string, TreeUsage> = {};
    for (const [name, roots] of this.#roots) {
      const tree = new Set<Process>();
      const queue = [...roots].flatMap((pid) => byPid.get(pid) ?? []);
      for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
        if (tree.has(next)) continue;
        tree.add(next);
        queue.push(...(children.get(next.pid) ?? []));
      }
      const cpu = this.#cpu.get(name) ?? new Map<string, number>();
      this.#cpu.set(name, cpu);
      let rssMib = 0;
      let pssMib = 0;
      for (const each of tree) {
        rssMib += each.rssMib;
        if (onLinux) pssMib += proportionalMib(each.pid);
        cpu.set(`${each.pid} ${each.started}`, each.cpuSeconds);
      }
      usage[name] = {
        processes: tree.size,
        rssMib: Math.round(rssMib),
        pssMib: onLinux ? Math.round(pssMib) : null,
        cpuSeconds: +[...cpu.values()].reduce((sum, each) => sum + each, 0).toFixed(2),
      };
    }
    return usage;
  }
}

/** The processes a pattern matches that no other match is an ancestor of. */
function matching(pattern: RegExp): number[] {
  const table = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' });
  const found = new Map<number, number>();
  for (const line of table.split('\n')) {
    const [, pid, parent, command = ''] = /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line) ?? [];
    if (Number(pid) !== process.pid && !command.includes('--match') && pattern.test(command)) {
      found.set(Number(pid), Number(parent));
    }
  }
  return [...found].filter(([, parent]) => !found.has(parent)).map(([pid]) => pid);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { match: { type: 'string' }, interval: { type: 'string', default: '1000' } },
  });
  if (values.match === undefined) throw new Error('--match takes a pattern of command lines');
  const pattern = new RegExp(values.match, 'u');
  const sampler = new Sampler();
  setInterval(() => {
    for (const pid of matching(pattern)) sampler.follow('remote', pid);
    const at = performance.timeOrigin + performance.now();
    console.log(JSON.stringify({ at, machine: machineUsage(), trees: sampler.sample() }));
  }, Number(values.interval));
}
