import type { Prerender } from '@stayingupwind/core/bundle';
import { policyFromCacheControl } from '@stayingupwind/core/cache';
import { SCOPE_REVISION_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import type { CacheHost } from '../src/cache/host.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { handleRequest } from '../src/handle.ts';
import { type InvokeInput, invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';
import { type FakeAuthority, fakeAuthority } from './authority.ts';

/**
 * A page the build made whole, revalidated since and regenerated, asked for where the Function's
 * read of its record comes later than a document waits for one (`RECORD_DEADLINE_MS`), through the
 * real handlers: the document, the payload a client's router prefetches, and one segment of it.
 *
 * The build's output is what answers a record that came late. Where something in the deployment has
 * been invalidated since it went up, that output may be the one the invalidation replaced — the
 * page before its revalidation, or a whole payload of a page its regeneration made partial, which a
 * client's router takes for the page's own and prefetches nothing more of. There the read still in
 * flight is waited for, for a second in all, and a record that has not come by then is a render
 * of the request; a deployment nothing was invalidated in is answered from the build at once, as it
 * was.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

const SCOPE = 'dpl_lateRecordAfterInvalidation';
const T0 = 1_800_000_000_000;
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
const PAGE = '/static';
const ENTRY = { kind: 'app-page', route: PAGE, pathname: PAGE } as const;
/** A route handler the build rendered whole, and answers with its body. */
const FEED = '/feed';
/** Long enough ago that no request is held for it as it comes in (`catchUpWithScope`). */
const LONG_AGO = 1_000_000_000_000;
const INVALIDATED = { [SCOPE_REVISION_HEADER]: `3;${String(LONG_AGO)}` };
const NEVER_INVALIDATED = { [SCOPE_REVISION_HEADER]: '0;-' };
/** Past the 200 ms a document waits for its record, and within the second it waits after one. */
const LATE_MS = 400;
/** Past that second, by far. */
const LATER_MS = 1500;
/** What the longer wait comes to at the most, with room for a slow machine around it. */
const WITHIN_MS = 1800;
const BUILT_PAGE = '<html><body>Build-time content</body></html>';
const BUILT_PAYLOAD = '0:["Build-time content"]';
const REGENERATED_PAGE = '<html><body>Caller: none</body></html>';
const REGENERATED_PAYLOAD = '0:["Static shell, the request left out"]';
const REGENERATED_TREE = '0:{"tree":{"partial":true}}';
const RENDERED = 'rendered for the request';
const encoder = new TextEncoder();
const BUILT_FEED = '{"items":"built"}';
const blobs = new Map([
  ['built-feed', encoder.encode(BUILT_FEED)],
  ['built-page', encoder.encode(BUILT_PAGE)],
  ['built-payload', encoder.encode(BUILT_PAYLOAD)],
]);
const RSC = {
  header: 'rsc',
  varyHeader: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch',
  prefetchHeader: 'next-router-prefetch',
  prefetchSegmentHeader: 'next-router-segment-prefetch',
  prefetchSegmentSuffix: '.segment.rsc',
  prefetchSegmentDirSuffix: '.segments',
};

function prerender(pathname: string, fields: Partial<Prerender>): Prerender {
  return { id: pathname, pathname, route: PAGE, parentOutputId: PAGE, groupId: 1, ...fields };
}

/** A page the build made whole: its document, and its payload beside it, nothing postponed. */
function deployment(): Store {
  const shell = prerender(PAGE, {
    body: { sha256: 'built-page', byteLength: BUILT_PAGE.length, contentType: 'text/html' },
    initialHeaders: { 'content-type': 'text/html; charset=utf-8' },
  });
  const payload = prerender(`${PAGE}.rsc`, {
    body: {
      sha256: 'built-payload',
      byteLength: BUILT_PAYLOAD.length,
      contentType: 'text/x-component',
    },
  });
  const feed = prerender(FEED, {
    route: FEED,
    parentOutputId: FEED,
    body: { sha256: 'built-feed', byteLength: BUILT_FEED.length, contentType: 'application/json' },
    initialHeaders: { 'content-type': 'application/json' },
  });
  const prerenders = [shell, payload, feed];
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '', cacheComponents: true },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
        rsc: RSC,
      },
      entrypoints: [
        { id: PAGE, kind: 'app-page', pathname: PAGE },
        { id: FEED, kind: 'app-route', pathname: FEED },
      ],
    },
    pathnames: [PAGE, FEED],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map([[PAGE, { pages: new Map([[PAGE, shell]]), patterns: [] }]]),
    prerendersById: new Map(prerenders.map((each) => [each.id, each])),
    prerendersByPathname: new Map(prerenders.map((each) => [each.pathname, each])),
    readBlob: (sha256: string) => blobs.get(sha256),
    tryReadBlob: (sha256: string) => blobs.get(sha256),
  } as unknown as Store;
}

