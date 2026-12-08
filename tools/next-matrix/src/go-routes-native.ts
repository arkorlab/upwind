import path from 'node:path';

import { run } from './command.ts';
import { withNextServer } from './next-server.ts';

const BUILD_MS = 180_000;

/** Build without an adapter: Next.js uses a different Go entrypoint under `next start`. */
export async function withNativeGoApp(
  project: string,
  check: (origin: URL) => Promise<void>,
): Promise<void> {
  const next = path.join(project, 'node_modules/next/dist/bin/next');
  const env = { UPWIND_GO_ORACLE: '1', NEXT_ADAPTER_PATH: '', NEXT_TELEMETRY_DISABLED: '1' };
  await run(process.execPath, [next, 'build'], project, { env, timeout: BUILD_MS });
  await withNextServer(project, ['start'], env, check);
}
