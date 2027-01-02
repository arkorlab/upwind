import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { deriveEntry, MAX_PACK_BYTES } from '@stayingupwind/core/cache';
import { afterEach, assert, beforeAll, describe, expect, it, vi } from 'vitest';

import type { NodeHandler } from '../src/app-module.ts';
import { nowMs, withClock } from '../src/cache/clock.ts';
import {
  currentRegeneration,
  requestContextFor,
  withRequestContext,
} from '../src/cache/context.ts';
import { forgetRecord, publishedRecordOf, rememberRecord } from '../src/cache/current.ts';
import { answeringAtOnce, publishingKeyOf } from '../src/cache/publishing.ts';
import { platformRevalidate } from '../src/cache/revalidate.ts';
import { createCacheRuntime } from '../src/cache/runtime.ts';
import { keptUnshared } from '../src/kept-mark.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { serveRouteHandler } from '../src/outputs.ts';
import { withWritesLanded } from '../src/serve.ts';
import { getStore } from '../src/store.ts';
import { fakeAuthority } from './authority.ts';
import { NOW, SCOPE } from './pages-isr-fixtures.ts';
import {
  CATALOG,
  DAILY,
  FEED,
  LIVE,
  LOCALIZED,
  publishedElsewhere,
  routeHandlerManifest,
  routes,
  VARY,
} from './route-handler-fixtures.ts';

vi.mock(import('node:fs'), async (original) => ({ ...(await original()), readFileSync: vi.fn() }));
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const handler: NodeHandler = () => Promise.resolve();

function deployment(authority = fakeAuthority(SCOPE, { handsBackRecords: true }), holdMs?: number) {
  const load = vi.fn(() => ({ handler }));
  const entries = Object.fromEntries(routes.map((route) => [route, load]));
  const tables = { app: { entries }, edge: { entries: {} } };
  const cache = createCacheRuntime({
    env: {
      NEXT_DEPLOYMENT_ID: SCOPE,
      ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
      ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
      ARKOR_CACHE_TOKEN: 'test-token',
    },
    now: nowMs,
    holdMs,
    fetchImpl: authority.fetchImpl,
  });
  if (cache === undefined) throw new Error('missing cache');
  const pending: Promise<unknown>[] = [];
  const waitUntil = (promise: Promise<unknown>) => {
    pending.push(promise);
  };
  let count = 0;
  vi.mocked(invokeNodeHandler).mockImplementation(({ request }) => {
    count += 1;
    return Promise.resolve(
      Response.json(
        { path: new URL(request.url).pathname, count },
        {
          headers: { 'cache-control': 's-maxage=3600' },
        },
      ),
    );
  });
  function requestRoute(route: string, pathname: string, now = NOW, init: RequestInit = {}) {
    const request = new Request(new URL(pathname, 'https://app.test'), init);
    const context = requestContextFor({
      request,
      tables: { ...tables, waitUntil },
      runtime: cache,
      waitUntil,
      startedAt: now,
      clock: now,
    });
    return context.run(async () => {
      const response = await serveRouteHandler(
        {
          ...tables,
          cache,
          waitUntil,
          request,
          initURL: request.url,
          run: context.run,
        },
        getStore(),
        { route, pathname: new URL(request.url).pathname, url: pathname },
      );
      return withWritesLanded(response, context.writes);
    });
  }
  async function read(route: string, pathname: string, now = NOW, headers: HeadersInit = {}) {
    const answer = await requestRoute(route, pathname, now, { headers });
    const body: unknown = await answer.json();
    await Promise.all(pending);
    return body;
  }
  async function publish(urlPath: string, at = NOW, onlyGenerated = false) {
    const context = requestContextFor({
      tables: { ...tables, waitUntil },
      runtime: cache,
      waitUntil,
      request: new Request('https://app.test/api/publish'),
      startedAt: at,
      clock: at,
    });
    const input = { urlPath, opts: { unstable_onlyGenerated: onlyGenerated } };
    await withClock(at, () => withRequestContext(context, () => platformRevalidate(input)));
    return context.invalidated;
  }
  return { read, requestRoute, publish, authority, cache, pending, load };
}

const LATE_MISSES = [
  'at the deadline',
  'after an old miss',
  'after an unrelated invalidation',
  'during an unrelated invalidation',
] as const;

async function delayedFirstGet(when: (typeof LATE_MISSES)[number]) {
  const { requestRoute, read, cache, pending, authority } = deployment();
  const path = '/daily/new';
  const { entryId } = await deriveEntry(SCOPE, {
    kind: 'app-route',
    route: DAILY,
    pathname: path,
  });
  const invalidate = () => cache.tags.applyLocal(['other'], { staleAt: NOW, hardExpireAt: NOW });
  if (when === 'after an unrelated invalidation') invalidate();
  else if (when === 'after an old miss') {
    await withClock(NOW - cache.holdMs, () => {
      cache.recordMemo.set(entryId, null);
      return Promise.resolve();
    });
  }
  const gate = Promise.withResolvers<Uint8Array | undefined>();
  const host = vi.spyOn(cache.host, 'readRecord').mockReturnValueOnce(gate.promise);
  const nearby = vi.spyOn(cache.host, 'readNewerRecord').mockResolvedValue(undefined);
  vi.spyOn(cache, 'log').mockImplementation((message) => {
    // Let land finish after the deadline but before the visitor chooses a response.
    if (message === 'delivery record not read' && when === 'at the deadline')
      gate.resolve(undefined);
  });
  const response = await requestRoute(DAILY, path);
  if (when === 'during an unrelated invalidation') invalidate();
  gate.resolve(undefined);
  const first: unknown = await response.json();
  await Promise.all(pending);
  return { first, path, response, host, nearby, authority, read };
}

async function expectPrivatePrevious(response: Response, first: unknown) {
  response.headers.set('cache-control', 'public, s-maxage=3600');
  const kept = keptUnshared(response);
  expect(kept.headers.get('x-nextjs-cache')).toBe('STALE');
  expect(kept.headers.get('cache-control')).toBe('private, no-store');
  await expect(kept.json()).resolves.toStrictEqual(first);
}