const page: NodeHandler = () => Promise.resolve();
const app: AppModule = {
  entries: { [PAGE]: () => ({ handler: page }), [FEED]: () => ({ handler: page }) },
};

/** How the gateway answers a read of the record: after a while, never, or with a failure. */
type RecordAnswer = 'failure' | 'never' | { readonly afterMs: number };

interface Deployment {
  readonly runtime: CacheRuntime;
  readonly authority: FakeAuthority;
  /** Whether the gateway has answered a read of the record yet. */
  readonly answered: () => boolean;
}

/**
 * The deployment after its page was revalidated and regenerated: the record names the generation
 * the regeneration made, stored with its payload and its route tree, and is read as `answer` says.
 */
async function regenerated(
  answer: RecordAnswer,
  {
    revalidate = 900,
    expire = 31_536_000,
    cacheTimestamp = T0 - 10_000,
    newerNever = false,
    movedRevision = false,
  } = {},
): Promise<Deployment> {
  const authority = fakeAuthority(SCOPE);
  await authority.record(
    ENTRY,
    {
      cacheTimestamp,
      policy: policyFromCacheControl({ revalidate, expire }),
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      tags: [],
      stored: new Map([
        ['rsc', encoder.encode(REGENERATED_PAYLOAD)],
        ['segment:/_tree', encoder.encode(REGENERATED_TREE)],
      ]),
    },
    encoder.encode(REGENERATED_PAGE),
    'runtime',
  );
  let answered = false;
  const fetchImpl = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (movedRevision && pathname.endsWith('/tags/delta')) {
      return Response.json({
        ok: true,
        result: { revision: 7, floor: 0, truncated: false, tags: [] },
      });
    }
    if (!pathname.endsWith('/record')) {
      return authority.fetchImpl(request);
    }
    if (answer === 'never') {
      // Until the read is called off, which this suite never waits for.
      return new Promise<Response>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => {
          reject(new Error('called off'));
        });
      });
    }
    if (answer === 'failure') {
      answered = true;
      return Response.json(
        { ok: false, error: { code: 'unavailable', message: 'the gateway failed' } },
        { status: 503 },
      );
    }
    await new Promise((resolve) => {
      setTimeout(resolve, answer.afterMs);
    });
    answered = true;
    return authority.fetchImpl(request);
  };
  const created = createCacheRuntime({ env: ENV, now: () => T0, fetchImpl });
  if (created === undefined) {
    throw new Error('the runtime was not configured');
  }
  // A host that keeps a copy nearer than its read, and is never done looking for a later one in it.
  const runtime = newerNever ? lookingForever(created) : created;
  if (movedRevision) {
    // Brought up to where the scope stands: a revision its seed and commits moved, and no tag.
    await runtime.tags.sync(runtime.host, T0, { force: true });
  }
  return { runtime, authority, answered: () => answered };
}

/** A host's look for a later record than the one read, never answered. */
function neverNewer(): Promise<undefined> {
  return new Promise<undefined>(() => {
    // What asks for it gives up on its own deadline.
  });
}

