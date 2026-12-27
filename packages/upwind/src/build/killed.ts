import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';

/**
 * Why a build ended that did not end by itself.
 *
 * A build that needs more memory than there is says nothing about it. The system kills one of its
 * processes, and the last line on the screen is about whatever came before: somebody who reads that,
 * and an agent most of all, looks for a mistake in the application, or runs the same build again.
 */

const HELP = 'https://upwind.surf/docs/resources/troubleshooting#the-build-was-killed';
const BYTES_PER_MIB = 1_048_576;

function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    // Another system, or one that shows this process less of itself.
    return undefined;
  }
}

/**
 * The files Linux counts in the processes it killed for want of memory, the nearest to this one
 * first: its own control group, of version 1 or 2, then the whole system. In a container the last is
 * the whole machine's, where a neighbour's end would be taken for the build's. And a container may
 * be told the path its group has outside of it, where there is nothing in here: its own is then the
 * root of those it sees.
 */
function countsOfKills(): string[] {
  const groups = textOf('/proc/self/cgroup') ?? '';
  const files: string[] = [];
  const first = /^\d+:memory:(\S+)$/mu.exec(groups)?.[1];
  if (first !== undefined) {
    for (const group of [first, '']) files.push(`/sys/fs/cgroup/memory${group}/memory.oom_control`);
  }
  const second = /^0::(\S+)$/mu.exec(groups)?.[1];
  if (second !== undefined) {
    for (const group of [second, '']) files.push(`/sys/fs/cgroup${group}/memory.events`);
  }
  return [...files, '/proc/vmstat'];
}

/** How many processes the system has killed here for want of memory; `undefined` where it does not say. */
export function memoryKills(): number | undefined {
  for (const file of countsOfKills()) {
    const count = /^oom_kill (\d+)$/mu.exec(textOf(file) ?? '')?.[1];
    if (count !== undefined) return Number(count);
  }
  return undefined;
}

/** The memory there is for the build and everything beside it: a container's, where it is given less. */
export function memoryHere(): number {
  const given = process.constrainedMemory();
  return given > 0 ? Math.min(given, totalmem()) : totalmem();
}

/**
 * What to say of a build that failed, by the signal that ended it and `memoryKills()` from before it
 * and after; nothing where it had time to say what was wrong itself.
 */
export function whyKilled(
  signal: NodeJS.Signals | null,
  before: number | undefined,
  after: number | undefined,
): string | undefined {
  const here = `${String(Math.round(memoryHere() / BYTES_PER_MIB))} MiB`;
  if (before !== undefined && after !== undefined && after > before) {
    return `upwind: memory ran out during this build, and the system killed one of its processes. There is ${here} here, for the build and all that runs beside it. The same build will most likely end the same way again: see ${HELP}`;
  }
  if (signal === 'SIGKILL') {
    return `upwind: this build was killed (SIGKILL) before it could say why. A container or a CI does that to one that takes more memory than it is given. There is ${here} here: see ${HELP}`;
  }
  return undefined;
}
