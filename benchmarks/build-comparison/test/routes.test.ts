import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { prepareRoutes, probeRoutes, ROUTE_COUNT } from '../src/probes/routes.ts';

for (const profile of ['static', 'ssr']) {
  test('generates a fresh ' + profile + ' profile and refuses leftover routes', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'build-routes-'));
    t.after(() => rm(dir, { recursive: true }));
    await mkdir(path.join(dir, 'app'));
    await prepareRoutes(dir, profile);
    const root = path.join(dir, 'app', 'audit-routes');
    assert.equal((await readdir(root)).length, ROUTE_COUNT);
    assert.equal(
      (await readFile(path.join(root, 'page-1', 'page.jsx'), 'utf8')).includes('cookies()'),
      profile === 'ssr',
    );
    await assert.rejects(prepareRoutes(dir), /already exist/);
    await assert.rejects(prepareRoutes(dir, profile), /already exist/);
  });
  test('checks every ' + profile + ' route and detects one incorrect response', async (t) => {
    const started = Date.now();
    let broken = false;
    const server = createServer((req, res) => {
      const route = req.url.split('/').at(-1);
      const visitor = req.headers.cookie?.split('=')[1];
      const fail = broken && route === 'page-31';
      const time = new Date(profile === 'static' && !fail ? started - 1 : started).toISOString();
      res.setHeader('Content-Type', 'text/html');
      res.end(
        `<html><body><h1 data-bench="route">${route}</h1><time data-bench="rendered">${time}</time><p data-bench="visitor">${fail ? 'wrong' : visitor}</p></body></html>`,
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const ctx = {
      baseUrl: 'http://127.0.0.1:' + server.address().port,
      serverStartedAtMs: started,
    };
    const good = await probeRoutes(ctx, profile);
    assert.equal(good.ok, true);
    assert.equal(good.checks.length, ROUTE_COUNT * 2);
    broken = true;
    const bad = await probeRoutes(ctx, profile);
    assert.equal(bad.ok, false);
    assert.deepEqual(
      bad.checks.filter((c) => !c.ok).map((c) => c.name),
      ['page-31 first', 'page-31 second'],
    );
  });
}
