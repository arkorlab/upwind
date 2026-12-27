import { hostTagOf, implicitTagsFor, MAX_TAG_LENGTH } from '@stayingupwind/core/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { requestedEntryId } from '../../cache/src/function/entry-identity.ts';
import {
  type DataGetRequest,
  dataGetRequestSchema,
  type DataSetRequest,
  dataSetRequestSchema,
  invalidateRequestSchema,
  tagsGetRequestSchema,
} from '../../host/src/cache/gateway-contract.ts';
import { withRequestContext } from '../src/cache/context.ts';
import {
  configureCacheHandlers,
  PlatformFetchCache,
  useCacheHandler,
} from '../src/cache/handlers.ts';
import { hostTagsOf } from '../src/cache/host-tags.ts';
import { invalidateNow } from '../src/cache/invalidate.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { INVALIDATIONS_RECORDED_WITHIN_MS } from '../src/serve.ts';
import { inRequest, requestKeeping } from './request-context.ts';

/**
 * Tags longer than a host takes (`MAX_TAG_LENGTH`), which Next.js hands a cache all the same: the
 * one it derives from the path of a request, and one an application gives, percent-encoded. The
 * host here holds each call to the gateway's own contract, which refuses the whole of a call that
 * names one: a read under such a path was a miss, a value under such a tag was never kept, and an
 * invalidation of such a path was lost, with every tag invalidated beside it.
 */

// Nothing here renders; the bridge's own module needs workerd.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const SCOPE = 'scope-test';
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const MINUTE_SECONDS = 60;

/** A slug of thirty characters of Japanese, as the path of a request carries it. */
const SLUG = encodeURIComponent('あ'.repeat(30));
/** What Next.js asks a cache under for a request of `/posts/<SLUG>`: the route's tags, and its own. */
const SOFT_TAGS = implicitTagsFor('/posts/[slug]/page', `/posts/${SLUG}`);
const PATH_TAG = `_N_T_/posts/${SLUG}`;
/** A tag of thirty characters of Japanese, as Next.js encodes one an application gives. */
const LONG_TAG = `genre:${SLUG}`;

function result(value: unknown): Response {
  return Response.json({ ok: true, result: value });
}

function failure(status: number, message: string): Response {
  return Response.json({ ok: false, error: { code: 'invalid-request', message } }, { status });
}

/** The entry a value of `key` is kept as: a gateway's answer names it, or is another's. */
function entryIdOf(
  key: string,
  { kind, handler = 'default' }: Pick<DataGetRequest, 'handler' | 'kind'>,
): string {
  return requestedEntryId(SCOPE, kind === 'data:fetch' ? { kind, key } : { kind, key, handler });
}

interface Mark {
  readonly staleAt: number;
  readonly revision: number;
}

/** A call's shape in the gateway's contract. */
interface Shape<T> {
  readonly safeParse: (
    body: unknown,
  ) =>
    | { readonly success: true; readonly data: T }
    | { readonly success: false; readonly error: { readonly message: string } };
}

/** A gateway in memory: the values written to it, the tags invalidated, and what it refused. */
class Gateway {
  #revision = 1;
  readonly #values = new Map<string, DataSetRequest>();
  readonly refused: string[] = [];
  readonly marks = new Map<string, Mark>();

