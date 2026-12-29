import { deriveEntry, NEXT_INFINITE_SECONDS } from '@stayingupwind/core/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type DataGetResponse,
  dataGetRequestSchema,
  dataSetRequestSchema,
  invalidateRequestSchema,
} from '../../host/src/cache/gateway-contract.ts';
import { nowMs, withClock } from '../src/cache/clock.ts';
import { withRequestContext } from '../src/cache/context.ts';
import {
  configureCacheHandlers,
  PlatformFetchCache,
  useCacheHandler,
} from '../src/cache/handlers.ts';
import { createCacheRuntime } from '../src/cache/runtime.ts';
import { requestKeeping } from './request-context.ts';

/**
 * Lifetimes and windows without an end, as Next.js hands them to its cache handlers: 16.2 an
 * application's `Infinity` as it is, and every release a `revalidateTag` whose profile has no
 * `expire`. The host is asked over JSON, under the contract it holds a request to, and answers an
 * invalidation as the authority records one.
 */

const NOW = 1_800_000_000_000;
const SOON_MS = 2000;
const YEAR_MS = 31_536_000_000;
const MS_PER_SECOND = 1000;
const HTTP_NOT_FOUND = 404;
const SCOPE = 'unbounded-test';
const KEY = 'cached-function';
const TAG = 'posts';
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
/** What Next.js's `use cache` wrapper takes for an entry to serve and to compute again behind. */
const REVALIDATE_NOW = -1;

function result(value: unknown): Response {
  return Response.json({ ok: true, result: value });
}

function gateway() {
  const stored = new Map<string, DataGetResponse>();
  const windows: (number | undefined)[] = [];
  let revision = 0;
  const invalidate = async (request: Request): Promise<Response> => {
    const asked = invalidateRequestSchema.parse(await request.json());
    windows.push(asked.expire);
    revision += 1;
    const staleAt = nowMs();
    const expire = asked.expire ?? 0;
    return result({
      revision,
      affectedEntryIds: [],
      invalidations: asked.tags.map(({ value }) => {
        return {
          invalidationId: `invalidation-${revision}`,
          tagId: `tag-${value}`,
          value,
          staleAt,
          hardExpireAt: staleAt + expire * MS_PER_SECOND,
          meaning: expire === 0 ? 'immediate' : 'swr',
        };
      }),
    });
  };
  const write = async (request: Request): Promise<Response> => {
    const { entry, key, valueBase64 } = dataSetRequestSchema.parse(await request.json());
    const { entryId } = await deriveEntry(SCOPE, { kind: entry.kind, key, handler: entry.handler });
    revision += 1;
    const generationId = `generation-${revision}`;
    const value = { kind: 'inline', base64: valueBase64 } as const;
    stored.set(key, { entryId, generationId, dependencyRevision: revision, entry, value });
    return result({ entryId, generationId, revision });
  };
  const fetchImpl = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith('/tags/get')) return result({ tags: [] });
    if (pathname.endsWith('/invalidations')) return invalidate(request);
    if (request.method === 'PUT') return write(request);
    const { key } = dataGetRequestSchema.parse(await request.json());
    const value = stored.get(key);
    return value === undefined ? new Response(null, { status: HTTP_NOT_FOUND }) : result(value);
  };
  return { fetchImpl, windows };
}

function harness() {
  const { fetchImpl, windows } = gateway();
  const runtime = createCacheRuntime({ env: ENV, now: nowMs, fetchImpl });
  if (runtime === undefined) throw new Error('no runtime');
  const log = vi.spyOn(runtime, 'log').mockImplementation(vi.fn());
  configureCacheHandlers(runtime);
  const behind: Promise<unknown>[] = [];
  /** `work` in a request of its own, made at the moment `at`. */
  const request = <T>(at: number, work: () => Promise<T>): Promise<T> => {
    const context = { ...requestKeeping(runtime, behind), startedAt: at };
    return withClock(at, () => withRequestContext(context, work));
  };
  return {
    log,
    windows,
    request,
    /** The same, until what the request left behind it has landed as well. */
    landed: async (at: number, work: () => Promise<unknown>): Promise<void> => {
      await request(at, work);
      await Promise.all(behind.splice(0));
    },
  };
}

function writeCached(lifetime: { expire: number; revalidate: number; stale: number }) {
  return useCacheHandler('default').set(
    KEY,
    Promise.resolve({
      ...lifetime,
      value: new Blob(['kept']).stream(),
      tags: [TAG],
      timestamp: NOW,
    }),
  );
}

