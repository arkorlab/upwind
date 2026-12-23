/** The pieces the probes and the report stand on: the HTTP and PNG readers, the runner, the median. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { assetPaths, findAll, findFirst } from '../src/lib/html.ts';
import { request, transportFailure } from '../src/lib/http.ts';
import { inspectPng } from '../src/lib/png.ts';
import { interruption, runMeasured } from '../src/lib/process.ts';
import { spreadOf } from '../src/lib/stats.ts';
import { defaultWorkDir } from '../src/lib/workspace.ts';
import { drawPng } from './fake-app.ts';

async function withServer(
  handler: http.RequestListener,
  use: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
}

test('a whole response is complete and has no transport failure', async () => {
  await withServer(
    (_request, response) => {
      response.end('hello');
    },
    async (baseUrl) => {
      const result = await request(baseUrl);
      assert.equal(result.complete, true);
      assert.equal(result.text, 'hello');
      assert.equal(transportFailure(result), undefined);
    },
  );
});

test('a chunked body cut off before its last chunk is not complete', async () => {
  await withServer(
    (_request, response) => {
      response.write('half of it', () => {
        response.destroy();
      });
    },
    async (baseUrl) => {
      const result = await request(baseUrl);
      assert.equal(result.status, 200);
      assert.equal(result.complete, false);
      assert.notEqual(transportFailure(result), undefined);
    },
  );
});

test('a body shorter than its content-length is not complete', async () => {
  await withServer(
    (_request, response) => {
      response.writeHead(200, { 'content-length': '100' });
      response.write('short', () => {
        response.destroy();
      });
    },
    async (baseUrl) => {
      const result = await request(baseUrl);
      assert.equal(result.complete, false);
      assert.notEqual(transportFailure(result), undefined);
    },
  );
});

test('an error status is a failure however whole the body is', async () => {
  await withServer(
    (_request, response) => {
      response.writeHead(503).end('unavailable');
    },
    async (baseUrl) => {
      const result = await request(baseUrl);
      assert.equal(result.complete, true);
      assert.match(transportFailure(result) ?? '', /HTTP 503/u);
    },
  );
});

test('a response that never ends is a timeout, not a success', async () => {
  await withServer(
    (_request, response) => {
      response.write('started');
    },
    async (baseUrl) => {
      const result = await request(baseUrl, { timeoutMs: 300 });
      assert.equal(result.timedOut, true);
      assert.equal(result.complete, false);
      assert.notEqual(transportFailure(result), undefined);
    },
  );
});

test('a refused connection is a failure with no status', async () => {
  const result = await request('http://127.0.0.1:9');
  assert.equal(result.status, undefined);
  assert.notEqual(transportFailure(result), undefined);
});

test('markers are timed as they arrive', async () => {
  await withServer(
    (_request, response) => {
      response.write('<p data-bench="first">');
      setTimeout(() => {
        response.end('<p data-bench="second">');
      }, 300);
    },
    async (baseUrl) => {
      const result = await request(baseUrl, {
        markers: ['data-bench="first"', 'data-bench="second"'],
      });
      const first = result.markerAtMs['data-bench="first"'] ?? Number.NaN;
      const second = result.markerAtMs['data-bench="second"'] ?? Number.NaN;
      assert.ok(second - first >= 250, `second came ${second - first} ms after first`);
    },
  );
});

test('marked elements are read from HTML and not from a script payload', () => {
  const html =
    '<p><code data-bench="entry" data-id="a&amp;b">2026-01-01T00:00:00.000Z</code></p>' +
    '<script>self.__next_f.push([1,"{\\"data-bench\\":\\"entry\\",\\"data-id\\":\\"other\\"}"])</script>';
  assert.equal(findAll(html, 'entry').length, 1);
  assert.deepEqual(findFirst(html, 'entry'), {
    name: 'entry',
    text: '2026-01-01T00:00:00.000Z',
    id: 'a&b',
  });
  assert.equal(findFirst(html, 'missing'), undefined);
});

test('only same-origin scripts and stylesheets are assets', () => {
  const html =
    '<link rel="stylesheet" href="/a.css?v=1"><script src="/_next/static/b.js"></script>' +
    '<script src="https://cdn.example/c.js"></script><link rel="icon" href="/favicon.ico">';
  assert.deepEqual(assetPaths(html), ['/a.css?v=1', '/_next/static/b.js']);
});

test('a whole PNG is valid, and its size and colours are read', () => {
  const info = inspectPng(drawPng('hello', false));
  assert.equal(info.valid, true);
  assert.equal(info.width, 1200);
  assert.equal(info.height, 630);
  assert.equal(info.distinctColours, 2);
  assert.equal(inspectPng(drawPng('hello', true)).distinctColours, 1);
});

test('a truncated or corrupted PNG is not valid', () => {
  const png = drawPng('hello', false);
  assert.equal(inspectPng(png.subarray(0, png.length - 12)).valid, false);
  assert.equal(inspectPng(png.subarray(0, Math.floor(png.length / 2))).valid, false);
  const corrupted = Buffer.from(png);
  corrupted[Math.floor(png.length / 2)] = (corrupted[Math.floor(png.length / 2)] ?? 0) ^ 0xff;
  assert.equal(inspectPng(corrupted).valid, false);
  assert.equal(inspectPng(Buffer.from('<html>not an image</html>')).valid, false);
});

test('the median and range of odd and even samples', () => {
  assert.deepEqual(spreadOf([3, 1, 2]), { n: 3, median: 2, min: 1, max: 3 });
  assert.deepEqual(spreadOf([4, 1, 2, 3]), { n: 4, median: 2.5, min: 1, max: 4 });
  assert.equal(spreadOf([]), undefined);
});

test('starts nothing once the benchmark was asked to stop', async () => {
  const logFile = path.join(await mkdtemp(path.join(os.tmpdir(), 'interrupted-')), 'log');
  interruption.requested = true;
  try {
    const started = runMeasured({
      command: [process.execPath, '-e', 'console.log("ran")'],
      cwd: os.tmpdir(),
      env: process.env,
      logFile,
      timeoutMs: 5000,
    }).then(() => 'answered');
    const waited = new Promise((resolve) => {
      setTimeout(resolve, 500, 'nothing');
    });
    assert.equal(await Promise.race([started, waited]), 'nothing');
    assert.equal(existsSync(logFile), false);
  } finally {
    interruption.requested = false;
  }
});

test('a cache directory set to nothing, or to a relative path, is taken as not set', () => {
  const before = {
    cache: process.env['XDG_CACHE_HOME'],
    own: process.env['BUILD_COMPARISON_WORK_DIR'],
  };
  delete process.env['BUILD_COMPARISON_WORK_DIR'];
  try {
    for (const set of ['', 'cache']) {
      process.env['XDG_CACHE_HOME'] = set;
      assert.equal(defaultWorkDir(), path.join(os.homedir(), '.cache', 'upwind-build-comparison'));
    }
    process.env['XDG_CACHE_HOME'] = '/var/cache/me';
    assert.equal(defaultWorkDir(), '/var/cache/me/upwind-build-comparison');
  } finally {
    for (const [name, value] of [
      ['XDG_CACHE_HOME', before.cache],
      ['BUILD_COMPARISON_WORK_DIR', before.own],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('an interrupt while a command is being cleaned up sees the cleanup through', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cleanup-'));
  const pidFile = path.join(directory, 'pid');
  // Left behind by the command that started it, and deaf to being asked to stop.
  const child = path.join(directory, 'child.mjs');
  await writeFile(
    child,
    `import { writeFileSync } from 'node:fs';
process.on('SIGTERM', () => {});
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setTimeout(() => {}, 60_000);
`,
  );
  const runner = path.join(directory, 'runner.mjs');
  const source = path.join(import.meta.dirname, '..', 'src', 'lib', 'process.ts');
  await writeFile(
    runner,
    `import { runMeasured, stopOnSignals } from ${JSON.stringify(source)};
stopOnSignals();
await runMeasured({
  command: ['bash', '-c', ${JSON.stringify(`"${process.execPath}" "${child}" & while [ ! -s "${pidFile}" ]; do sleep 0.05; done`)}],
  cwd: ${JSON.stringify(directory)},
  env: process.env,
  logFile: ${JSON.stringify(path.join(directory, 'log'))},
  timeoutMs: 30_000,
});
`,
  );
  const running = spawn(process.execPath, [runner], { stdio: 'ignore' });
  const exited = new Promise<number | null>((resolve) => {
    running.on('exit', resolve);
  });
  while (!existsSync(pidFile) || (await readFile(pidFile, 'utf8')) === '') {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  // The command has ended by now, or is about to, and its child is being asked to.
  await new Promise((resolve) => {
    setTimeout(resolve, 500);
  });
  running.kill('SIGINT');

  assert.equal(await exited, 130);
  // Ended, whether or not whoever adopted it has asked how: a zombie runs nothing.
  const pid = await readFile(pidFile, 'utf8');
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => 'gone) Z');
  assert.equal(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0], 'Z');
});
