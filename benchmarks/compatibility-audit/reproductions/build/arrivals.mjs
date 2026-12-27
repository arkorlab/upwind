// Repeat only the timing probe. No build, cache mutation, revalidation or failed sample removal.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';

import { freePort, startServer } from '../../../build-comparison/src/lib/server.ts';
import { commandEnv, resolveCommand } from '../../../build-comparison/src/lib/workspace.ts';
import {
  probeStaticShellFirst,
  WIRE_MARKERS,
} from '../../../build-comparison/src/probes/cache-components.ts';
import { vinext } from '../../../build-comparison/src/targets/vinext.ts';
const dir = resolve(process.argv[2]);
assert(!existsSync(resolve(dir, '.cloudflare/state')), 'Move aside all prior KV state first');
const port = await freePort();
const serve = vinext.serve(port, await freePort());
const server = await startServer({
  command: resolveCommand(dir, serve.command),
  cwd: dir,
  env: { ...commandEnv(dir), ...serve.env },
  port,
  logFile: resolve(process.argv[3]),
  navigationMarkers: WIRE_MARKERS,
  readyPath: '/',
  readyLog: serve.readyLog,
  readyTimeoutMs: 420_000,
});
if ('failure' in server) throw new Error(server.failure);
try {
  for (let i = 1; i <= 10; i++) {
    const load = loadavg()[0];
    const result = await probeStaticShellFirst({
      baseUrl: server.baseUrl,
      fixtureDir: dir,
      initialResponse: i === 1 ? server.initialResponse : undefined,
    });
    console.log(
      JSON.stringify({
        request: i,
        load,
        ok: result.ok,
        ...result.evidence,
        failures: result.checks.filter((c) => !c.ok),
      }),
    );
  }
} finally {
  await server.stop();
}