/** `runtime`, its host asked for a later record than the one read, and never answering. */
function lookingForever(runtime: CacheRuntime): CacheRuntime {
  const readNewerRecord: CacheHost['readNewerRecord'] = neverNewer;
  const host = new Proxy(runtime.host, {
    get(target, property, receiver) {
      if (property === 'readNewerRecord') return readNewerRecord;
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
  return { ...runtime, host };
}

async function ask(
  deployed: Deployment,
  headers: Record<string, string>,
  { path = PAGE, wallClock = false } = {},
): Promise<{ readonly response: Response; readonly tookMs: number; readonly answered: boolean }> {
  const began = performance.now();
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${path}`, { headers }),
    waitUntil: () => {
      // What is left behind the answer is the read's own, and nothing here waits on it.
    },
    cache: deployed.runtime,
    // A request is judged by the wall clock where its host hands it no clock of its own.
    ...(!wallClock && { clock: T0 }),
  });
  return { response, tookMs: performance.now() - began, answered: deployed.answered() };
}

/** A render of the request, a new one each time it is asked for; dynamic, as a capture finds it. */
function rendered(): Promise<Response> {
  return Promise.resolve(new Response(RENDERED));
}

/** A route handler's answer, compressed, and one a shared cache may keep. */
function encodedFeed(): Promise<Response> {
  return Promise.resolve(
    new Response('gzipped bytes', {
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        'cache-control': 's-maxage=60',
      },
    }),
  );
}

const CAPTURED_SHELL = '<html><body>Static shell</body></html>';
const CAPTURED_STATE = 'the postponed state the capture left';
const CAPTURED_TREE = '0:{"tree":{"captured":true}}';
const RESUMED = 'Caller: first';

/**
 * The page rendered as a regeneration renders it, captured as Next.js hands its render to its host
 * (`onCacheEntry`): its shell, the state its request data was left in, its route tree. A render
 * with no such hook is a visitor's resume of that state.
 */
async function capturing(call: InvokeInput): Promise<Response> {
  const onCacheEntry = call.requestMeta['onCacheEntry'] as
    | ((entry: unknown, meta: unknown) => Promise<boolean> | boolean)
    | undefined;
  if (onCacheEntry === undefined) {
    return new Response(RESUMED);
  }
  await onCacheEntry(
    {
      value: {
        kind: 'APP_PAGE',
        html: { toUnchunkedString: () => CAPTURED_SHELL },
        rscData: encoder.encode('0:["captured payload"]'),
        headers: { 'content-type': 'text/html' },
        status: 200,
        postponed: CAPTURED_STATE,
        segmentData: new Map([['/_tree', encoder.encode(CAPTURED_TREE)]]),
      },
      cacheControl: { revalidate: 900, expire: 31_536_000 },
    },
    { url: call.url },
  );
  return new Response(null);
}

const DOCUMENT = { accept: 'text/html' };
const PREFETCH = { rsc: '1', 'next-router-prefetch': '1' };
const TREE = { ...PREFETCH, 'next-router-segment-prefetch': '/_tree' };

describe('a record that came late, where something in the deployment has been invalidated', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
    vi.mocked(invokeNodeHandler).mockImplementation(rendered);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it.each([
    ['document', DOCUMENT, REGENERATED_PAGE],
    ['prefetched payload', PREFETCH, REGENERATED_PAYLOAD],
    ['prefetched route tree', TREE, REGENERATED_TREE],
  ] as const)(
    "is waited for, and the regenerated %s answers rather than the build's",
    async (_what, headers, expected) => {
      const deployed = await regenerated({ afterMs: LATE_MS });

      const { response, tookMs } = await ask(deployed, { ...INVALIDATED, ...headers });

      await expect(response.text()).resolves.toBe(expected);
      expect(response.headers.get('x-nextjs-cache')).not.toBe('MISS');
      expect(tookMs).toBeGreaterThanOrEqual(LATE_MS - 50);
      expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
    },
  );

  it('is waited for where only this isolate knows of the invalidation', async () => {
    const deployed = await regenerated({ afterMs: LATE_MS });
    // This isolate revalidated the path itself; the request says nothing of its scope.
    deployed.runtime.tags.applyLocal(['_N_T_/static'], { staleAt: T0 - 500, hardExpireAt: null });

    const { response } = await ask(deployed, DOCUMENT);

    await expect(response.text()).resolves.toBe(REGENERATED_PAGE);
  });

  it.each([
    ['never answers', 'never'],
    ['fails', 'failure'],
  ] as const)(
    "is a render at a miss, not the build's output, where the gateway %s",
    async (_how, answer) => {
      const deployed = await regenerated(answer);

      for (const headers of [DOCUMENT, PREFETCH]) {
        const { response, tookMs } = await ask(deployed, { ...INVALIDATED, ...headers });

        await expect(response.text()).resolves.toBe(RENDERED);
        expect(response.headers.get('x-nextjs-cache')).toBe('MISS');
        expect(tookMs).toBeLessThan(WITHIN_MS);
      }

      // Each a capture that found the page dynamic here, then the request rendered as it came.
      expect(vi.mocked(invokeNodeHandler)).toHaveBeenCalledTimes(4);
    },
  );

  it('serves a stale record that came within the second, whatever a later one keeps it waiting for', async () => {
    // Read at 900 ms: the host's look for a later copy has the 100 ms left of the second, and no more.
    const deployed = await regenerated({ afterMs: 900 }, { revalidate: 1, newerNever: true });

    const { response, tookMs } = await ask(deployed, { ...INVALIDATED, ...DOCUMENT });

    await expect(response.text()).resolves.toBe(REGENERATED_PAGE);
    expect(response.headers.get('x-nextjs-cache')).toBe('STALE');
    expect(tookMs).toBeLessThan(WITHIN_MS);
    expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
  });

  it('takes a record that expired while a later one was looked for down the expired path', async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(capturing);
    // Made 1.3 s before it is read at 300 ms: stale then, and expired at 2 s, while the host is
    // still looking for a later one in what is left of the second.
    const deployed = await regenerated(
      { afterMs: 300 },
      { revalidate: 1, expire: 2, cacheTimestamp: Date.now() - 1300, newerNever: true },
    );

    const { response } = await ask(deployed, { ...INVALIDATED, ...DOCUMENT }, { wallClock: true });
    await response.text();

    expect(response.headers.get('x-nextjs-cache')).not.toBe('STALE');
    // Regenerated in front of the answer, as an expired record is: the page was rendered.
    expect(vi.mocked(invokeNodeHandler).mock.calls.length).toBeGreaterThan(0);
  });

  it("leaves a route handler's render as it stands, its encoding with it", async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(encodedFeed);
    const deployed = await regenerated('never');

    const { response } = await ask(deployed, INVALIDATED, { path: FEED });

    await expect(response.text()).resolves.toBe('gzipped bytes');
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.get('x-nextjs-cache')).toBe('MISS');
    expect(vi.mocked(invokeNodeHandler)).toHaveBeenCalledTimes(1);
  });

  it('completes the page it renders for the visitor, from the state its capture left', async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(capturing);
    const deployed = await regenerated('never');

    const { response } = await ask(deployed, { ...INVALIDATED, ...DOCUMENT });
    const body = await response.text();

    expect(body).toContain(CAPTURED_SHELL.replace('</body></html>', ''));
    expect(body).toContain(RESUMED);
    expect(body).not.toContain('Build-time content');
    expect(response.headers.get('x-nextjs-cache')).toBe('MISS');

    const resumed = vi
      .mocked(invokeNodeHandler)
      .mock.calls.map(([call]) => call.requestMeta['postponed']);

    expect(resumed).toContain(CAPTURED_STATE);
  });

  it("sends a segment prefetch its segment of the page's render, not a render of the segment", async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(capturing);
    const deployed = await regenerated('never');

    const { response } = await ask(deployed, { ...INVALIDATED, ...TREE });

    await expect(response.text()).resolves.toBe(CAPTURED_TREE);
    expect(response.headers.get('x-nextjs-cache')).toBe('MISS');

    const segmentRenders = vi
      .mocked(invokeNodeHandler)
      .mock.calls.filter(([call]) => call.request.headers.has('next-router-segment-prefetch'));

    expect(segmentRenders).toHaveLength(0);
  });

  it('waits a second in all for a read later still, then renders', async () => {
    const deployed = await regenerated({ afterMs: LATER_MS });

    const { response, tookMs, answered } = await ask(deployed, { ...INVALIDATED, ...DOCUMENT });

    await expect(response.text()).resolves.toBe(RENDERED);
    expect(answered).toBe(false);
    expect(tookMs).toBeGreaterThanOrEqual(900);
    expect(tookMs).toBeLessThan(WITHIN_MS);
  });
});

describe('a record that came late, in a deployment nothing was invalidated in', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it.each([
    ['says so', NEVER_INVALIDATED],
    ['says nothing of its scope', {}],
  ] as const)(
    'is answered from the build at once, as before, where the request %s',
    async (_how, scope) => {
      const deployed = await regenerated({ afterMs: LATER_MS });

      for (const [headers, expected] of [
        [DOCUMENT, BUILT_PAGE],
        [PREFETCH, BUILT_PAYLOAD],
      ] as const) {
        const { response, answered } = await ask(deployed, { ...scope, ...headers });

        await expect(response.text()).resolves.toBe(expected);
        expect(response.headers.get('x-nextjs-cache')).toBe('HIT');
        // Answered before the read was: nothing waited on it past the deadline it always had.
        expect(answered).toBe(false);
      }

      expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
    },
  );

  it('is answered from the build at once where the scope moved for a seed or a commit', async () => {
    const deployed = await regenerated({ afterMs: LATER_MS }, { movedRevision: true });

    const { response, answered } = await ask(deployed, DOCUMENT);

    expect(deployed.runtime.tags.revision).toBe(7);
    expect(deployed.runtime.tags.knowsOfInvalidation).toBe(false);
    await expect(response.text()).resolves.toBe(BUILT_PAGE);
    expect(answered).toBe(false);
  });
});

describe('a record that came in time', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is answered as it was, with nothing more asked, invalidated or not', async () => {
    const calls: string[][] = [];
    for (const scope of [INVALIDATED, NEVER_INVALIDATED]) {
      const deployed = await regenerated({ afterMs: 0 });

      const { response } = await ask(deployed, { ...scope, ...DOCUMENT });

      await expect(response.text()).resolves.toBe(REGENERATED_PAGE);

      calls.push(deployed.authority.calls);
    }

    expect(calls[0]).toStrictEqual(calls[1]);
  });
});
