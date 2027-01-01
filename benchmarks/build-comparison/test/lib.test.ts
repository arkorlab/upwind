/** The pieces the probes and the report stand on: the HTTP and PNG readers, the runner, the median. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  symlink,
  writeFile,
} from 'node:fs/promises';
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
import {
  assertOutsideRepository,
  commandEnv,
  defaultWorkDir,
  readyTemporaryDir,
} from '../src/lib/workspace.ts';
import { packageOf, useTarballs } from '../src/prepare.ts';
import { drawPng, pngOf } from './fake-app.ts';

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

test('a PNG whose header names what PNG does not have is not valid', () => {
  const size = { width: 2, height: 1 };
  for (const format of [
    [8, 1, 0, 0, 0],
    [8, 7, 0, 0, 0],
    [16, 3, 0, 0, 0],
    [3, 2, 0, 0, 0],
    [8, 2, 1, 0, 0],
    [8, 2, 0, 1, 0],
    [8, 2, 0, 0, 2],
  ]) {
    const info = inspectPng(pngOf({ ...size, format }, Buffer.from('not pixels')));
    assert.match(info.error ?? 'valid', /^IHDR names /u, format.join(' '));
  }
  const none = pngOf({ width: 0, height: 1, format: [8, 2, 0, 0, 0] }, Buffer.alloc(1));
  assert.match(inspectPng(none).error ?? 'valid', /no pixels/u);
  // One it may name, and this does not decode, is still told from those.
  const deep = inspectPng(pngOf({ ...size, format: [16, 2, 0, 0, 0] }, Buffer.alloc(13)));
  assert.equal(deep.valid, true);
  assert.equal(deep.distinctColours, undefined);
});

test('an indexed PNG is read by the colours its palette has, not by the indices', () => {
  const indexed = (palette: readonly number[], alphas: readonly number[] = []) =>
    inspectPng(
      pngOf({ width: 2, height: 1, format: [8, 3, 0, 0, 0] }, Buffer.from([0, 0, 1]), [
        ['PLTE', Buffer.from(palette)],
        ['tRNS', Buffer.from(alphas)],
      ]),
    );
  const red = indexed([255, 0, 0, 0, 0, 255]);
  assert.equal(red.distinctColours, 2);
  assert.notEqual(red.pixelDigest, indexed([0, 255, 0, 0, 0, 255]).pixelDigest);
  assert.notEqual(red.pixelDigest, indexed([255, 0, 0, 0, 0, 255], [0]).pixelDigest);
  assert.equal(indexed([7, 7, 7, 7, 7, 7]).distinctColours, 1);
  assert.match(indexed([7, 7, 7]).error ?? 'valid', /names colour 1 of a palette of 1/u);
});

test('the package a tarball is of, whatever its version', () => {
  assert.equal(packageOf('upwind-0.7.0.tgz'), 'upwind');
  assert.equal(packageOf('stayingupwind-core-0.7.0.tgz'), '@stayingupwind/core');
  assert.equal(packageOf('upwind-0.7.1-canary.0.tgz'), 'upwind');
  assert.equal(packageOf('stayingupwind-adapter-1.0.0-rc-2.1.tgz'), '@stayingupwind/adapter');
  assert.throws(() => packageOf('upwind.tgz'), /not named as/u);
});

test('local tarballs share the overlay’s overrides and keep its security pins', async () => {
  const app = await mkdtemp(path.join(os.tmpdir(), 'overlay-'));
  const workspace = path.join(app, 'pnpm-workspace.yaml');
  await writeFile(path.join(app, 'package.json'), '{"devDependencies":{"upwind":"0.9.0"}}');
  await writeFile(workspace, 'overrides:\n  ws: 8.23.4\npackages: []\n');
  await useTarballs(app, {
    source: { commit: 'local', dirty: false },
    files: { upwind: '/build/upwind.tgz', '@stayingupwind/core': '/build/core.tgz' },
  });
  const result = await readFile(workspace, 'utf8');
  assert.equal(result.match(/^overrides:/gmu)?.length, 1);
  assert.ok(result.includes('  "@stayingupwind/core": "file:/build/core.tgz"\n'));
  assert.ok(result.endsWith('  ws: 8.23.4\npackages: []\n'));
});

test('a pack that fails leaves no list from the one before it', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'pack-'));
  const [out, repository, bin] = ['out', 'repository', 'bin'].map((name) =>
    path.join(directory, name),
  ) as [string, string, string];
  await mkdir(path.join(repository, 'packages', 'core'), { recursive: true });
  await mkdir(out);
  await mkdir(bin);
  await writeFile(path.join(out, 'workspace.json'), '{"commit":"the one before","tarballs":[]}');
  await writeFile(path.join(bin, 'git'), '#!/bin/sh\necho 0123abcd\n', { mode: 0o755 });
  await writeFile(path.join(bin, 'pnpm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

  const packed = spawnSync(
    process.execPath,
    [
      path.join(import.meta.dirname, '..', 'src', 'pack-workspace.ts'),
      '--out',
      out,
      '--repository',
      repository,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}` },
    },
  );

  assert.notEqual(packed.status, 0);
  assert.match(packed.stderr, /Command failed: pnpm pack/u);
  assert.equal(existsSync(path.join(out, 'workspace.json')), false);
});

test('a working directory in a checkout is refused through a link as well', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'linked-'));
  await mkdir(path.join(directory, 'checkout', 'cache'), { recursive: true });
  await writeFile(path.join(directory, 'checkout', 'pnpm-workspace.yaml'), '');
  await symlink(path.join(directory, 'checkout', 'cache'), path.join(directory, 'link'));

  for (const inside of ['checkout/cache/new', 'link', 'link/new/deep']) {
    assert.throws(() => {
      assertOutsideRepository(path.join(directory, inside));
    }, /has a pnpm-workspace\.yaml/u);
  }
  assertOutsideRepository(path.join(directory, 'new', 'deep'));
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

test('what a tool keeps in the temporary directory is gone before a clean build, and only then', async () => {
  const appDir = path.join(await mkdtemp(path.join(os.tmpdir(), 'temporary-')), 'app');
  const temporary = commandEnv(appDir)['TMPDIR'] ?? '';
  // Outside the application: what is built from it does not see the directory.
  assert.equal(path.dirname(temporary), path.dirname(appDir));

  await readyTemporaryDir(appDir, { empty: false });
  await mkdir(path.join(temporary, 'node-compile-cache'));
  await mkdir(path.join(temporary, 'update-check'));
  await readyTemporaryDir(appDir, { empty: false });
  assert.deepEqual((await readdir(temporary)).sort(), ['node-compile-cache', 'update-check']);
  // When Wrangler last asked for a newer one stays: without it, each clean build would ask again.
  await readyTemporaryDir(appDir, { empty: true });
  assert.deepEqual(await readdir(temporary), ['update-check']);
});

test('commands get this Node.js, and what the caller put first on PATH otherwise', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'path-')));
  const program = async (directory: string, name: string, says: string): Promise<void> => {
    await mkdir(path.join(root, directory), { recursive: true });
    await writeFile(path.join(root, directory, name), `#!/bin/sh\necho ${says}\n`);
    await chmod(path.join(root, directory, name), 0o755);
  };
  await program('chosen', 'pnpm', 'chosen');
  await program('beside-node', 'pnpm', 'beside');
  await symlink(process.execPath, path.join(root, 'beside-node', 'node'));
  await program('another-node', 'node', 'another');
  const before = process.env['PATH'];
  const run = (directories: readonly string[], name: string, ...args: string[]): string => {
    const parts = directories.map((directory) => path.join(root, directory));
    process.env['PATH'] = [...parts, '/usr/bin', '/bin'].join(path.delimiter);
    const env = commandEnv(path.join(root, 'app'));
    return spawnSync(name, args, { env: { ...env, TMPDIR: root }, encoding: 'utf8' }).stdout.trim();
  };
  try {
    assert.equal(run(['chosen', 'beside-node'], 'pnpm'), 'chosen');
    assert.equal(run(['chosen', 'beside-node'], 'node', '--version'), process.version);
    assert.equal(run(['another-node', 'chosen'], 'node', '--version'), process.version);
  } finally {
    process.env['PATH'] = before;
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
  const deadline = Date.now() + 20_000;
  while (!existsSync(pidFile) || (await readFile(pidFile, 'utf8')) === '') {
    // It ends by itself only if the command could not be started, and then no child is coming.
    if (running.exitCode !== null || running.signalCode !== null || Date.now() > deadline) {
      running.kill('SIGKILL');
      assert.fail('the command did not start its child');
    }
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
