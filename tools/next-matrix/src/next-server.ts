import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';

const STARTUP_MS = 180_000;
const SHUTDOWN_MS = 5000;

/** Run the project's own Next.js and wait for its actual bound address. */
export async function withNextServer(
  project: string,
  args: readonly ['dev' | 'start', ...string[]],
  env: Readonly<Record<string, string>>,
  check: (origin: URL) => Promise<void>,
): Promise<void> {
  const next = path.join(project, 'node_modules/next/dist/bin/next');
  const server = spawn(
    process.execPath,
    [next, ...args, '--hostname', '127.0.0.1', '--port', '0'],
    {
      cwd: project,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  const lines = createInterface({ input: server.stdout });
  try {
    const origin = await Promise.race([
      (async (): Promise<URL> => {
        for await (const line of lines) {
          const local = /Local:\s+(http:\/\/127\.0\.0\.1:\d+)/u.exec(line)?.[1];
          if (local !== undefined) return new URL(local);
        }
        throw new Error(`next ${args.join(' ')} exited before reporting its local address`);
      })(),
      (async (): Promise<never> => {
        await once(AbortSignal.timeout(STARTUP_MS), 'abort');
        throw new Error(`next ${args.join(' ')} did not report a local address`);
      })(),
    ]);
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
