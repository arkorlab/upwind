import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import type { Miniflare } from 'miniflare';

import { functionWorker } from './function-worker.ts';

const HTTP_OK = 200;
const TIMEOUT_MS = 30_000;
const HELD_VISITOR = 'first-visitor';
/** What every PNG starts with. */
const PNG_SIGNATURE = Buffer.from('\u{89}PNG\r\n\u{1A}\n', 'latin1');

/** The continuation cannot complete before its fetch returns. Read the built shell while it waits. */
async function heldPage(
  runtime: Miniflare,
  shell: Buffer,
  entered: Promise<void>,
  release: () => void,
): Promise<string> {
  const controller = new AbortController();
  let waitingFor = 'response headers';
  const expired: PromiseWithResolvers<never> = Promise.withResolvers();
  const timeout = setTimeout(() => {
    expired.reject(new Error(`Timed out waiting for ${waitingFor} in the Webpack PPR response`));
  }, TIMEOUT_MS);
  async function read(): Promise<string> {
    const response = await runtime.dispatchFetch('http://webpack.test/', {
      // Inspect the Function's bytes directly; Miniflare's automatic gzip can buffer a small shell.
      headers: { 'accept-encoding': 'identity', 'x-visitor': HELD_VISITOR, 'x-webpack-hold': '1' },
      signal: controller.signal,
    });
    assert.equal(response.status, HTTP_OK);
    assert.ok(response.body);
    waitingFor = 'the built shell';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    let sawShell = false;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        assert.ok(chunk.value instanceof Uint8Array);
        chunks.push(chunk.value);
        length += chunk.value.byteLength;
        if (sawShell || length < shell.length) continue;
        const initial = Buffer.concat(chunks);
        assert.deepEqual(initial.subarray(0, shell.length), shell);
        assert.ok(
          !initial.includes(`<span>${HELD_VISITOR}</span>`),
          'Visitor HTML preceded release',
        );
        waitingFor = 'the continuation fetch';
        await Promise.race([entered, expired.promise]);
        sawShell = true;
        release();
        waitingFor = 'the resumed HTML';
      }
      assert.ok(sawShell, 'Response ended before the built shell arrived');
      return Buffer.concat(chunks).toString('utf8');
    } finally {
      reader.releaseLock();
    }
  }
  try {
    return await Promise.race([read(), expired.promise]);
  } finally {
    clearTimeout(timeout);
    release();
    controller.abort();
  }
}

/**
 * The image `next/og` draws, from the edge build of the library and the two WebAssembly modules the
 * Function carries for it. A build that left either module out has no image to answer with.
 */
async function imageHolds(runtime: Miniflare): Promise<void> {
  const response = await runtime.dispatchFetch('http://webpack.test/api/og', {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  assert.equal(response.status, HTTP_OK, '/api/og');
  assert.equal(response.headers.get('content-type'), 'image/png');
  const image = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(image.subarray(0, PNG_SIGNATURE.length), PNG_SIGNATURE, 'next/og image');
}

/**
 * Request the uploaded module layout in workerd, including a lazy chunk, two PPR resumes and an
 * image from `next/og`.
 */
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

  const { Miniflare, Response } = await import('miniflare');
  const entered: PromiseWithResolvers<void> = Promise.withResolvers();
  const released: PromiseWithResolvers<void> = Promise.withResolvers();
  const worker = await functionWorker('webpack', bundle.functions.app, out);
  const runtime = new Miniflare({
    workers: [
      {
        ...worker,
        dev: {
          outboundService: {
            type: 'fetcher',
            async handler(request) {
              assert.equal(request.url, 'https://webpack-gate.test/continue');
              assert.equal(request.headers.get('x-visitor'), HELD_VISITOR);
              entered.resolve();
              await released.promise;
              return new Response(null);
            },
          },
        },
      },
    ],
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

    for (const visitor of [HELD_VISITOR, 'second-visitor']) {
      const html =
        visitor === HELD_VISITOR
          ? await heldPage(runtime, Buffer.from(shell), entered.promise, released.resolve)
          : await get('/', visitor);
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
    await imageHolds(runtime);
    return [];
  } finally {
    await runtime.dispose();
  }
}
