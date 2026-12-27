// Standalone local control. Run in a *fresh copy* of the built cache-components/opennext app.
// No wrangler deploy, no credentials, no fixture changes, one shell tag only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const [host = '127.0.0.1', duration = '120', readySeconds = '180', initialSeconds = '30'] =
  process.argv.slice(2);
assert(['localhost', '127.0.0.1'].includes(host));
assert(!existsSync('.wrangler/state'), 'Provide a clean local state directory');
const html = readFileSync('.next/server/app/index.html', 'utf8');
const entry = (body, key) =>
  new RegExp('data-bench="cached-' + key + '" data-id="([^"]+)"').exec(body)?.[1];
const seed = entry(html, 'shell');
assert(seed);
const log = (value) => process.stdout.write(JSON.stringify(value) + '\n');
async function openPort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close();
  await once(server, 'close');
  return port;
}
const port = await openPort();
const inspector = await openPort();
assert.notEqual(port, inspector);
const child = spawn(
  'node_modules/.bin/opennextjs-cloudflare',
  ['preview', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspector)],
  {
    stdio: ['ignore', 2, 2],
    detached: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CI: '1',
      NEXT_TELEMETRY_DISABLED: '1',
      WRANGLER_SEND_METRICS: 'false',
      CLOUDFLARE_CF_FETCH_ENABLED: 'false',
      DO_NOT_TRACK: '1',
    },
  },
);
function stop() {
  if (child.pid && child.exitCode === null) process.kill(-child.pid, 'SIGTERM');
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
async function send(path = '/', seconds = 30) {
  const post = path !== '/';
  const request = http.request({
    host: '127.0.0.1',
    port,
    path,
    agent: false,
    signal: AbortSignal.timeout(Number(seconds) * 1000),
    method: post ? 'POST' : 'GET',
    headers: {
      host: host + ':' + port,
      accept: post ? '*/*' : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'sec-fetch-dest': post ? 'empty' : 'document',
      'sec-fetch-mode': post ? 'cors' : 'navigate',
      'sec-fetch-site': post ? 'same-origin' : 'none',
      'accept-encoding': 'identity',
      'user-agent': 'Mozilla/5.0 (compatible; build-comparison-probe)',
    },
  });
  const pending = once(request, 'response');
  request.end();
  const [response] = await pending;
  let body = '';
  response.setEncoding('utf8');
  for await (const chunk of response) body += chunk;
  assert(response.complete);
  assert.equal(response.statusCode, 200);
  if (post) {
    assert.equal(JSON.parse(body).revalidated, true);
    return;
  }
  assert(body.includes('</html>'));
  const shell = entry(body, 'shell');
  const runtime = entry(body, 'runtime');
  assert(shell && runtime);
  return {
    shell,
    runtime,
    cache: response.headers['x-nextjs-cache'],
    bytes: Buffer.byteLength(body),
  };
}
try {
  let initial;
  const start = performance.now();
  for (;;) {
    try {
      initial = await send('/', initialSeconds);
      break;
    } catch (error) {
      if (
        error.code !== 'ECONNREFUSED' ||
        child.exitCode !== null ||
        performance.now() - start > Number(readySeconds) * 1000
      )
        throw error;
      await sleep(500);
    }
  }
  log({ host, seed, matchesBuildHtml: initial.shell === seed, initial });
  await send('/api/revalidate?tag=bench-shell');
  const accepted = performance.now();
  let updated = false;
  while (performance.now() - accepted < Number(duration) * 1000) {
    const next = await send();
    updated = next.shell !== initial.shell;
    log({
      elapsedMs: Math.round(performance.now() - accepted),
      ...next,
      updated,
      runtimeUnchanged: next.runtime === initial.runtime,
    });
    if (updated) break;
    await sleep(250);
  }
  log({ observedChange: updated });
} finally {
  stop();
}
