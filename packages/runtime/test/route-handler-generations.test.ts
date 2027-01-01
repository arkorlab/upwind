import { readFileSync } from 'node:fs';

import { packPrerenders, type Prerender } from '@stayingupwind/core/bundle';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { NodeHandler } from '../src/app-module.ts';
import { nowMs, withClock } from '../src/cache/clock.ts';
import { requestContextFor, withRequestContext } from '../src/cache/context.ts';
import { platformRevalidate } from '../src/cache/revalidate.ts';
import { createCacheRuntime } from '../src/cache/runtime.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { serveRouteHandler } from '../src/outputs.ts';
import { getStore } from '../src/store.ts';
import { fakeAuthority } from './authority.ts';
import { manifestOf, NOW, SCOPE } from './pages-isr-fixtures.ts';

vi.mock(import('node:fs'), async (original) => ({ ...(await original()), readFileSync: vi.fn() }));
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const DAILY = '/daily/[id]';
const FEED = '/feed';
const LIVE = '/live/[id]';
const handler: NodeHandler = () => Promise.resolve();
const entries = Object.fromEntries(
  [DAILY, FEED, LIVE].map((route) => [route, () => ({ handler })]),
);
const tables = { app: { entries }, edge: { entries: {} } };

// Next.js classifies the built body, but emits a bodyless, unclassified output for the
// generateStaticParams fallback. A dynamic handler without that output must stay dynamic.
beforeAll(() => {
  const prerenders: Prerender[] = [
    {
      id: FEED,
      pathname: FEED,
      route: FEED,
      parentOutputId: FEED,
      groupId: 1,
      routeType: 'route',
      compute: 'static',
      response: 'complete',
      initialRevalidate: 3600,
      body: { sha256: 'a'.repeat(64), byteLength: 4, contentType: 'application/json' },
    },
    {
      id: DAILY,
      pathname: DAILY,
      route: DAILY,
      parentOutputId: DAILY,
      groupId: 2,
      allowQuery: ['nxtPid'],
      bypassFor: [{ type: 'header', key: 'x-preview' }],
    },
  ];
  const manifest = {
    ...manifestOf(),
    entrypoints: Object.keys(entries).map((pathname) => ({
      id: pathname,
      pathname,
      kind: 'app-route',
    })),
    prerenders: packPrerenders(prerenders),
  };
  vi.mocked(readFileSync).mockReturnValue(Buffer.from(JSON.stringify(manifest)));
});

afterEach(() => {
  vi.mocked(invokeNodeHandler).mockReset();
});

function deployment() {
  const authority = fakeAuthority(SCOPE, { handsBackRecords: true });
  const cache = createCacheRuntime({
    env: {
      NEXT_DEPLOYMENT_ID: SCOPE,
      ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
      ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
      ARKOR_CACHE_TOKEN: 'test-token',
    },
    now: nowMs,
    fetchImpl: authority.fetchImpl,
  });
  if (cache === undefined) throw new Error('missing cache');
  const pending: Promise<unknown>[] = [];
  const waitUntil = (promise: Promise<unknown>) => {
    pending.push(promise);
  };
  let count = 0;
  vi.mocked(invokeNodeHandler).mockImplementation(({ request }) =>
    Promise.resolve(
      Response.json(
        { path: new URL(request.url).pathname, count: ++count },
        {
          headers: { 'cache-control': 's-maxage=3600' },
        },
      ),
    ),
  );
  async function read(route: string, pathname: string, now = NOW, headers: HeadersInit = {}) {
    const request = new Request('https://app.test' + pathname, { headers });
    return withClock(now, async () => {
      const answer = await serveRouteHandler(
        {
          ...tables,
          cache,
          waitUntil,
          request,
          initURL: request.url,
          run: (work) => work(),
        },
        getStore(),
        { route, pathname, url: pathname },
      );
      const body: unknown = await answer.json();
      await Promise.all(pending);
      return body;
    });
  }
  async function publish(urlPath: string) {
    const context = requestContextFor({
      tables: { ...tables, waitUntil },
      runtime: cache,
      waitUntil,
      request: new Request('https://app.test/api/publish'),
      startedAt: NOW,
      clock: NOW,
    });
    await withClock(NOW, () => withRequestContext(context, () => platformRevalidate({ urlPath })));
    return context.invalidated;
  }
  return { read, publish, authority };
}

describe('static GET Route Handler generations', () => {
  it('keeps unlisted members under their own URLs beyond the Next.js response cache', async () => {
    const { read, authority } = deployment();
    const first = await read(DAILY, '/daily/next');
    expect(first).toStrictEqual({ path: '/daily/next', count: 1 });
    expect(await read(DAILY, '/daily/other', NOW + 1000)).toStrictEqual({
      path: '/daily/other',
      count: 2,
    });
    expect(await read(DAILY, '/daily/next', NOW + 30_000)).toStrictEqual(first);
    expect(authority.commits).toHaveLength(2);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
  });

  it('renders bypassed and dynamic requests without consulting the cache', async () => {
    const { read, authority } = deployment();
    await read(DAILY, '/daily/next', NOW, { 'x-preview': '1' });
    await read(LIVE, '/live/next');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
    expect(authority.calls).toStrictEqual([]);
  });

  it.each([
    [FEED, FEED],
    [DAILY, '/daily/next'],
  ])('publishes %s from res.revalidate and serves that generation', async (route, path) => {
    const { read, publish, authority } = deployment();
    const receipt = await publish(path);
    expect(authority.commits).toHaveLength(1);
    expect(authority.invalidations).toStrictEqual([]);
    expect([...receipt.tags]).toStrictEqual([`_N_T_${path}`]);
    expect(receipt.revision).toBe(1);
    expect(await read(route, path, NOW + 1000)).toStrictEqual({ path, count: 1 });
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });
});
