import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';

import { functionWorker } from './function-worker.ts';

const HTTP_OK = 200;
const TIMEOUT_MS = 30_000;

/** Request the uploaded module layout in workerd, including a lazy chunk and two PPR resumes. */
export async function webpackHolds(
  bundle: DeploymentBundle,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  const root = bundle.prerenders.find((entry) => entry.pathname === '/');
  assert.ok(
    root?.body !== undefined && root.postponed !== undefined,
    'The root must emit a shell and postponed state',
  );
  const shell = await readFile(path.join(out, 'blobs', root.body.sha256), 'utf8');
  assert.ok(
    shell.includes('<h1>Webpack shell</h1>') && shell.includes('<p>Waiting for visitor</p>'),
  );

  const { Miniflare } = await import('miniflare');
  const runtime = new Miniflare({
    workers: [await functionWorker('webpack', bundle.functions.app, out)],
  });
  try {
    async function get(route: string, visitor: string): Promise<string> {
      const response = await runtime.dispatchFetch(new URL(route, 'http://webpack.test').href, {
        headers: { 'x-visitor': visitor },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      assert.equal(response.status, HTTP_OK, route);
      return response.text();
    }

    for (const visitor of ['first-visitor', 'second-visitor']) {
      const html = await get('/', visitor);
      assert.ok(html.startsWith(shell), 'PPR must send the built shell first');
      assert.ok(html.slice(shell.length).includes(`<span>${visitor}</span>`), 'PPR resume');
      assert.ok((await get('/ssr', visitor)).includes(`<p>${visitor}</p>`), 'Pages SSR');
      assert.equal(await get('/api/lazy', visitor), `Hello, ${visitor}!`, 'Server-side import()');
      assert.equal(
        await get('/api/lazy-pages', visitor),
        `Hello, ${visitor}!`,
        'Pages API import()',
      );
    }
    return [];
  } finally {
    await runtime.dispose();
  }
}
