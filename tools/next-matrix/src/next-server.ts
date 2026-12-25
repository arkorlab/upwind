import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';

const STARTUP_MS = 180_000;
const SHUTDOWN_MS = 5000;

/** A server of its own process, which prints the address it is bound to once it serves. */
export interface ServerCommand {
  /** What Node.js runs: the script and what follows it. */
  readonly args: readonly [script: string, ...rest: string[]];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** The line it prints, its first group the address. */
  readonly listening: RegExp;
}

/** Run a server for as long as `check` takes, and wait for its actual bound address. */
export async function withServer(
  command: ServerCommand,
  check: (origin: URL) => Promise<void>,
): Promise<void> {
  const { args, cwd, env, listening } = command;
  const said = args.join(' ');
  const server = spawn(process.execPath, [...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: server.stdout });
  try {
    const origin = await Promise.race([
      (async (): Promise<URL> => {
        for await (const line of lines) {
          const local = listening.exec(line)?.[1];
          if (local !== undefined) return new URL(local);
        }
        throw new Error(`${said} exited before reporting its local address`);
      })(),
      (async (): Promise<never> => {
        await once(AbortSignal.timeout(STARTUP_MS), 'abort');
        throw new Error(`${said} did not report a local address`);
      })(),
    ]);
    // Read on, and to nowhere: a pipe nobody empties stops the server that writes into it.
    server.stdout.resume();
    await check(origin);
  } finally {
    lines.close();
    if (server.exitCode === null && server.signalCode === null) {
      const exit = once(server, 'close');
      server.kill();
      const timer = setTimeout(() => {
        server.kill('SIGKILL');
      }, SHUTDOWN_MS);
      try {
        await exit;
      } finally {
        clearTimeout(timer);
      }
    }
  }
}

/** The project's own Next.js, on the address named and a port of its own. */
export function nextServer(
  project: string,
  args: readonly ['dev' | 'start', ...string[]],
  env: Readonly<Record<string, string>>,
  hostname = '127.0.0.1',
): ServerCommand {
  const next = path.join(project, 'node_modules/next/dist/bin/next');
  return {
    args: [next, ...args, '--hostname', hostname, '--port', '0'],
    cwd: project,
    env,
    listening: /Local:\s+(http:\/\/\S+)/u,
  };
}

/** Run the project's own Next.js for as long as `check` takes. */
export async function withNextServer(
  project: string,
  args: readonly ['dev' | 'start', ...string[]],
  env: Readonly<Record<string, string>>,
  check: (origin: URL) => Promise<void>,
): Promise<void> {
  await withServer(nextServer(project, args, env), check);
}
