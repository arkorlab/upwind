import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { run } from './command.ts';

const STARTUP_MS = 30_000;
const BUILD_MS = 180_000;
const SHUTDOWN_MS = 5000;

/** Build without an adapter: Next.js uses a different Go entrypoint under `next start`. */
export async function withNativeGoApp(
  project: string,
  check: (origin: URL) => Promise<void>,
): Promise<void> {
  const next = path.join(project, 'node_modules/next/dist/bin/next');
  const env = { UPWIND_GO_ORACLE: '1', NEXT_ADAPTER_PATH: '', NEXT_TELEMETRY_DISABLED: '1' };
  await run(process.execPath, [next, 'build'], project, { env, timeout: BUILD_MS });
  const server = spawn(
    process.execPath,
    [next, 'start', '--hostname', '127.0.0.1', '--port', '0'],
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
        throw new Error('next start exited before reporting its local address');
      })(),
      (async (): Promise<never> => {
        await once(AbortSignal.timeout(STARTUP_MS), 'abort');
        throw new Error('next start did not report a local address');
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
