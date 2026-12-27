// Replay probes against an existing unmodified OpenNext build under a longer readiness budget.
// An optional historical harness directory selects that checkout's launcher and probes.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = resolve(process.argv[2]);
const logFile = resolve(process.argv[3]);
const src = process.argv[4]
  ? pathToFileURL(resolve(process.argv[4], 'src') + '/')
  : new URL('../../../build-comparison/src/', import.meta.url);
const moduleAt = (file) => import(new URL(file + '.ts', src));
const { freePort, startServer } = await moduleAt('lib/server');
const { commandEnv, resolveCommand, readEditToken, readyTemporaryDir, fixtureDir } =
  await moduleAt('lib/workspace');
const { runProbes } = await moduleAt('probes/index');
const { WIRE_MARKERS } = await moduleAt('probes/cache-components');
const { opennext } = await moduleAt('targets/opennext');

assert(!existsSync(resolve(dir, '.wrangler/state')), 'Use a fresh copy');
assert(!existsSync(logFile));
const port = await freePort();
const serve = opennext.serve(port, await freePort());
await readyTemporaryDir(dir, { empty: false });
const server = await startServer({
  command: resolveCommand(dir, serve.command),
  cwd: dir,
  env: { ...commandEnv(dir), ...serve.env },
  port,
  logFile,
  navigationMarkers: WIRE_MARKERS,
  readyPath: '/',
  readyLog: serve.readyLog,
  readyTimeoutMs: 600_000,
});
if ('failure' in server) {
  console.log(JSON.stringify(server));
  process.exitCode = 1;
} else
  try {
    const fixture = 'cache-components';
    const report = await runProbes(fixture, {
      baseUrl: server.baseUrl,
      initialResponse: server.initialResponse,
      serverStartedAtMs: server.startedAtMs,
      editToken: await readEditToken(dir),
      fixtureDir: fixtureDir(fixture),
      browser: true,
    });
    console.log(
      JSON.stringify({ readyMs: server.readyMs, warmup: server.warmup, ...report }, null, 2),
    );
  } finally {
    await server.stop();
  }
