/** Starting a local server: when it counts as ready, and what happens when it never is. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { freePort, startServer } from '../src/lib/server.ts';

/**
 * A server whose port opens at once and answers 404 until, half a second later, it prints
 * `ready` and answers 200 — the shape of a server that accepts connections before it can serve.
 */
const EARLY_PORT = `
  const http = require('node:http');
  let ready = false;
  http.createServer((request, response) => {
    response.writeHead(ready ? 200 : 404).end(ready ? 'ok' : 'not yet');
  }).listen(Number(process.argv[1]), '127.0.0.1');
  setTimeout(() => { ready = true; console.log('ready'); }, 500);
`;

async function start(script: string, readyLog: RegExp | undefined, readyTimeoutMs = 10_000) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'build-comparison-test-'));
  const port = await freePort();
  const server = await startServer({
    command: [process.execPath, '-e', script, String(port)],
    cwd: directory,
    env: process.env,
    port,
    logFile: path.join(directory, 'serve.log'),
    readyPath: '/',
    readyLog,
    readyTimeoutMs,
  });
  return {
    server,
    async cleanup(): Promise<void> {
      if ('stop' in server) {
        await server.stop();
      }
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test('without a ready line, the early answers are seen and recorded', async () => {
  const { server, cleanup } = await start(EARLY_PORT, undefined);
  try {
    assert.ok('baseUrl' in server);
    assert.ok(server.warmup.includes('HTTP 404'));
  } finally {
    await cleanup();
  }
});

test('with a ready line, nothing is asked of the server before it prints it', async () => {
  const { server, cleanup } = await start(EARLY_PORT, /^ready$/mu);
  try {
    assert.ok('baseUrl' in server);
    assert.deepEqual(server.warmup, []);
    assert.ok(server.readyMs >= 450, `ready after ${server.readyMs} ms`);
  } finally {
    await cleanup();
  }
});

test('a server that exits before it answers is a failure', async () => {
  const { server, cleanup } = await start('process.exit(3);', undefined);
  try {
    assert.ok('failure' in server);
    assert.match(server.failure, /exited/u);
  } finally {
    await cleanup();
  }
});

test('a server that only ever answers 500 is a failure once the time is up', async () => {
  const script = `
    require('node:http').createServer((request, response) => {
      response.writeHead(500).end('broken');
    }).listen(Number(process.argv[1]), '127.0.0.1');
  `;
  const { server, cleanup } = await start(script, undefined, 1500);
  try {
    assert.ok('failure' in server);
    assert.match(server.failure, /HTTP 500/u);
  } finally {
    await cleanup();
  }
});

test('an answer after the time a server has to be ready is not taken', async () => {
  const slow = `
    require('node:http').createServer((request, response) => {
      setTimeout(() => response.end('ok'), 2000);
    }).listen(Number(process.argv[1]), '127.0.0.1');
  `;
  const { server, cleanup } = await start(slow, undefined, 1000);
  try {
    assert.ok('failure' in server);
    assert.match(server.failure, /no complete HTTP 200 from \/ within 1000 ms/u);
  } finally {
    await cleanup();
  }
});
