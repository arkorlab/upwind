/**
 * Development servers, local or not: something is started in a worktree, and it answers on a port of
 * this machine. For `next dev` that something is the server. For a remote session it is the command
 * that opens it (`--server-command`), and what this machine spends is what that command spends.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

export interface ServerSpec {
  readonly directory: string;
  readonly port: number;
  /** Which agent's it is: `{id}` of a command. */
  readonly id: number;
  /** A program and its arguments, or a line for the shell. */
  readonly command: readonly string[] | string;
  readonly env: Readonly<Record<string, string>>;
  readonly log: string;
  /** A memory cgroup to run in (`memoryGroup`), if there is one. */
  readonly group: string | null;
}

function withPlaces(text: string, { directory, port, id }: ServerSpec): string {
  return text
    .replaceAll('{port}', String(port))
    .replaceAll('{dir}', directory)
    .replaceAll('{id}', String(id));
}

/** Runs a command as the leader of a process group, in a memory cgroup where one is given. */
export function start(spec: ServerSpec): ChildProcess {
  const command =
    typeof spec.command === 'string'
      ? ['sh', '-c', `exec ${withPlaces(spec.command, spec)}`]
      : spec.command.map((each) => withPlaces(each, spec));
  const grouped =
    spec.group === null
      ? command
      : ['sh', '-c', 'echo $$ > "$0/cgroup.procs" && exec "$@"', spec.group, ...command];
  const [program = '', ...args] = grouped;
  const log = openSync(spec.log, 'a');
  const child = spawn(program, args, {
    cwd: spec.directory,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...spec.env },
    stdio: ['ignore', log, log],
    detached: true,
  });
  child.on('error', () => undefined); // Seen as an exit by whoever waits for it.
  return child;
}

export async function stop(child: ChildProcess, graceMs = 5000): Promise<void> {
  if (child.pid === undefined) return;
  const signal = (name: NodeJS.Signals): void => {
    try {
      process.kill(-(child.pid ?? 0), name);
    } catch {
      // Nothing of the group is left.
    }
  };
  if (child.exitCode === null && child.signalCode === null) {
    const ended = new Promise((resolve) => child.once('exit', resolve));
    signal('SIGTERM');
    await Promise.race([ended, sleep(graceMs, undefined, { ref: false })]);
  }
  signal('SIGKILL');
}

/** Waits until the server answers anything at all. Asking for a page would have it compiled. */
export async function untilAnswering(
  origin: string,
  child: ChildProcess,
  timeoutMs: number,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`the server ended before it answered (${child.exitCode ?? child.signalCode})`);
    }
    try {
      const response = await fetch(`${origin}/_next/static/not-a-file`, {
        signal: AbortSignal.timeout(2000),
      });
      await response.arrayBuffer();
      // A proxy that has no server behind it yet says one of these.
      if (![502, 503, 504].includes(response.status)) return;
    } catch {
      // Not listening yet.
    }
    await sleep(25);
  }
  throw new Error(`nothing answered at ${origin} within ${timeoutMs} ms`);
}

const V1 = '/sys/fs/cgroup/memory';

/**
 * A memory cgroup that holds everything the servers start, to see how a machine with less memory
 * does. It needs Linux and root. What the kernel kills in it is counted (`killsIn`), and the rest of
 * the machine is left alone.
 */
export function memoryGroup(name: string, limitMib: number): string {
  const v1 = existsSync(V1);
  const group = path.join(v1 ? V1 : '/sys/fs/cgroup', name);
  const limit = String(limitMib * 2 ** 20);
  mkdirSync(group, { recursive: true });
  writeFileSync(path.join(group, v1 ? 'memory.limit_in_bytes' : 'memory.max'), limit);
  return group;
}

export function killsIn(group: string): number {
  const file = ['memory.events', 'memory.oom_control']
    .map((name) => path.join(group, name))
    .find((each) => existsSync(each));
  if (file === undefined) return 0;
  return Number(/^oom_kill (\d+)/mu.exec(readFileSync(file, 'utf8'))?.[1] ?? 0);
}

/** Removes the group once everything in it has ended. The kernel refuses one that is in use. */
export function removeGroup(group: string): void {
  rmdirSync(group);
}