describe('static GET Route Handler generations', () => {
  beforeAll(() => {
    vi.mocked(readFileSync).mockReturnValue(routeHandlerManifest());
  });

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('keeps unlisted members under their own URLs beyond the Next.js response cache', async () => {
    const { read, authority, cache } = deployment();
    const tracked = vi.spyOn(cache.recordMemo, 'whileCurrent');
    const first = await read(DAILY, '/daily/next');
    expect(first).toStrictEqual({ path: '/daily/next', count: 1 });
    await expect(read(DAILY, '/daily/other', NOW + 1000)).resolves.toStrictEqual({
      path: '/daily/other',
      count: 2,
    });
    await expect(read(DAILY, '/daily/next', NOW + 30_000)).resolves.toStrictEqual(first);
    expect(tracked).not.toHaveBeenCalled();
    expect(authority.commits).toHaveLength(2);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
  });

  it('keeps a fresh GET for one slow read, privately, and honors the record that lands', async () => {
    const { read, requestRoute, authority, cache, pending } = deployment();
    const path = '/daily/new';
    const first = await read(DAILY, path);
    const heldBytes = cache.recordMemo.usedBytes;
    const { record, body } = await publishedElsewhere(authority, cache);
    const gate = Promise.withResolvers<Uint8Array>();
    const host = vi.spyOn(cache.host, 'readRecord').mockReturnValueOnce(gate.promise);
    vi.spyOn(cache, 'log').mockImplementation(vi.fn());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const reply = requestRoute(DAILY, path, NOW + 12_000);
      await vi.advanceTimersByTimeAsync(200);
      await expectPrivatePrevious(await reply, first);
      // Two more visitors reach their own deadlines on the same pending read.
      const pair = [
        requestRoute(DAILY, path, NOW + 12_250),
        requestRoute(DAILY, path, NOW + 12_250),
      ];
      await vi.advanceTimersByTimeAsync(201);
      const responses = await Promise.all(pair);
      for (const response of responses) await expectPrivatePrevious(response, first);
      expect(heldBytes).toBeGreaterThan(0);
      expect(cache.recordMemo.usedBytes).toBe(heldBytes);
      expect(cache.recordMemo.size).toBe(1);
    } finally {
      vi.useRealTimers();
      gate.resolve(record);
      await Promise.all(pending);
    }
    await expect(read(DAILY, path, NOW + 12_500)).resolves.toStrictEqual(body);
    expect(host).toHaveBeenCalledTimes(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
  });

  it('does not carry a previous GET into a replacement read after the hold', async () => {
    const { read, requestRoute, authority, cache, pending } = deployment();
    const path = '/daily/new';
    const first = await read(DAILY, path);
    const { record } = await publishedElsewhere(authority, cache);
    const gate = Promise.withResolvers<Uint8Array>();
    const host = vi.spyOn(cache.host, 'readRecord').mockReturnValue(gate.promise);
    vi.spyOn(cache, 'log').mockImplementation(vi.fn());
    const at = NOW + 12_000;
    try {
      const kept = await requestRoute(DAILY, path, at);
      expect(kept.headers.get('x-nextjs-cache')).toBe('STALE');
      await expect(kept.json()).resolves.toStrictEqual(first);
      const next = await requestRoute(DAILY, path, at + cache.holdMs);
      gate.resolve(record);
      expect(next.headers.get('x-nextjs-cache')).not.toBe('STALE');
      await expect(next.json()).resolves.not.toStrictEqual(first);
      expect(host).toHaveBeenCalledTimes(2);
    } finally {
      gate.resolve(record);
      await Promise.all(pending);
    }
  });

  it('uses a verified GET that arrives between the deadline and the choice of response', async () => {
    const { requestRoute, authority, cache, pending } = deployment();
    const path = '/daily/new';
    const { record, body, current } = await publishedElsewhere(authority, cache);
    const { entryId } = await deriveEntry(SCOPE, {
      kind: 'app-route',
      route: DAILY,
      pathname: path,
    });
    const pack = await publishedRecordOf(record, entryId, current.generationId);
    assert(pack !== undefined);
    const gate = Promise.withResolvers<Uint8Array | undefined>();
    vi.spyOn(cache.host, 'readRecord').mockReturnValueOnce(gate.promise);
    vi.spyOn(cache, 'log').mockImplementation((message) => {
      if (message === 'delivery record not read') rememberRecord(cache, entryId, pack);
    });
    try {
      const response = await requestRoute(DAILY, path);
      // The verified generation can follow the same header rule as a regular hit.
      response.headers.set('cache-control', 'public, s-maxage=3600');
      const reply = keptUnshared(response);
      await expect(reply.json()).resolves.toStrictEqual(body);
      expect({
        cache: reply.headers.get('x-nextjs-cache'),
        control: reply.headers.get('cache-control'),
      }).toStrictEqual({ cache: 'HIT', control: 'public, s-maxage=3600' });
      expect(invokeNodeHandler).not.toHaveBeenCalled();
    } finally {
      gate.resolve(undefined);
      await Promise.all(pending);
    }
  });

  it.each([
    { reason: 'too old', age: 30_000, lifetime: 3600 },
    { reason: 'revalidation due', age: 12_000, lifetime: 1 },
    { reason: 'invalidated', age: 12_000, lifetime: 3600 },
    { reason: 'forgotten', age: 12_000, lifetime: 3600 },
    { reason: 'malformed', age: 12_000, lifetime: 3600 },
  ] as const)(
    'does not reuse a previous GET when a read is unavailable ($reason)',
    async ({ reason, age, lifetime }) => {
      const { read, requestRoute, authority, cache, pending } = deployment();
      const path = '/daily/new';
      const { entryId } = await deriveEntry(SCOPE, {
        kind: 'app-route',
        route: DAILY,
        pathname: path,
      });
      const headers = { 'cache-control': `s-maxage=${String(lifetime)}` };
      vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
        Response.json({ early: true }, { headers }),
      );
      const first = await read(DAILY, path);
      const gate = Promise.withResolvers<Uint8Array | undefined>();
      vi.spyOn(cache.host, 'readRecord').mockReturnValueOnce(gate.promise);
      vi.spyOn(cache, 'log').mockImplementation(vi.fn());
      const at = NOW + age;
      const duringRead: Partial<Record<typeof reason, () => void>> = {
        invalidated: () => {
          cache.tags.applyLocal(['_N_T_/daily/new'], { staleAt: at, hardExpireAt: at });
        },
        forgotten: () => {
          forgetRecord(cache, entryId);
        },
        malformed: () => {
          gate.resolve(new Uint8Array([1]));
        },
      };
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      try {
        const reply = requestRoute(DAILY, path, at);
        await vi.advanceTimersByTimeAsync(100);
        expect(cache.recordReads.has(entryId)).toBe(true);
        duringRead[reason]?.();
        await vi.advanceTimersByTimeAsync(900);
        const answer = await reply;
        expect(answer.headers.get('x-nextjs-cache')).not.toBe('STALE');
        await expect(answer.json()).resolves.not.toStrictEqual(first);
        expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
        expect(authority.commits).toHaveLength(1);
      } finally {
        vi.useRealTimers();
        gate.resolve(undefined);
        await Promise.all(pending);
      }
      // The late miss or failure must leave no previous bytes for a subsequent timeout.
      expect(cache.recordMemo.peek(entryId)?.value ?? null).toBeNull();
    },
  );

  it('finishes the first GET at the read deadline and publishes it only once absence is confirmed', async () => {
    const { requestRoute, read, cache, pending, authority } = deployment();
    const gate = Promise.withResolvers<Uint8Array | undefined>();
    const copies = Promise.withResolvers<Uint8Array | undefined>();
    const host = vi.spyOn(cache.host, 'readRecord').mockReturnValueOnce(gate.promise);
    const nearby = vi.spyOn(cache.host, 'readNewerRecord').mockReturnValueOnce(copies.promise);
    const lease = vi.spyOn(cache.host, 'startAttempt');
    vi.spyOn(cache, 'log').mockImplementation(vi.fn());
    const path = '/daily/new';
    let first: unknown;
    let finished = false;
    let control: string | null | undefined;
    async function receive(): Promise<void> {
      const reply = await requestRoute(DAILY, path);
      // A header rule runs after the route handler.
      reply.headers.set('cache-control', 'public, s-maxage=3600');
      const answer = keptUnshared(reply);
      control = answer.headers.get('cache-control');
      const reader = answer.body?.getReader();
      if (reader === undefined) throw new Error('missing GET body');
      first = JSON.parse(new TextDecoder().decode((await reader.read()).value));
      finished = (await reader.read()).done;
    }
    const response = receive();
    try {
      await vi.waitFor(() => {
        expect(first).toStrictEqual({ path, count: 1 });
      });
      expect({ finished, control }).toStrictEqual({
        finished: true,
        control: 'private, no-store',
      });
      expect(cache.publishing.size).toBe(0);
      gate.resolve(undefined);
      await vi.waitFor(() => {
        expect(nearby).toHaveBeenCalledTimes(1);
      });
      expect(lease).not.toHaveBeenCalled();
    } finally {
      gate.resolve(undefined);
      copies.resolve(undefined);
      await response;
      await Promise.all(pending);
    }
    expect(host).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
    await expect(read(DAILY, path, NOW + 12_000)).resolves.toStrictEqual(first);
  });

  it('gives a completed GET a turn before checking a miss that landed during rendering', async () => {
    const { cache, pending, requestRoute, authority } = deployment();
    const started = Promise.withResolvers<true>();
    const gate = Promise.withResolvers<undefined>();
    vi.spyOn(cache.host, 'readRecord').mockImplementationOnce(() => {
      started.resolve(true);
      return gate.promise;
    });
    const nearby = vi.spyOn(cache.host, 'readNewerRecord').mockResolvedValue(undefined);
    vi.spyOn(cache, 'log').mockImplementation(vi.fn());
    vi.mocked(invokeNodeHandler).mockImplementationOnce(() => {
      gate.resolve(undefined);
      return Promise.resolve(
        Response.json('late', { headers: { 'cache-control': 's-maxage=3600' } }),
      );
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const reply = requestRoute(DAILY, '/daily/late');
      await started.promise;
      await vi.advanceTimersByTimeAsync(200);
      await expect((await reply).json()).resolves.toBe('late');
      expect(nearby).not.toHaveBeenCalled();
    } finally {
      gate.resolve(undefined);
      await vi.advanceTimersByTimeAsync(2);
      vi.useRealTimers();
      await Promise.all(pending);
    }
    expect(nearby).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
  });

  it('starts the first GET at 200 ms even after an unrelated invalidation', async () => {
    const { requestRoute, cache, pending } = deployment();
    const gate = Promise.withResolvers<Uint8Array | undefined>();
    const started = Promise.withResolvers<true>();
    vi.spyOn(cache.host, 'readRecord').mockImplementationOnce(() => {
      started.resolve(true);
      return gate.promise;
    });
    vi.spyOn(cache, 'log').mockImplementation(vi.fn());
    cache.tags.applyLocal(['other'], { staleAt: NOW, hardExpireAt: NOW });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const reply = requestRoute(DAILY, '/daily/new');
    try {
      await started.promise;
      await vi.advanceTimersByTimeAsync(199);
      expect(invokeNodeHandler).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    } finally {
      gate.resolve(undefined);
      await vi.advanceTimersByTimeAsync(2);
      vi.useRealTimers();
      await (await reply).text();
      await Promise.all(pending);
    }
  });

  it.each(LATE_MISSES)('keeps the first GET on a confirmed late miss %s', async (when) => {
    const { first, path, response, host, nearby, authority, read } = await delayedFirstGet(when);
    expect(first).toStrictEqual({ path, count: 1 });
    expect(response.headers.get('x-nextjs-cache')).toBe('MISS');
    expect(host).toHaveBeenCalledTimes(1);
    expect(nearby).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
    await expect(read(DAILY, path, NOW + 12_000)).resolves.toStrictEqual(first);
  });

  it.each([
    'record',
    'copy',
    'failed',
    'inconclusive',
    'invalidated',
    'forgotten',
    'replaced',
    'replacedDuringCopy',
  ] as const)(
    'never publishes from a first GET with no confirmed late miss (%s)',
    async (reason) => {
      const { requestRoute, cache, pending, authority } = deployment();
      const { record } = await publishedElsewhere(authority, cache);
      const gate = Promise.withResolvers<Uint8Array | undefined>();
      vi.spyOn(cache.host, 'readRecord').mockReturnValueOnce(gate.promise);
      const nearby = vi.spyOn(cache.host, 'readNewerRecord').mockResolvedValue(undefined);
      const lease = vi.spyOn(cache.host, 'startAttempt');
      vi.spyOn(cache, 'log').mockImplementation(vi.fn());
      const entry = await deriveEntry(SCOPE, {
        kind: 'app-route',
        route: DAILY,
        pathname: '/daily/new',
      });
      const finish = {
        record: () => {
          gate.resolve(record);
        },
        copy: () => {
          nearby.mockResolvedValueOnce(record);
        },
        failed: () => {
          gate.reject(new Error('read failed'));
        },
        inconclusive: () => {
          nearby.mockRejectedValueOnce(new Error('copy unavailable'));
        },
        invalidated: () => {
          cache.tags.applyLocal(['_N_T_/daily/new'], { staleAt: NOW + 1, hardExpireAt: NOW + 1 });
        },
        forgotten: () => {
          forgetRecord(cache, entry.entryId);
        },
        replaced: () => {
          forgetRecord(cache, entry.entryId);
          // A later negative lookup cannot vouch for the discarded read.
          cache.recordMemo.set(entry.entryId, null);
        },
        replacedDuringCopy: () => {
          nearby.mockImplementationOnce(() => {
            cache.recordMemo.set(entry.entryId, null);
            return Promise.resolve(undefined);
          });
        },
      };
      const response = await requestRoute(DAILY, '/daily/new');
      await withClock(NOW, () => {
        finish[reason]();
        return Promise.resolve();
      });
      gate.resolve(undefined);
      await expect(response.json()).resolves.toStrictEqual({ path: '/daily/new', count: 1 });
      await Promise.all(pending);
      expect(lease).not.toHaveBeenCalled();
      expect(authority.commits).toHaveLength(0);
      expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    },
  );

  it('serves a published response on a cold isolate without evaluating its handler', async () => {
    const first = deployment();
    await first.publish('/daily/new');
    const second = deployment(first.authority);
    await expect(second.read(DAILY, '/daily/new', NOW + 30_000)).resolves.toStrictEqual({
      path: '/daily/new',
      count: 1,
    });
    expect(second.load).not.toHaveBeenCalled();
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('finds a localized fallback filed under the route without its locale', async () => {
    const { read, authority } = deployment();
    const first = await read(LOCALIZED, '/fr/daily/next');
    await expect(read(LOCALIZED, '/fr/daily/next', NOW + 30_000)).resolves.toStrictEqual(first);
    expect(authority.commits).toHaveLength(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('never publishes a handler that varies on a query key outside the path', async () => {
    const { read, publish, authority } = deployment();
    await read(VARY, '/filtered/news');
    await expect(publish('/filtered/news')).rejects.toThrow('no page answers');
    expect(authority.calls).toStrictEqual([]);
  });

  it.each(['/catalog/new', '/catalog/built'])(
    'keeps a GET with an application header out of the shared cache at %s',
    async (pathname) => {
      const { read, publish, authority } = deployment();
      const invoke = vi.mocked(invokeNodeHandler);
      await read(CATALOG, pathname, NOW, { 'x-catalog-language': 'ja' });
      await read(CATALOG, pathname, NOW + 500);
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(invoke.mock.calls[0]?.[0].request.headers.get('x-catalog-language')).toBe('ja');
      expect(invoke.mock.calls[1]?.[0].request.headers.has('x-catalog-language')).toBe(false);
      await expect(publish(pathname)).rejects.toThrow('no page answers');
      expect(authority.calls).toStrictEqual([]);
    },
  );

  it('finishes the first GET before a regional lease or tag pull and publishes exactly those bytes', async () => {
    const { requestRoute, cache, pending, authority, read } = deployment();
    const gate = Promise.withResolvers<true>();
    const start = cache.host.startAttempt.bind(cache.host);
    const lease = vi.spyOn(cache.host, 'startAttempt').mockImplementation(async (input) => {
      await gate.promise;
      return start(input);
    });
    vi.spyOn(cache.host, 'tagsDelta').mockImplementation(async () => {
      await gate.promise;
      return { revision: 18, floor: 0, truncated: false, tags: [] };
    });
    let body: unknown;
    let ended = false;
    async function consume(): Promise<void> {
      const response = await requestRoute(DAILY, '/daily/new');
      const reader = response.body?.getReader();
      if (reader === undefined) throw new Error('expected a body');
      const first = await reader.read();
      body = JSON.parse(new TextDecoder().decode(first.value));
      ended = (await reader.read()).done;
    }
    const answer = consume();
    try {
      await vi.waitFor(() => {
        expect(body).toStrictEqual({ path: '/daily/new', count: 1 });
      });
      expect(ended).toBe(true);
      expect(authority.commits).toHaveLength(0);
    } finally {
      gate.resolve(true);
      await answer;
      await Promise.all(pending);
    }
    expect(ended).toBe(true);
    expect(lease.mock.calls).toMatchObject([[{ reason: 'miss', replaces: null }]]);
    // The pull finished after the render, so the render cannot claim its revision.
    expect(authority.commits).toMatchObject([{ observedTagRevision: 0 }]);
    await expect(read(DAILY, '/daily/new', NOW + 30_000)).resolves.toStrictEqual(body);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it.each([200, 204])('sends empty GETs (%i) before the first lease comes back', async (status) => {
    const { requestRoute, cache, pending, authority } = deployment();
    const gate = Promise.withResolvers<true>();
    const start = cache.host.startAttempt.bind(cache.host);
    const lease = vi.spyOn(cache.host, 'startAttempt').mockImplementation(async (input) => {
      await gate.promise;
      return start(input);
    });
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
      new Response(null, { status, headers: { 'cache-control': 's-maxage=3600' } }),
    );
    const visit = async (): Promise<number> => {
      const answer = await requestRoute(DAILY, '/daily/empty');
      await answer.text();
      return answer.status;
    };
    let received: number | undefined;
    async function consume(): Promise<void> {
      received = await visit();
    }
    const first = consume();
    try {
      await vi.waitFor(() => {
        expect(lease).toHaveBeenCalledTimes(1);
        expect(received).toBe(status);
        expect(cache.tags.syncedWithinHold(NOW)).toBe(true);
      });
      await expect(visit()).resolves.toBe(status);
      expect(authority.commits).toHaveLength(0);
    } finally {
      gate.resolve(true);
      await first;
      await Promise.all(pending);
    }
    await expect(visit()).resolves.toBe(status);
    expect(authority.commits).toHaveLength(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it.each(
    [
      'publishing',
      'published',
      'another holder',
      'invalidated',
      'pull failed',
      'remote mark',
    ].flatMap((state) => {
      return [
        { state, revisionOnly: false },
        { state, revisionOnly: true },
      ];
    }),
  )(
    'checks the pending lease and tags of an empty GET on busy ($state, revision only $revisionOnly)',
    async ({ state, revisionOnly }) => {
      const handsBackRecords = revisionOnly ? 'revision' : true;
      const { requestRoute, cache, pending } = deployment(
        fakeAuthority(SCOPE, { handsBackRecords }),
      );
      const lease = Promise.withResolvers<true>();
      const busy = Promise.withResolvers<true>();
      const tags = Promise.withResolvers<true>();
      const commit = Promise.withResolvers<true>();
      const start = cache.host.startAttempt.bind(cache.host);
      const publish = cache.host.commit.bind(cache.host);
      const starting = vi
        .spyOn(cache.host, 'startAttempt')
        .mockImplementationOnce(async (input) => {
          const answer = await start(input);
          await lease.promise;
          return answer;
        })
        .mockImplementationOnce(async () => {
          if (state === 'remote mark') await busy.promise;
          return {
            kind: 'busy',
            attemptId: state === 'another holder' ? 'attempt-2' : 'attempt-1',
            leaseExpiresAt: NOW + 60_000,
          };
        });
      let pulls = 0;
      vi.spyOn(cache.host, 'tagsDelta').mockImplementation(async () => {
        pulls += 1;
        const afterLease = pulls > 2;
        await tags.promise;
        if (state === 'pull failed' && afterLease) throw new Error('post-lease pull failed');
        if (state === 'remote mark' && afterLease) {
          return {
            revision: 5,
            floor: 0,
            truncated: false,
            tags: [{ value: '_N_T_/daily/empty', revision: 5, staleAt: NOW, hardExpireAt: NOW }],
          };
        }
        return { revision: 0, floor: 0, truncated: false, tags: [] };
      });
      const committing = vi.spyOn(cache.host, 'commit').mockImplementationOnce(async (...args) => {
        await commit.promise;
        return publish(...args);
      });
      let rendered = 0;
      vi.mocked(invokeNodeHandler).mockImplementation(() => {
        rendered += 1;
        const headers = { 'cache-control': 's-maxage=3600', 'x-render': String(rendered) };
        return Promise.resolve(new Response(null, { status: 204, headers }));
      });
      const pathname = '/daily/empty';
      const visit = async () => {
        const response = await requestRoute(DAILY, pathname);
        await response.text();
        return response.headers.get('x-render');
      };
      const key = await publishingKeyOf(cache, { kind: 'app-route', route: DAILY, pathname });
      assert.isDefined(key);
      try {
        await expect(visit()).resolves.toBe('1');
        const second = visit();
        await vi.waitFor(() => {
          expect(starting).toHaveBeenCalledTimes(2);
        });
        lease.resolve(true);
        await vi.waitFor(() => {
          expect(committing).toHaveBeenCalledTimes(1);
        });
        if (state === 'published' || state === 'pull failed' || state === 'remote mark') {
          commit.resolve(true);
          await vi.waitUntil(() => {
            return revisionOnly
              ? cache.publishing.get(key)?.needsCurrentPull === false
              : cache.recordMemo.get(key)?.header.seq === 1;
          });
          busy.resolve(true);
        } else if (state === 'invalidated') {
          cache.tags.applyLocal(['_N_T_/daily/empty'], { staleAt: NOW, hardExpireAt: NOW });
        }
        tags.resolve(true);
        const same = state === 'publishing' || state === 'published';
        await expect(second).resolves.toBe(same ? '1' : '2');
        expect(rendered).toBe(same ? 1 : 2);
        expect(pulls).toBe(3);
      } finally {
        busy.resolve(true);
        lease.resolve(true);
        tags.resolve(true);
        commit.resolve(true);
        await Promise.all(pending);
      }
    },
  );

  it('uses the visitor’s request for a private route and remembers only that it is private', async () => {
    const { requestRoute, authority, pending } = deployment();
    const expiry = 'theme=forest; Path=/; Expires=Wed, 01 Jan 2031 00:00:00 GMT';
    vi.mocked(invokeNodeHandler).mockImplementation(({ request }) => {
      const cookie = request.headers.get('cookie') ?? 'locale=default';
      const headers = new Headers({ 'cache-control': 's-maxage=3600' });
      headers.append('set-cookie', `${cookie}; Path=/`);
      headers.append('set-cookie', expiry);
      return Promise.resolve(
        Response.json({ cookie, host: new URL(request.url).host }, { headers }),
      );
    });
    for (const cookie of ['locale=fr', 'locale=ja']) {
      const answer = await requestRoute(DAILY, '/daily/cookies', NOW, { headers: { cookie } });
      await expect(answer.json()).resolves.toStrictEqual({ cookie, host: 'app.test' });
      expect(answer.headers.getSetCookie()).toStrictEqual([`${cookie}; Path=/`, expiry]);
      expect(answer.headers.get('cache-control')).toContain('no-store');
    }
    const requests = vi.mocked(invokeNodeHandler).mock.calls.map(([call]) => call.request);
    expect(requests.map((request) => request.headers.get('cookie'))).toStrictEqual([
      null,
      'locale=fr',
      'locale=ja',
    ]);
    const ids = requests.map((request) => request.headers.get('x-invocation-id'));
    expect(ids).not.toContain(null);
    expect(new Set(ids).size).toBe(3);
    await Promise.all(pending);
    expect(authority.calls).not.toContain('POST /attempts');
    expect(authority.commits).toHaveLength(0);
  });

  it('filters private GET headers while forwarding each real cookie', async () => {
    const { requestRoute } = deployment();
    const headers = {
      'cache-control': 's-maxage=60',
      'set-cookie': 'locale=ja; Path=/',
      'x-middleware-set-cookie': 'internal',
      'x-next-cache-tags': 'catalog',
      'x-app-version': '3',
      'x-arkor-private': 'internal',
    };
    vi.mocked(invokeNodeHandler)
      .mockResolvedValueOnce(new Response('synthetic', { headers }))
      .mockResolvedValueOnce(new Response('welcome', { headers }));
    const answer = await requestRoute(DAILY, '/daily/cookies');
    await expect(answer.text()).resolves.toBe('welcome');
    expect(answer.headers.getSetCookie()).toStrictEqual(['locale=ja; Path=/']);
    expect(answer.headers.get('x-app-version')).toBe('3');
    expect(answer.headers.has('x-middleware-set-cookie')).toBe(false);
    expect(answer.headers.has('x-next-cache-tags')).toBe(false);
    expect(answer.headers.has('x-arkor-private')).toBe(false);
  });

  it('keeps the encoding of a live private GET together with its encoded bytes', async () => {
    const { requestRoute } = deployment();
    const headers = {
      'cache-control': 's-maxage=60',
      'set-cookie': 'locale=fr; Path=/',
      'content-type': 'text/plain',
      'content-encoding': 'gzip',
      'x-middleware-set-cookie': 'internal',
    };
    const body = gzipSync('welcome');
    vi.mocked(invokeNodeHandler)
      .mockResolvedValueOnce(new Response(null, { headers }))
      .mockResolvedValueOnce(new Response(body, { headers }));
    const answer = await requestRoute(DAILY, '/daily/gzip');
    expect(Buffer.from(await answer.arrayBuffer())).toStrictEqual(body);
    expect(answer.headers.get('content-encoding')).toBe('gzip');
    expect(answer.headers.get('cache-control')).toContain('no-store');
    expect(answer.headers.has('x-middleware-set-cookie')).toBe(false);
  });

  it('keeps a coded GET without cookies on the live path across visits and refreshes', async () => {
    const { requestRoute, authority, pending, publish } = deployment();
    const pathname = '/daily/compressed';
    const headers = {
      'content-type': 'text/plain',
      'content-encoding': 'gzip',
      'cache-control': 's-maxage=60',
    };
    const live = gzipSync('welcome');
    vi.mocked(invokeNodeHandler).mockImplementation(({ request }) => {
      const bytes = new URL(request.url).search === '?live' ? live : gzipSync('synthetic');
      return Promise.resolve(new Response(bytes, { headers }));
    });
    const get = () => {
      return requestRoute(DAILY, `${pathname}?live`, NOW, {
        headers: { 'accept-encoding': 'gzip' },
      });
    };
    const check = async () => {
      const response = await get();
      expect(response.headers.get('content-encoding')).toBe('gzip');
      expect(Buffer.from(await response.arrayBuffer())).toStrictEqual(live);
      expect(response.headers.get('cache-control')).toContain('no-store');
    };
    await check();
    await Promise.all(pending);
    await check();
    await publish(pathname, NOW + 100);
    await check();
    expect(authority.commits).toHaveLength(0);
  });

  it('shares a GET explicitly marked identity without interpreting its file bytes', async () => {
    const { requestRoute, pending, authority } = deployment();
    const file = gzipSync('a file');
    const headers = {
      'cache-control': 's-maxage=60',
      'content-type': 'application/gzip',
      'content-encoding': 'identity',
    };
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(new Response(file, { headers }));
    for (const now of [NOW, NOW + 500]) {
      const answer = await requestRoute(DAILY, '/daily/archive', now);
      expect(Buffer.from(await answer.arrayBuffer())).toStrictEqual(file);
      await Promise.all(pending);
    }
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
  });

  it('preserves a live coding on a busy GET without cookies', async () => {
    const { requestRoute, cache, read } = deployment();
    const pathname = '/daily/busy';
    await read(DAILY, pathname);
    const now = NOW + 1000;
    cache.tags.applyLocal(['_N_T_/daily/busy'], { staleAt: now, hardExpireAt: now });
    vi.spyOn(cache.host, 'startAttempt').mockResolvedValueOnce({ kind: 'busy' });
    const headers = { 'cache-control': 's-maxage=60', 'content-encoding': 'gzip' };
    const live = gzipSync('live');
    vi.mocked(invokeNodeHandler)
      .mockResolvedValueOnce(new Response(gzipSync('synthetic'), { headers }))
      .mockResolvedValueOnce(new Response(live, { headers }));
    const answer = await requestRoute(DAILY, pathname, now, {
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(answer.headers.get('content-encoding')).toBe('gzip');
    expect(Buffer.from(await answer.arrayBuffer())).toStrictEqual(live);
  });

  it('also keeps the original request and header filter when the entry is busy', async () => {
    const { requestRoute, cache, read } = deployment();
    const pathname = '/daily/cookies';
    const url = `${pathname}?view=grid`;
    await read(DAILY, pathname);
    const now = NOW + 1000;
    cache.tags.applyLocal(['_N_T_/daily/cookies'], { staleAt: now, hardExpireAt: now });
    const lease = vi.spyOn(cache.host, 'startAttempt').mockResolvedValueOnce({ kind: 'busy' });
    const headers = {
      'cache-control': 's-maxage=60',
      'set-cookie': 'locale=fr; Path=/',
      'x-middleware-set-cookie': 'internal',
    };
    const invoke = vi
      .mocked(invokeNodeHandler)
      .mockClear()
      .mockResolvedValueOnce(new Response('synthetic', { headers }))
      .mockResolvedValueOnce(new Response('welcome', { headers }));
    const answer = await requestRoute(DAILY, url, now, { headers: { cookie: 'locale=fr' } });
    expect(lease.mock.calls).toMatchObject([[{ reason: 'expired' }]]);
    await expect(answer.text()).resolves.toBe('welcome');
    expect(invoke.mock.calls[0]?.[0].request.headers.has('cookie')).toBe(false);
    expect(invoke.mock.calls[1]?.[0].request.headers.get('cookie')).toBe('locale=fr');
    expect(invoke.mock.calls[1]?.[0].url).toBe(url);
    expect(answer.headers.getSetCookie()).toStrictEqual(['locale=fr; Path=/']);
    expect(answer.headers.has('x-middleware-set-cookie')).toBe(false);
  });

  it('builds the shared GET protocol headers independently of the incoming request', async () => {
    const { read, publish } = deployment();
    const pathname = '/daily/own-headers';
    const kinds: (string | undefined)[] = [];
    vi.mocked(invokeNodeHandler).mockImplementation(({ run }) => {
      assert.isDefined(run);
      return run(() => {
        kinds.push(currentRegeneration()?.kind);
        return Promise.resolve(
          Response.json({ path: pathname }, { headers: { 'cache-control': 's-maxage=60' } }),
        );
      });
    });
    const incoming = {
      'x-matched-path': '/other',
      'x-prerender-revalidate': 'external',
      'x-prerender-revalidate-if-generated': '1',
      'x-next-revalidated-tags': 'daily',
      'x-next-revalidate-tag-token': 'outside',
    };
    await read(DAILY, pathname, NOW, incoming);
    const request = vi.mocked(invokeNodeHandler).mock.calls[0]?.[0].request;
    assert.isDefined(request);
    expect(request.headers.get('host')).toBe('localhost:3000');
    expect(Object.keys(incoming).filter((name) => request.headers.has(name))).toStrictEqual([]);

    await publish(pathname, NOW + 50);
    const manual = vi.mocked(invokeNodeHandler).mock.calls[1]?.[0].request;
    expect(getStore().manifest.bypassToken).toBeDefined();
    expect(manual?.headers.has('x-prerender-revalidate')).toBe(false);
    expect(kinds).toStrictEqual(['regeneration', 'on-demand-route']);
  });

  it('publishes a manual refresh requested before the first GET asks for its lease', async () => {
    const { cache, requestRoute, publish, read, authority } = deployment();
    const path = '/daily/before-lease';
    const leases = vi.spyOn(cache.host, 'startAttempt');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const first = await requestRoute(DAILY, path);
      await expect(first.json()).resolves.toStrictEqual({ path, count: 1 });
      expect(leases).not.toHaveBeenCalled();
      const manual = publish(path, NOW + 1);
      await vi.advanceTimersByTimeAsync(50);
      await manual;
    } finally {
      vi.useRealTimers();
    }
    expect(leases.mock.calls.map(([request]) => request.reason)).toStrictEqual(['miss', 'manual']);
    expect(authority.commits).toHaveLength(2);
    await expect(read(DAILY, path, NOW + 100)).resolves.toStrictEqual({ path, count: 2 });
  });

  it.each([
    { onlyGenerated: false, holdMs: undefined },
    { onlyGenerated: true, holdMs: undefined },
    { onlyGenerated: false, holdMs: 0 },
    { onlyGenerated: true, holdMs: 0 },
  ])(
    'orders manual revalidation after a first GET still committing (onlyGenerated $onlyGenerated, hold $holdMs)',
    async ({ onlyGenerated, holdMs }) => {
      const { cache, requestRoute, pending, publish, authority } = deployment(undefined, holdMs);
      const pathname = '/daily/before-commit';
      Object.defineProperty(cache.host, 'maxFirstGetBytes', { value: undefined });
      const committing = Promise.withResolvers<true>();
      const release = Promise.withResolvers<true>();
      const commit = cache.host.commit.bind(cache.host);
      vi.spyOn(cache.host, 'commit').mockImplementationOnce(async (...args) => {
        committing.resolve(true);
        await release.promise;
        return commit(...args);
      });
      const start = cache.host.startAttempt.bind(cache.host);
      const leases = vi.spyOn(cache.host, 'startAttempt').mockImplementation((request) => {
        if (request.reason === 'manual' && authority.commits.length === 0)
          return Promise.resolve({ kind: 'busy' });
        return start(request);
      });
      const first = await requestRoute(DAILY, pathname);
      await expect(first.json()).resolves.toStrictEqual({ path: pathname, count: 1 });
      await committing.promise;
      expect(authority.commits).toHaveLength(0);
      const headers = { 'cache-control': 's-maxage=60', 'set-cookie': 'locale=fr; Path=/' };
      vi.mocked(invokeNodeHandler).mockResolvedValueOnce(new Response('private', { headers }));
      // The next request can arrive with the first commit still in flight. Only the
      // revalidator needs to wait for the previous lease, never the visitor above.
      const released = setTimeout(() => {
        release.resolve(true);
      }, 50);
      try {
        await publish(pathname, NOW + 100, onlyGenerated);
      } finally {
        clearTimeout(released);
        release.resolve(true);
        await Promise.all(pending);
      }
      expect(leases.mock.calls.map(([request]) => request.reason)).toStrictEqual([
        'miss',
        'manual',
      ]);
      expect(authority.commits).toHaveLength(1);
      expect(authority.invalidations).toStrictEqual([[`_N_T_${pathname}`]]);
    },
  );

  it.each(['expired', 'manual'] as const)(
    'retires a shared GET that starts setting cookies during %s revalidation',
    async (reason) => {
      const { read, cache, requestRoute, pending, authority, publish } = deployment();
      const pathname = '/daily/change';
      const tag = '_N_T_/daily/change';
      const at = NOW + 1000;
      await read(DAILY, pathname);
      const leasing = vi.spyOn(cache.host, 'startAttempt');
      const invoke = vi.mocked(invokeNodeHandler).mockClear();
      invoke.mockImplementation(({ request }) => {
        const cookie = request.headers.get('cookie') ?? 'locale=default';
        const headers = { 'cache-control': 's-maxage=60', 'set-cookie': `${cookie}; Path=/` };
        return Promise.resolve(new Response(cookie, { headers }));
      });
      const transitions = {
        manual: () => publish(pathname, at),
        expired: () => cache.tags.applyLocal([tag], { staleAt: at, hardExpireAt: at }),
      };
      await transitions[reason]();

      for (const cookie of ['locale=fr', 'locale=ja']) {
        const answer = await requestRoute(DAILY, pathname, at + 1, { headers: { cookie } });
        await expect(answer.text()).resolves.toBe(cookie);
        expect(answer.headers.getSetCookie()).toStrictEqual([`${cookie}; Path=/`]);
        expect(answer.headers.get('cache-control')).toContain('no-store');
      }
      await Promise.all(pending);
      expect(authority.invalidations).toStrictEqual([[tag]]);
      expect(leasing).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledTimes(3);

      invoke.mockResolvedValueOnce(
        Response.json({ public: true }, { headers: { 'cache-control': 's-maxage=60' } }),
      );
      await publish(pathname, at + 1000);
      await expect(read(DAILY, pathname, at + 2000)).resolves.toStrictEqual({ public: true });
      expect(invoke).toHaveBeenCalledTimes(4);
    },
  );

  it('keeps retirement under the lease without delaying a visitor’s private GET', async () => {
    const { read, requestRoute, cache, pending, authority } = deployment();
    const pathname = '/daily/change';
    const now = NOW + 1000;
    await read(DAILY, pathname);
    cache.tags.applyLocal(['_N_T_/daily/change'], { staleAt: now, hardExpireAt: now });
    const gate = Promise.withResolvers<true>();
    const invalidate = cache.host.invalidate.bind(cache.host);
    const retiring = vi.spyOn(cache.host, 'invalidate').mockImplementationOnce(async (attempt) => {
      await gate.promise;
      return invalidate(attempt);
    });
    const released = vi.spyOn(cache.host, 'fail');
    const headers = { 'cache-control': 's-maxage=60', 'set-cookie': 'locale=fr; Path=/' };
    vi.mocked(invokeNodeHandler)
      .mockResolvedValueOnce(new Response('synthetic', { headers }))
      .mockResolvedValueOnce(new Response('live', { headers }));
    let body: string | undefined;
    const consume = async (): Promise<void> => {
      const response = await requestRoute(DAILY, pathname, now);
      body = await response.text();
    };
    const visit = consume();
    try {
      await vi.waitFor(() => {
        expect(body).toBe('live');
      });
      expect(retiring).toHaveBeenCalledTimes(1);
      expect(released).not.toHaveBeenCalled();
    } finally {
      gate.resolve(true);
      await visit;
      await Promise.all(pending);
    }
    expect(released).toHaveBeenCalledTimes(1);
    expect(authority.failures).toMatchObject([{ outcome: 'skipped' }]);
  });

  it('reports a failed retirement to a manual caller and releases the lease', async () => {
    const { publish, cache, authority } = deployment();
    vi.spyOn(cache.host, 'invalidate').mockRejectedValueOnce(new Error('unavailable'));
    const released = vi.spyOn(cache.host, 'fail');
    const headers = { 'cache-control': 's-maxage=60', 'set-cookie': 'locale=fr; Path=/' };
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(new Response('synthetic', { headers }));
    await expect(publish('/daily/cookies')).rejects.toThrow('not regenerated');
    expect(released).toHaveBeenCalledTimes(1);
    expect(authority.failures).toMatchObject([
      { outcome: 'failed', error: { code: 'invalidation_failed', message: 'unavailable' } },
    ]);
  });

  it('does not seed a shared response with cookies during manual revalidation', async () => {
    const { publish, requestRoute, authority, pending } = deployment();
    const headers = { 'cache-control': 's-maxage=3600', 'set-cookie': 'locale=fr; Path=/' };
    vi.mocked(invokeNodeHandler)
      .mockResolvedValueOnce(Response.json({ locale: 'fr' }, { headers }))
      .mockResolvedValueOnce(Response.json({ locale: 'fr' }, { headers }))
      .mockResolvedValueOnce(Response.json({ locale: 'fr' }, { headers }));
    await publish('/daily/cookies');
    const answer = await requestRoute(DAILY, '/daily/cookies');
    await answer.text();
    await Promise.all(pending);
    expect(answer.headers.getSetCookie()).toStrictEqual(['locale=fr; Path=/']);
    expect(authority.commits).toHaveLength(0);
  });

  it('uses a static GET for the first visit and does not keep a response marked private', async () => {
    const { read, authority } = deployment();
    const invoke = vi.mocked(invokeNodeHandler);
    invoke.mockResolvedValueOnce(
      new Response('not stored', { headers: { 'cache-control': 'private, no-store' } }),
    );
    await read(DAILY, '/daily/private', NOW, { cookie: 'theme=light' });
    const [attempt, own] = invoke.mock.calls;
    expect(attempt?.[0].request.headers.has('cookie')).toBe(false);
    expect(own?.[0].request.headers.get('cookie')).toBe('theme=light');
    expect(authority.commits).toHaveLength(0);
    expect(authority.calls).not.toContain('POST /attempts');
  });

  it('keeps concurrent misses on the same first GET while the lease is on its way', async () => {
    const { cache, requestRoute, pending, authority, read } = deployment();
    await cache.tags.sync(cache.host, NOW);
    const gate = Promise.withResolvers<true>();
    const start = cache.host.startAttempt.bind(cache.host);
    const lease = vi.spyOn(cache.host, 'startAttempt').mockImplementation(async (input) => {
      await gate.promise;
      return start(input);
    });
    const path = '/daily/same';
    const first = await requestRoute(DAILY, path);
    let second: Response;
    try {
      await vi.waitFor(() => {
        expect(lease).toHaveBeenCalledTimes(1);
      });
      second = await requestRoute(DAILY, path, NOW + 10);
      expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
      expect(authority.commits).toHaveLength(0);
    } finally {
      gate.resolve(true);
      await Promise.all(pending);
    }
    const body: unknown = await first.json();
    await expect(second.json()).resolves.toStrictEqual(body);
    await expect(read(DAILY, path)).resolves.toStrictEqual(body);
    expect(lease).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
  });

  it('reuses a non-empty GET while an ordinary host has yet to grant its first lease', async () => {
    const { requestRoute, cache, authority, pending } = deployment();
    // Node and other hosts without a combined upload start with an ordinary request.
    Object.defineProperty(cache.host, 'maxFirstGetBytes', { value: undefined });
    const start = cache.host.startAttempt.bind(cache.host);
    const ready = Promise.withResolvers<true>();
    const grant = Promise.withResolvers<true>();
    const lease = vi.spyOn(cache.host, 'startAttempt').mockImplementationOnce(async (input) => {
      ready.resolve(true);
      await grant.promise;
      return start(input);
    });
    const pulling = Promise.withResolvers<true>();
    const delta = cache.host.tagsDelta.bind(cache.host);
    vi.spyOn(cache.host, 'tagsDelta').mockImplementationOnce(async (...args) => {
      await pulling.promise;
      return delta(...args);
    });
    const path = '/daily/ordinary';
    try {
      const first = await requestRoute(DAILY, path);
      const body: unknown = await first.json();
      await ready.promise;
      const next = await requestRoute(DAILY, path, NOW + 20);
      await expect(next.json()).resolves.toStrictEqual(body);
      expect(lease).toHaveBeenCalledTimes(1);
    } finally {
      grant.resolve(true);
      pulling.resolve(true);
      await Promise.all(pending);
    }
    expect(authority.commits).toHaveLength(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('leaves a delivery turn before timing the first lease', async () => {
    const { cache, requestRoute, pending, authority } = deployment();
    const lease = vi.spyOn(cache.host, 'startAttempt');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const first = await requestRoute(DAILY, '/daily/handoff');
      await expect(first.json()).resolves.toMatchObject({ count: 1 });
      expect(lease).not.toHaveBeenCalled();
      // A Worker's clock can advance past the timer during a synchronous
      // render. The first turn after it belongs to response delivery.
      await vi.advanceTimersToNextTimerAsync();
      expect(lease).not.toHaveBeenCalled();
    } finally {
      await vi.advanceTimersByTimeAsync(250);
      vi.useRealTimers();
    }
    await Promise.all(pending);
    expect(lease).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
  });

  it('lets a cold follower check its own tags and bounds the delay even under sustained reads', async () => {
    const { cache, requestRoute, pending, authority } = deployment();
    const lease = vi.spyOn(cache.host, 'startAttempt');
    const pull = vi.spyOn(cache.host, 'tagsDelta');
    const path = '/daily/burst';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const first = await requestRoute(DAILY, path);
      const body: unknown = await first.json();
      expect(lease).not.toHaveBeenCalled();
      expect(pull).not.toHaveBeenCalled();
      for (let ms = 10; ms <= 240; ms += 10) {
        await vi.advanceTimersByTimeAsync(10);
        const next = await requestRoute(DAILY, path, NOW + ms);
        await expect(next.json()).resolves.toStrictEqual(body);
      }
      expect(pull).toHaveBeenCalledTimes(1);
      expect(lease).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10);
    } finally {
      vi.useRealTimers();
    }
    await Promise.all(pending);
    expect(lease).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('keeps a first GET when the tag hold elapses between its response and lease', async () => {
    const { cache, requestRoute, pending, authority } = deployment();
    await cache.tags.sync(cache.host, NOW);
    const at = NOW + cache.holdMs - 1;
    const path = '/daily/on-the-boundary';
    const first = await requestRoute(DAILY, path, at);
    const body: unknown = await first.json();
    const second = await requestRoute(DAILY, path, at + 2);
    const other: unknown = await second.json();
    await Promise.all(pending);
    expect(other).toStrictEqual(body);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(1);
  });

  it('rechecks the marks pulled across a hold boundary before sharing a pending GET', async () => {
    const { cache, requestRoute, pending } = deployment();
    await cache.tags.sync(cache.host, NOW);
    const at = NOW + cache.holdMs - 1;
    const path = '/daily/pulled';
    const gate = Promise.withResolvers<true>();
    const requested = Promise.withResolvers<true>();
    const start = cache.host.startAttempt.bind(cache.host);
    vi.spyOn(cache.host, 'startAttempt').mockImplementationOnce(async (input) => {
      requested.resolve(true);
      await gate.promise;
      return start(input);
    });
    try {
      const first = await requestRoute(DAILY, path, at);
      const original: unknown = await first.json();
      await requested.promise;
      vi.spyOn(cache.host, 'tagsDelta').mockResolvedValue({
        revision: 5,
        floor: 0,
        truncated: false,
        tags: [{ value: '_N_T_/daily/pulled', revision: 5, staleAt: at + 1, hardExpireAt: at + 1 }],
      });
      const next = await requestRoute(DAILY, path, at + 2);
      await expect(next.json()).resolves.not.toStrictEqual(original);
      expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
    } finally {
      gate.resolve(true);
      await Promise.all(pending);
    }
  });

  it('stops offering a short-lived GET while its lease is still on the way', async () => {
    const { cache, requestRoute, pending } = deployment();
    await cache.tags.sync(cache.host, NOW);
    const gate = Promise.withResolvers<true>();
    const start = cache.host.startAttempt.bind(cache.host);
    const lease = vi.spyOn(cache.host, 'startAttempt').mockImplementationOnce(async (input) => {
      await gate.promise;
      return start(input);
    });
    const pathname = '/daily/short';
    const key = await publishingKeyOf(cache, { kind: 'app-route', route: DAILY, pathname });
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
      Response.json(
        { count: 99 },
        { headers: { 'cache-control': 's-maxage=1, stale-while-revalidate=0' } },
      ),
    );
    const answer = await requestRoute(DAILY, pathname);
    try {
      await vi.waitFor(() => {
        expect(lease).toHaveBeenCalledTimes(1);
      });
      await withClock(NOW + 500, () => {
        expect(answeringAtOnce(cache, 'miss', key)).toBeDefined();
        return Promise.resolve();
      });
      await withClock(NOW + 1000, () => {
        expect(answeringAtOnce(cache, 'miss', key)).toBeUndefined();
        return Promise.resolve();
      });
    } finally {
      gate.resolve(true);
      await answer.text();
      await Promise.all(pending);
    }
  });

  it('keeps only a completed capture from overlapping GETs, with one publication', async () => {
    const { cache, requestRoute, pending, authority } = deployment();
    await cache.tags.sync(cache.host, NOW);
    const started = Promise.withResolvers<true>();
    const complete = Promise.withResolvers<true>();
    vi.mocked(invokeNodeHandler).mockImplementationOnce(async () => {
      started.resolve(true);
      await complete.promise;
      return Response.json({ count: 42 }, { headers: { 'cache-control': 's-maxage=3600' } });
    });
    const path = '/daily/overlap';
    const slow = requestRoute(DAILY, path);
    let winner: Response;
    try {
      await started.promise;
      winner = await requestRoute(DAILY, path);
    } finally {
      complete.resolve(true);
    }
    const other = await slow;
    const body: unknown = await winner.json();
    await expect(other.json()).resolves.toStrictEqual(body);
    await Promise.all(pending);
    expect(body).toStrictEqual({ path, count: 1 });
    expect(authority.commits).toHaveLength(1);
    expect(authority.calls.filter((call) => call === 'POST /attempts')).toHaveLength(1);
  });

  it('does not offer a first GET on expiry, after invalidation or after a refused attempt', async () => {
    const { cache, requestRoute, pending } = deployment();
    await cache.tags.sync(cache.host, NOW);
    const gate = Promise.withResolvers<true>();
    vi.spyOn(cache.host, 'startAttempt').mockImplementationOnce(async () => {
      await gate.promise;
      throw new Error('lease unavailable');
    });
    const pathname = '/daily/changed';
    const key = await publishingKeyOf(cache, { kind: 'app-route', route: DAILY, pathname });
    assert.isDefined(key);
    const answer = await requestRoute(DAILY, pathname);
    try {
      await withClock(NOW + 10, () => {
        expect(answeringAtOnce(cache, 'miss', key)).toBeDefined();
        expect(answeringAtOnce(cache, 'expired', key)).toBeUndefined();
        expect(answeringAtOnce(cache, 'manual', key)).toBeUndefined();
        cache.tags.applyLocal(['_N_T_/daily/changed'], { staleAt: NOW + 1, hardExpireAt: NOW + 1 });
        expect(answeringAtOnce(cache, 'miss', key)).toBeUndefined();
        return Promise.resolve();
      });
    } finally {
      gate.resolve(true);
      await answer.text();
      await Promise.all(pending);
    }
    expect(cache.publishing.get(key)).toBeUndefined();
  });

  it('shares the first GET under its lease while the commit is outstanding', async () => {
    const { cache, requestRoute, pending, authority } = deployment();
    const gate = Promise.withResolvers<true>();
    const commit = cache.host.commit.bind(cache.host);
    const held = vi.spyOn(cache.host, 'commit').mockImplementationOnce(async (...args) => {
      await gate.promise;
      return commit(...args);
    });
    const first = await requestRoute(DAILY, '/daily/new');
    let firstBody: string | undefined;
    let secondBody: string | undefined;
    const consume = async () => {
      firstBody = await first.text();
      const second = await requestRoute(DAILY, '/daily/new', NOW + 10);
      secondBody = await second.text();
    };
    const received = consume();
    try {
      await vi.waitFor(() => {
        expect(held).toHaveBeenCalledTimes(1);
        expect(firstBody).toBeDefined();
        expect(secondBody).toBe(firstBody);
      });
      expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
      expect(authority.calls.filter((call) => call === 'POST /attempts')).toHaveLength(1);
    } finally {
      gate.resolve(true);
      await Promise.all(pending);
    }
    await received;
    expect(authority.commits).toHaveLength(1);
  });

  it('does not lend the render before a tag pull or after a missed invalidation', async () => {
    const { cache, requestRoute, pending } = deployment();
    const tags = Promise.withResolvers<true>();
    const gate = Promise.withResolvers<true>();
    vi.spyOn(cache.host, 'tagsDelta').mockImplementationOnce(async () => {
      await tags.promise;
      return {
        revision: 7,
        floor: 0,
        truncated: false,
        tags: [{ value: '_N_T_/daily/new', revision: 7, staleAt: NOW - 1, hardExpireAt: NOW - 1 }],
      };
    });
    const commit = cache.host.commit.bind(cache.host);
    const held = vi.spyOn(cache.host, 'commit').mockImplementationOnce(async (...args) => {
      await gate.promise;
      return commit(...args);
    });
    const pathname = '/daily/new';
    const key = await publishingKeyOf(cache, { kind: 'app-route', route: DAILY, pathname });
    const first = await requestRoute(DAILY, pathname);
    try {
      await vi.waitFor(() => {
        expect(held).toHaveBeenCalledTimes(1);
      });
      await withClock(NOW + 10, async () => {
        expect(answeringAtOnce(cache, 'miss', key)).toBeUndefined();
        tags.resolve(true);
        await vi.waitFor(() => {
          expect(cache.tags.revision).toBe(7);
        });
        expect(answeringAtOnce(cache, 'miss', key)).toBeUndefined();
      });
    } finally {
      tags.resolve(true);
      gate.resolve(true);
      await first.text();
      await Promise.all(pending);
    }
  });

  it.each([true, 'revision'] as const)(
    'uses the generation published during a slower first GET (record: %s)',
    async (handsBackRecords) => {
      const { requestRoute, read, authority, pending, cache } = deployment(
        fakeAuthority(SCOPE, { handsBackRecords }),
      );
      // The local winner is visible before this location sees its record in KV.
      vi.spyOn(cache.host, 'readRecord').mockResolvedValue(undefined);
      const started = Promise.withResolvers<true>();
      const finish = Promise.withResolvers<true>();
      vi.mocked(invokeNodeHandler).mockImplementationOnce(async () => {
        started.resolve(true);
        await finish.promise;
        return Response.json(
          { path: '/daily/new', count: 99 },
          { headers: { 'cache-control': 's-maxage=3600' } },
        );
      });
      const slow = requestRoute(DAILY, '/daily/new');
      let winner: unknown;
      try {
        await started.promise;
        winner = await read(DAILY, '/daily/new');
      } finally {
        finish.resolve(true);
      }
      const response = await slow;
      const body: unknown = await response.json();
      await Promise.all(pending);
      expect(winner).toStrictEqual({ path: '/daily/new', count: 1 });
      expect(body).toStrictEqual(winner);
      await expect(read(DAILY, '/daily/new')).resolves.toStrictEqual(winner);
      expect(authority.commits).toHaveLength(1);
      expect(authority.calls.filter((call) => call === 'POST /attempts')).toHaveLength(1);
    },
  );

  it('uses a confirmed large GET for its own hold when the preceding tag pull ages out', async () => {
    const { cache, read } = deployment(fakeAuthority(SCOPE, { handsBackRecords: 'revision' }));
    await cache.tags.sync(cache.host, NOW - cache.holdMs + 500);
    const pathname = '/daily/large';
    const key = await publishingKeyOf(cache, { kind: 'app-route', route: DAILY, pathname });
    await read(DAILY, pathname);
    await withClock(NOW + 1000, () => {
      expect(cache.tags.syncedWithinHold(nowMs())).toBe(false);
      expect(answeringAtOnce(cache, 'miss', key)).toBeDefined();
      return Promise.resolve();
    });
    await withClock(NOW + cache.holdMs, () => {
      expect(answeringAtOnce(cache, 'miss', key)).toBeUndefined();
      return Promise.resolve();
    });
  });

  it('stops sharing a large GET at revalidation or an earlier invalidation', async () => {
    const { read, cache } = deployment(fakeAuthority(SCOPE, { handsBackRecords: 'revision' }));
    const pathname = '/daily/short';
    const short = await publishingKeyOf(cache, { kind: 'app-route', route: DAILY, pathname });
    const changed = await publishingKeyOf(cache, {
      kind: 'app-route',
      route: DAILY,
      pathname: '/daily/changed',
    });
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
      Response.json({ count: 1 }, { headers: { 'cache-control': 's-maxage=1' } }),
    );
    await read(DAILY, pathname);
    await read(DAILY, '/daily/changed');
    await withClock(NOW + 100, () => {
      expect(answeringAtOnce(cache, 'miss', short)).toBeDefined();
      expect(answeringAtOnce(cache, 'expired', short)).toBeUndefined();
      expect(answeringAtOnce(cache, 'miss', changed)).toBeDefined();
      cache.tags.applyLocal(['_N_T_/daily/changed'], { staleAt: NOW + 1, hardExpireAt: NOW + 1 });
      expect(answeringAtOnce(cache, 'miss', changed)).toBeUndefined();
      return Promise.resolve();
    });
    await withClock(NOW + 1000, () => {
      expect(answeringAtOnce(cache, 'miss', short)).toBeUndefined();
      return Promise.resolve();
    });
  });

  it('answers the very first GET from a nearby publication even when KV still says absent', async () => {
    const { read, cache, authority, load } = deployment();
    const { record, body } = await publishedElsewhere(authority, cache);
    vi.spyOn(cache.host, 'readNewerRecord').mockResolvedValueOnce(record);
    await expect(read(DAILY, '/daily/new')).resolves.toStrictEqual(body);
    await expect(read(DAILY, '/daily/new')).resolves.toStrictEqual(body);
    expect(authority.calls).not.toContain('POST /attempts');
    expect(load).not.toHaveBeenCalled();
  });

  it('checks for a nearby winner even after the authority recently saw no such route', async () => {
    const { read, cache, authority, load } = deployment();
    const { record, body } = await publishedElsewhere(authority, cache);
    vi.spyOn(cache.host, 'absentFromScope').mockReturnValueOnce(true);
    const primary = vi.spyOn(cache.host, 'readRecord');
    vi.spyOn(cache.host, 'readNewerRecord').mockResolvedValueOnce(record);
    await expect(read(DAILY, '/daily/new')).resolves.toStrictEqual(body);
    expect(primary).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('does not trust an absence after a mark in this isolate', async () => {
    const { read, cache, authority } = deployment();
    const { record, body } = await publishedElsewhere(authority, cache);
    const hint = vi.spyOn(cache.host, 'absentFromScope').mockReturnValue(true);
    cache.tags.applyLocal(['other'], { staleAt: NOW, hardExpireAt: NOW });
    const primary = vi.spyOn(cache.host, 'readRecord').mockResolvedValueOnce(record);
    await expect(read(DAILY, '/daily/new')).resolves.toStrictEqual(body);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(hint).not.toHaveBeenCalled();
  });

  it('keeps a remote winner learned after the first bytes for the following GET', async () => {
    const { read, cache, authority } = deployment();
    const { current, record, body } = await publishedElsewhere(authority, cache);
    await cache.tags.sync(cache.host, NOW);
    const start = cache.host.startAttempt.bind(cache.host);
    vi.spyOn(cache.host, 'startAttempt').mockImplementationOnce(async (input) => {
      const lease = await start(input);
      return { ...lease, current, record };
    });
    await read(DAILY, '/daily/new');
    await expect(read(DAILY, '/daily/new')).resolves.toStrictEqual(body);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(0);
    expect(authority.failures).toMatchObject([{ outcome: 'skipped' }]);
  });

  it.each(['/daily/cold', '/daily/published'])(
    'leaves HEAD for the unlisted member %s to its own handler',
    async (path) => {
      const { read, requestRoute, authority } = deployment();
      await read(DAILY, '/daily/published');
      const calls = authority.calls.length;
      const invoked = vi.mocked(invokeNodeHandler);
      invoked.mockResolvedValueOnce(
        new Response(null, { status: 204, headers: { 'x-method': 'HEAD' } }),
      );
      const answer = await requestRoute(DAILY, path, NOW + 10, { method: 'HEAD' });
      expect(invoked.mock.lastCall?.[0].request.method).toBe('HEAD');
      expect(answer.status).toBe(204);
      expect(answer.headers.get('x-method')).toBe('HEAD');
      expect(authority.calls).toHaveLength(calls);
    },
  );

  it('renders bypassed and dynamic requests without consulting the cache', async () => {
    const { read, authority } = deployment();
    await read(DAILY, '/daily/next', NOW, { 'x-preview': '1' });
    await read(LIVE, '/live/next');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
    expect(authority.calls).toStrictEqual([]);
  });

  it('uses the build origin for shared GETs and the visitor origin for a dynamic GET', async () => {
    const { read, publish } = deployment();
    await read(DAILY, '/daily/next', NOW, { host: 'app.test' });
    await publish(FEED);
    await read(LIVE, '/live/next', NOW, { host: 'app.test' });
    const build = 'http://localhost:3000';
    expect(renderedAddresses()).toStrictEqual([
      [`${build}/daily/next`, 'localhost:3000', `${build}/daily/next`],
      [`${build}/feed`, 'localhost:3000', `${build}/feed`],
      ['https://app.test/live/next', 'app.test', 'https://app.test/live/next'],
    ]);
  });

  it('uses the trusted native origin for a fallback, its next read and a manual refresh', async () => {
    const authority = fakeAuthority(SCOPE, { handsBackRecords: true });
    const path = '/daily/next';
    const first = deployment(authority);
    const origin = 'https://published.test:8443';
    Object.assign(first.cache, { fallbackOrigin: origin });
    const body = await first.read(DAILY, path, NOW, { host: 'other.test' });
    await expect(first.read(DAILY, path, NOW + 1)).resolves.toStrictEqual(body);
    await first.publish(path, NOW + 2, true);
    expect(authority.commits).toHaveLength(2);

    // A second process uses the same cache directory and deployment id at another origin.
    const second = deployment(authority);
    const bound = 'http://127.0.0.1:4567';
    Object.assign(second.cache, { fallbackOrigin: bound });
    await second.publish(path, NOW + 3, true);
    expect(authority.commits).toHaveLength(2);
    await second.read(DAILY, path, NOW + 4);
    expect(renderedAddresses()).toStrictEqual([
      [`${origin}${path}`, 'published.test:8443', `${origin}${path}`],
      [`${origin}${path}`, 'published.test:8443', `${origin}${path}`],
      [`${bound}${path}`, '127.0.0.1:4567', `${bound}${path}`],
    ]);
    expect(authority.commits).toHaveLength(3);
  });

  it('recognizes an unchanged revision from the gateway as a standing GET without bytes', async () => {
    const { cache, publish } = deployment(fakeAuthority(SCOPE, { handsBackRecords: 'revision' }));
    const committed = vi.spyOn(cache.host, 'commit');
    await publish(FEED);
    // The gateway returns the revisions and condemnation. Only the cache host derives standing.
    expect(committed.mock.settledResults[0]).toStrictEqual({
      type: 'fulfilled',
      value: { kind: 'published', generationId: 'generation-1', recordRevision: 1, standing: true },
    });
  });

  it('retires earlier GETs even when a commit returns only the record revision', async () => {
    const { cache, publish } = deployment();
    vi.spyOn(cache.host, 'commit').mockResolvedValueOnce({
      kind: 'published',
      generationId: 'large',
      recordRevision: 17,
    });
    const receipt = await publish(FEED);
    const { entryId } = await deriveEntry(SCOPE, {
      kind: 'app-route',
      route: FEED,
      pathname: FEED,
    });
    expect(receipt.published).toStrictEqual(new Map([[entryId, 17]]));
    expect(receipt.revision).toBeUndefined();
  });

  it.each([
    [FEED, FEED],
    [DAILY, '/daily/next'],
  ])('publishes %s from res.revalidate and serves that generation', async (route, path) => {
    const { read, publish, authority } = deployment();
    const receipt = await publish(path);
    expect(authority.commits).toHaveLength(1);
    expect(authority.invalidations).toStrictEqual([]);
    const { entryId } = await deriveEntry(SCOPE, { kind: 'app-route', route, pathname: path });
    expect(receipt.published).toStrictEqual(new Map([[entryId, 1]]));
    expect(receipt.revision).toBeUndefined();
    await expect(read(route, path, NOW + 1000)).resolves.toStrictEqual({ path, count: 1 });
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it.each(['reading', 'publishing'])(
    'streams another ID without waiting or publishing when the first body fills the budget while %s',
    async (stage) => {
      const { cache, requestRoute, read, authority, pending } = deployment();
      const gate = Promise.withResolvers<undefined>();
      const entered = Promise.withResolvers<true>();
      const headers = { 'cache-control': 's-maxage=3600' };
      const part = new Uint8Array(MAX_PACK_BYTES / 2 + 1);
      const lease = vi.spyOn(cache.host, 'startAttempt').mockImplementationOnce(async () => {
        if (stage === 'publishing') {
          entered.resolve(true);
          await gate.promise;
        }
        return { kind: 'busy' };
      });
      let offered = false;
      const first = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            if (!offered) {
              offered = true;
              controller.enqueue(part);
              return;
            }
            if (stage === 'reading') {
              entered.resolve(true);
              await gate.promise;
            }
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const cancel = vi.fn(() => gate.promise);
      const second = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            controller.enqueue(part);
          },
          pull(controller) {
            controller.close();
          },
          cancel,
        },
        { highWaterMark: 0 },
      );
      vi.mocked(invokeNodeHandler)
        .mockResolvedValueOnce(new Response(first, { headers }))
        .mockResolvedValueOnce(new Response(second, { headers }))
        .mockResolvedValueOnce(new Response('streamed', { headers }));
      const reading = requestRoute(DAILY, '/daily/large-first');
      const path = '/daily/large-second';
      try {
        await entered.promise;
        const answer = await requestRoute(DAILY, path);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(answer.headers.get('cache-control')).toContain('no-store');
        await expect(answer.text()).resolves.toBe('streamed');
        expect(lease).toHaveBeenCalledTimes(stage === 'reading' ? 0 : 1);
      } finally {
        gate.resolve(undefined);
        await (await reading).body?.cancel();
        await Promise.all(pending);
      }
      expect(authority.commits).toHaveLength(0);
      // Pressure was local to those requests. Never record this as a dynamic route.
      const retried = await read(DAILY, path);
      await expect(read(DAILY, path, NOW + 1000)).resolves.toStrictEqual(retried);
      expect(authority.commits).toHaveLength(1);
    },
  );

  it('keeps unconfigured native GETs on the live URL and isolates their origins', async () => {
    const { cache, read, authority } = deployment();
    Object.assign(cache, { fallbackOrigin: null });
    const path = '/daily/next';
    const a = 'https://one.test:8443';
    const b = 'http://two.test';
    const first = await read(DAILY, `${a}${path}?view=small`, NOW, {
      host: 'elsewhere.test',
      'x-forwarded-host': 'elsewhere.test',
    });
    const second = await read(DAILY, b + path, NOW + 1);
    expect(first).not.toStrictEqual(second);
    await expect(read(DAILY, a + path, NOW + 2)).resolves.toStrictEqual(first);
    await expect(read(DAILY, b + path, NOW + 3)).resolves.toStrictEqual(second);
    expect(renderedAddresses()).toStrictEqual([
      [a + path, 'one.test:8443', a + path],
      [b + path, 'two.test', b + path],
    ]);
    expect(authority.commits).toHaveLength(2);
  });

  it('invalidates an unconfigured native fallback without using the API request to choose its URL', async () => {
    const { cache, authority, publish, read } = deployment();
    Object.assign(cache, { fallbackOrigin: null });
    const path = '/daily/next';
    await publish(path, NOW, true);
    expect(authority.invalidations).toHaveLength(0);
    const other = `https://elsewhere.test${path}`;
    const fromOther = await read(DAILY, other, NOW + 1);
    const first = await read(DAILY, path, NOW + 1);
    await publish(path, NOW + 2, true);
    expect(authority.invalidations).toHaveLength(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
    const after = await read(DAILY, path, NOW + 3);
    expect(after).not.toStrictEqual(first);
    await expect(read(DAILY, path, NOW + 4)).resolves.toStrictEqual(after);
    await expect(read(DAILY, other, NOW + 4)).resolves.toStrictEqual(fromOther);
    await publish('/daily/other', NOW + 5);
    expect(authority.commits).toHaveLength(3);
    const here = `https://app.test${path}`;
    expect(renderedAddresses()).toStrictEqual([
      [other, 'elsewhere.test', other],
      [here, 'app.test', here],
      [here, 'app.test', here],
    ]);
  });

  it('refreshes cached data on the live GET after an unconfigured native revalidation', async () => {
    const { cache, publish, read } = deployment();
    Object.assign(cache, { fallbackOrigin: null });
    const kinds: (string | undefined)[] = [];
    vi.mocked(invokeNodeHandler).mockImplementation(({ run }) => {
      assert.isDefined(run);
      return run(() => {
        kinds.push(currentRegeneration()?.kind);
        return Promise.resolve(
          Response.json({ count: kinds.length }, { headers: { 'cache-control': 's-maxage=60' } }),
        );
      });
    });
    const path = '/daily/next';
    await read(DAILY, path);
    await publish(path, NOW + 1);
    expect(kinds).toStrictEqual(['regeneration']);
    const refreshed = await read(DAILY, path, NOW + 2);
    await expect(read(DAILY, path, NOW + 3)).resolves.toStrictEqual(refreshed);
    expect(kinds).toStrictEqual(['regeneration', 'on-demand-route']);
  });

  it('reuses the refreshed live native fallback while the new record is still committing', async () => {
    const { cache, publish, read, requestRoute, pending } = deployment();
    Object.assign(cache, { fallbackOrigin: null });
    const path = '/daily/next';
    await read(DAILY, path);
    await publish(path, NOW + 1);
    const committing = Promise.withResolvers<true>();
    const release = Promise.withResolvers<true>();
    const commit = cache.host.commit.bind(cache.host);
    vi.spyOn(cache.host, 'commit').mockImplementationOnce(async (...args) => {
      committing.resolve(true);
      await release.promise;
      return commit(...args);
    });
    try {
      const refreshed = await requestRoute(DAILY, path, NOW + 2);
      await expect(refreshed.json()).resolves.toStrictEqual({ path, count: 2 });
      await committing.promise;
      const next = await requestRoute(DAILY, path, NOW + 3);
      await expect(next.json()).resolves.toStrictEqual({ path, count: 2 });
      expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
    } finally {
      release.resolve(true);
      await Promise.all(pending);
    }
  });

  it('never reads a live native fallback from the configured public origin partition', async () => {
    const authority = fakeAuthority(SCOPE, { handsBackRecords: true });
    const path = '/daily/next';
    const configured = deployment(authority);
    Object.assign(configured.cache, { fallbackOrigin: 'https://app.test' });
    await configured.read(DAILY, path);
    const live = deployment(authority);
    Object.assign(live.cache, { fallbackOrigin: null });
    await live.read(DAILY, path, NOW + 1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
    expect(authority.commits).toHaveLength(2);
  });

  it('remembers a private unconfigured native GET only on the origin that returned it', async () => {
    const { cache, read, authority } = deployment();
    Object.assign(cache, { fallbackOrigin: null });
    vi.mocked(invokeNodeHandler).mockImplementation(({ request }) => {
      const host = new URL(request.url).host;
      const headers = new Headers({ 'cache-control': 's-maxage=3600' });
      if (host === 'private.test') headers.set('set-cookie', 'lang=ja; Path=/');
      return Promise.resolve(Response.json({ host }, { headers }));
    });
    const path = '/daily/next';
    const a = `https://private.test${path}`;
    const b = `https://public.test${path}`;
    await expect(read(DAILY, a)).resolves.toStrictEqual({ host: 'private.test' });
    const shared = await read(DAILY, b, NOW + 1);
    expect(shared).toStrictEqual({ host: 'public.test' });
    await expect(read(DAILY, b, NOW + 2)).resolves.toStrictEqual(shared);
    await expect(read(DAILY, a, NOW + 3)).resolves.toStrictEqual({ host: 'private.test' });
    expect(authority.commits).toHaveLength(1);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(4);
  });
});

function renderedAddresses() {
  return vi.mocked(invokeNodeHandler).mock.calls.map(([{ request, requestMeta }]) => {
    const host = request.headers.get('host');
    return [request.url, host, requestMeta['initURL']];
  });
}