  readonly fetchImpl = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    const body: unknown = await request.json();
    /** The call as the contract reads it, or its refusal, as the gateway answers one. */
    const held = <T>(shape: Shape<T>, answer: (asked: T) => Response): Response => {
      const asked = shape.safeParse(body);
      if (asked.success) {
        return answer(asked.data);
      }
      this.refused.push(pathname);
      return failure(HTTP_BAD_REQUEST, asked.error.message);
    };
    if (pathname.endsWith('/tags/get')) {
      return held(tagsGetRequestSchema, ({ tags }) =>
        result({ tags: tags.flatMap((value) => this.#told(value)) }),
      );
    }
    if (pathname.endsWith('/invalidations')) {
      return held(invalidateRequestSchema, ({ tags }) =>
        this.#invalidate(tags.map(({ value }) => value)),
      );
    }
    return request.method === 'PUT'
      ? held(dataSetRequestSchema, (write) => this.#keep(write))
      : held(dataGetRequestSchema, (read) => this.#read(read));
  };

  #keep(write: DataSetRequest): Response {
    this.#revision += 1;
    const entryId = entryIdOf(write.key, write.entry);
    this.#values.set(entryId, write);
    return result({ entryId, generationId: 'written', revision: this.#revision });
  }

  #read(read: DataGetRequest): Response {
    const entryId = entryIdOf(read.key, read);
    const kept = this.#values.get(entryId);
    return kept === undefined
      ? failure(HTTP_NOT_FOUND, 'no such entry')
      : result({
          entryId,
          generationId: 'written',
          dependencyRevision: 1,
          entry: kept.entry,
          value: { kind: 'inline', base64: kept.valueBase64 },
        });
  }

  #told(value: string): unknown[] {
    const mark = this.marks.get(value);
    return mark === undefined
      ? []
      : [
          {
            tagId: `tag-${value}`,
            kind: 'next-implicit',
            value,
            revision: mark.revision,
            staleAt: mark.staleAt,
            hardExpireAt: mark.staleAt,
            meaning: 'immediate',
          },
        ];
  }

  #invalidate(values: string[]): Response {
    this.#revision += 1;
    const staleAt = Date.now();
    for (const value of values) {
      this.marks.set(value, { staleAt, revision: this.#revision });
    }
    return result({
      revision: this.#revision,
      affectedEntryIds: [],
      invalidations: values.map((value) => {
        return {
          invalidationId: `invalidation-${value}`,
          tagId: `tag-${value}`,
          value,
          staleAt,
          hardExpireAt: staleAt,
          meaning: 'immediate',
        };
      }),
    });
  }
}

/** An isolate of the Function over `gateway`, holding nothing yet. */
function isolate(gateway: Gateway): { runtime: CacheRuntime; logged: string[] } {
  const runtime = createCacheRuntime({
    env: ENV,
    now: () => Date.now(),
    fetchImpl: gateway.fetchImpl,
  });
  if (runtime === undefined) {
    throw new Error('no runtime');
  }
  const logged: string[] = [];
  vi.spyOn(runtime, 'log').mockImplementation((message) => {
    logged.push(message);
  });
  configureCacheHandlers(runtime);
  return { runtime, logged };
}

/** Keep what a `use cache` function returned, under `tags`. */
function keepUseCache(runtime: CacheRuntime, tags: string[]): Promise<void> {
  const entry = {
    value: new Blob(['kept']).stream(),
    tags,
    stale: MINUTE_SECONDS,
    timestamp: Date.now() - 1,
    expire: 10 * MINUTE_SECONDS,
    revalidate: MINUTE_SECONDS,
  };
  return inRequest(runtime, () => useCacheHandler('default').set('key', Promise.resolve(entry)));
}

/** Keep a `fetch`'s answer under `tags`. */
function keepFetch(runtime: CacheRuntime, tags: string[]): Promise<void> {
  const value = { kind: 'FETCH' as const, data: { body: 'kept' }, revalidate: MINUTE_SECONDS };
  return inRequest(runtime, () =>
    new PlatformFetchCache().set('key', value, { fetchCache: true, tags }),
  );
}

function readUseCache(runtime: CacheRuntime) {
  return inRequest(runtime, () => useCacheHandler('default').get('key', SOFT_TAGS));
}

function readFetch(runtime: CacheRuntime, tags: string[] = []) {
  return inRequest(runtime, () =>
    new PlatformFetchCache().get('key', { kind: 'FETCH', tags, softTags: SOFT_TAGS }),
  );
}

/** Later than anything kept before: what is invalidated now is younger than what is kept. */
async function aMomentOn(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 2);
  });
}

describe('the names a host is given for tags', () => {
  it('are the tags themselves while the host takes each, in the list Next.js handed over', () => {
    const tags = ['cms', `_N_T_/posts/${'a'.repeat(MAX_TAG_LENGTH - '_N_T_/posts/'.length)}`];

    expect(hostTagsOf(tags)).toBe(tags);
  });

  it('are digests of the longer ones alone, as the build’s seeds name them', async () => {
    expect(PATH_TAG.length).toBeGreaterThan(MAX_TAG_LENGTH);
    expect(LONG_TAG.length).toBeGreaterThan(MAX_TAG_LENGTH);
    expect(hostTagsOf(['cms', PATH_TAG, LONG_TAG])).toStrictEqual([
      'cms',
      await hostTagOf(PATH_TAG),
      await hostTagOf(LONG_TAG),
    ]);
  });
});

describe('a read under a path longer than a tag may be', () => {
  afterEach(() => {
    configureCacheHandlers(undefined);
  });

  it('is answered with the `use cache` value kept before it', async () => {
    const gateway = new Gateway();
    await keepUseCache(isolate(gateway).runtime, ['cms']);
    const { runtime, logged } = isolate(gateway);

    const found = await readUseCache(runtime);

    await expect(new Response(found?.value).text()).resolves.toBe('kept');
    expect(gateway.refused).toStrictEqual([]);
    expect(logged).toStrictEqual([]);
  });

  it('is answered with the `fetch` value kept before it', async () => {
    const gateway = new Gateway();
    await keepFetch(isolate(gateway).runtime, ['cms']);
    const { runtime, logged } = isolate(gateway);

    const found = await readFetch(runtime);

    expect(found?.value.data).toStrictEqual({ body: 'kept' });
    expect(gateway.refused).toStrictEqual([]);
    expect(logged).toStrictEqual([]);
  });

  it('says when the path was last invalidated', async () => {
    const gateway = new Gateway();
    const { runtime } = isolate(gateway);
    await inRequest(runtime, () => invalidateNow(runtime, [PATH_TAG]));
    isolate(gateway);

    const expiration = await useCacheHandler('default').getExpiration(SOFT_TAGS);

    expect(expiration).toBe(gateway.marks.get(await hostTagOf(PATH_TAG))?.staleAt);
    expect(expiration).toBeGreaterThan(0);
  });
});

describe('an invalidation of a path longer than a tag may be', () => {
  afterEach(() => {
    configureCacheHandlers(undefined);
  });

  it.each(['here', 'in another isolate'])('reaches what is kept under the path, %s', async (at) => {
    const gateway = new Gateway();
    const first = isolate(gateway);
    await keepUseCache(first.runtime, ['cms']);
    await keepFetch(first.runtime, ['cms']);
    await aMomentOn();

    await inRequest(first.runtime, () => new PlatformFetchCache().revalidateTag([PATH_TAG]));
    const { runtime } = at === 'here' ? first : isolate(gateway);

    await expect(readUseCache(runtime)).resolves.toBeUndefined();
    await expect(readFetch(runtime)).resolves.toBeNull();
    expect(first.logged).toStrictEqual([]);
  });

  it.each(['here', 'in another isolate'])('takes the tags beside it along, %s', async (at) => {
    const gateway = new Gateway();
    const first = isolate(gateway);
    await keepUseCache(first.runtime, ['cms']);
    await keepFetch(first.runtime, ['cms']);
    await aMomentOn();

    // Another page's path, and the tag of what is kept: `revalidatePath` beside `updateTag`.
    await inRequest(first.runtime, () =>
      useCacheHandler('default').updateTags([`${PATH_TAG}-2`, 'cms']),
    );
    const { runtime } = at === 'here' ? first : isolate(gateway);

    await expect(readUseCache(runtime)).resolves.toBeUndefined();
    await expect(readFetch(runtime)).resolves.toBeNull();
    expect(gateway.refused).toStrictEqual([]);
  });

  it('leaves alone what is kept under another path that begins the same', async () => {
    const gateway = new Gateway();
    const { runtime } = isolate(gateway);
    await keepUseCache(runtime, ['cms']);
    await aMomentOn();

    await inRequest(runtime, () => invalidateNow(runtime, [`${PATH_TAG}-2`]));

    await expect(readUseCache(runtime)).resolves.toBeDefined();
  });

  it('is told to the edge by the names its records carry', async () => {
    const gateway = new Gateway();
    const { runtime } = isolate(gateway);
    const kept: Promise<unknown>[] = [];
    const request = requestKeeping(runtime, kept);

    await withRequestContext(request, () =>
      useCacheHandler('default').updateTags([PATH_TAG, 'cms']),
    );
    await request.invalidated.recorded(INVALIDATIONS_RECORDED_WITHIN_MS);
    await Promise.all(kept);

    expect([...request.invalidated.tags]).toStrictEqual([await hostTagOf(PATH_TAG), 'cms']);
  });
});

describe('a `fetch` value under a tag longer than a host takes', () => {
  afterEach(() => {
    configureCacheHandlers(undefined);
  });

  it('is kept, and invalidated by that tag', async () => {
    const gateway = new Gateway();
    const first = isolate(gateway);
    await keepFetch(first.runtime, [LONG_TAG]);
    const { runtime } = isolate(gateway);
    const before = await readFetch(runtime, [LONG_TAG]);
    await aMomentOn();

    await inRequest(runtime, () => new PlatformFetchCache().revalidateTag(LONG_TAG));

    expect(before?.value.data).toStrictEqual({ body: 'kept' });
    await expect(readFetch(runtime, [LONG_TAG])).resolves.toBeNull();
    expect(gateway.refused).toStrictEqual([]);
    expect(first.logged).toStrictEqual([]);
  });
});

describe('a `use cache` value under a tag longer than a host takes', () => {
  afterEach(() => {
    configureCacheHandlers(undefined);
  });

  it('is read back as Next.js handed it over, by the tags it was given', async () => {
    const gateway = new Gateway();
    const first = isolate(gateway);
    await keepUseCache(first.runtime, ['cms', LONG_TAG]);
    const { runtime, logged } = isolate(gateway);

    const found = await readUseCache(runtime);

    // Next.js looks for a tag its request has just invalidated on the value by the tag's own name.
    expect(found?.tags).toStrictEqual(['cms', LONG_TAG]);
    await expect(new Response(found?.value).text()).resolves.toBe('kept');
    expect(gateway.refused).toStrictEqual([]);
    expect([...first.logged, ...logged]).toStrictEqual([]);
  });

  it.each(['here', 'in another isolate'])('is invalidated by that tag, %s', async (at) => {
    const gateway = new Gateway();
    const first = isolate(gateway);
    await keepUseCache(first.runtime, [LONG_TAG]);
    await aMomentOn();

    await inRequest(first.runtime, () => useCacheHandler('default').updateTags([LONG_TAG]));
    const { runtime } = at === 'here' ? first : isolate(gateway);

    await expect(readUseCache(runtime)).resolves.toBeUndefined();
  });

  it('is told from a value of an application that names its tags as digests itself', async () => {
    const gateway = new Gateway();
    const tags = [await hostTagOf(LONG_TAG)];
    await keepUseCache(isolate(gateway).runtime, tags);
    const { runtime } = isolate(gateway);

    const found = await readUseCache(runtime);

    expect(found?.tags).toStrictEqual(tags);
    await expect(new Response(found?.value).text()).resolves.toBe('kept');
  });
});