async function readCached() {
  const entry = await useCacheHandler('default').get(KEY, []);
  return (
    entry && {
      expire: entry.expire,
      revalidate: entry.revalidate,
      stale: entry.stale,
      value: await new Response(entry.value).text(),
    }
  );
}

describe('a lifetime without an end', () => {
  afterEach(() => {
    configureCacheHandlers(undefined);
  });

  it('is kept with a `use cache` value, and handed back as Next.js counts it', async () => {
    const h = harness();
    await h.landed(NOW, () =>
      writeCached({ stale: Infinity, revalidate: Infinity, expire: Infinity }),
    );

    await expect(h.request(NOW + YEAR_MS, readCached)).resolves.toStrictEqual({
      stale: NEXT_INFINITE_SECONDS,
      revalidate: NEXT_INFINITE_SECONDS,
      expire: NEXT_INFINITE_SECONDS,
      value: 'kept',
    });
    expect(h.log).not.toHaveBeenCalled();
  });

  it('is kept with an `unstable_cache` value', async () => {
    const h = harness();
    const data = { headers: {}, body: '"kept"', status: 200, url: '' };
    const cache = new PlatformFetchCache();
    const value = { kind: 'FETCH', data, revalidate: Infinity } as const;
    await h.landed(NOW, () => cache.set(KEY, value, { fetchCache: true, tags: [TAG] }));

    await expect(
      h.request(NOW + YEAR_MS, () => cache.get(KEY, { kind: 'FETCH', revalidate: Infinity })),
    ).resolves.toStrictEqual({
      value: { kind: 'FETCH', data, revalidate: NEXT_INFINITE_SECONDS },
      lastModified: NOW,
    });
    expect(h.log).not.toHaveBeenCalled();
  });
});

describe('the window of an invalidation', () => {
  type Durations = Parameters<ReturnType<typeof useCacheHandler>['updateTags']>[1];

  afterEach(() => {
    configureCacheHandlers(undefined);
  });

  /** The windows the host is asked for, and what a read finds of the value `at` that moment. */
  async function readAfter(asked: readonly Durations[], at: number) {
    const h = harness();
    const endless = { revalidate: NEXT_INFINITE_SECONDS, expire: NEXT_INFINITE_SECONDS };
    await h.landed(NOW, () => writeCached({ stale: 300, ...endless }));
    const handler = useCacheHandler('default');
    await h.landed(NOW + 1, () =>
      Promise.all(asked.map((durations) => handler.updateTags([TAG], durations))),
    );
    const read = await h.request(at, readCached);

    expect(h.log).not.toHaveBeenCalled();

    return { windows: h.windows, revalidate: read?.revalidate };
  }

  it.each<{ name: string; durations: Durations }>([
    { name: 'a profile without an `expire`', durations: {} },
    { name: 'a profile whose `expire` is `Infinity`', durations: { expire: Infinity } },
    {
      name: 'a profile whose `expire` Next.js wrote as its own',
      durations: { expire: NEXT_INFINITE_SECONDS },
    },
  ])('has no end for $name', async ({ durations }) => {
    await expect(readAfter([durations], NOW + YEAR_MS)).resolves.toStrictEqual({
      windows: [NEXT_INFINITE_SECONDS],
      revalidate: REVALIDATE_NOW,
    });
  });

  it('ends where the profile’s `expire` says', async () => {
    const asked = [{ expire: 60 }];

    await expect(readAfter(asked, NOW + SOON_MS)).resolves.toStrictEqual({
      windows: [60],
      revalidate: REVALIDATE_NOW,
    });
    await expect(readAfter(asked, NOW + YEAR_MS)).resolves.toStrictEqual({
      windows: [60],
      revalidate: undefined,
    });
  });

  it.each<{ name: string; durations: Durations }>([
    { name: 'no profile, as `updateTag` has none', durations: undefined },
    { name: 'an `expire` of zero', durations: { expire: 0 } },
  ])('is none for $name', async ({ durations }) => {
    await expect(readAfter([durations], NOW + SOON_MS)).resolves.toStrictEqual({
      windows: [undefined],
      revalidate: undefined,
    });
  });

  /** The one that takes effect at once is not answered by the call of the other. */
  it('is each call’s own where one turn asks for two', async () => {
    const { windows, revalidate } = await readAfter([{}, { expire: 0 }], NOW + SOON_MS);

    expect(new Set(windows)).toStrictEqual(new Set([NEXT_INFINITE_SECONDS, undefined]));
    expect(revalidate).toBeUndefined();
  });
});
