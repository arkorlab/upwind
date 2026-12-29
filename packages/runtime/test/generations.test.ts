import { type DeploymentBundle, type Prerender } from '@stayingupwind/core/bundle';
import {
  deriveEntry,
  MAX_TAGS_PER_ENTRY,
  policyFromCacheControl,
  type RouteEntryDescriptor,
} from '@stayingupwind/core/cache';
import {
  CACHE_OUTCOME_HEADER,
  CACHE_ROUTE_HEADER,
  CACHE_UPGRADE_HEADER,
  GENERATION_HEADER,
  KEPT_GENERATION_HEADER,
  REGENERATE_HEADER,
} from '@stayingupwind/core/paas';
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';

import { seedRouteFor } from '../../host/src/bundle/index.ts';
import type { NodeHandler } from '../src/app-module.ts';
import { MAX_CAPTURED_BYTES } from '../src/cache/capture.ts';
import { nowMs, withClock } from '../src/cache/clock.ts';
import type { FetchLike } from '../src/cache/host.ts';
import { regenerate } from '../src/cache/regenerate.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { delivered } from '../src/delivery.ts';
import {
  type GenerationSource,
  handleForeground,
  serveFromGeneration,
} from '../src/generations.ts';
import * as native from '../src/native/delivery.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { serveRsc } from '../src/outputs.ts';
import { documentGenerationSource } from '../src/pages-fallback.ts';
import { withRoutingHeaders } from '../src/routing-headers.ts';
import type { RoutedInput } from '../src/serve.ts';
import type { Store } from '../src/store.ts';
import { type FakeAuthority, fakeAuthority } from './authority.ts';

/**
 * What the deployment's Worker answers from an entry's generation, against an authority in
 * memory: the one a regeneration publishes, the one the build's seed put there, and how the two
 * agree with what the handler itself answered.
 */

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

const SCOPE = 'dpl_generationsUnderTest0';
const HOST = 'https://app.test';
const SECOND = 1000;
const YEAR = 366 * 24 * 60 * 60 * SECOND;
const T0 = 1_800_000_000_000;
const ISR = 's-maxage=60, stale-while-revalidate=31535940';
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
/** Nothing here runs a handler: the bridge that would is replaced, and says what it answers. */
const handler: NodeHandler = () => Promise.reject(new Error('the bridge is replaced'));

function runtimeFor(authority: FakeAuthority): CacheRuntime {
  const runtime = createCacheRuntime({ env: ENV, now: nowMs, fetchImpl: authority.fetchImpl });
  if (runtime === undefined) {
    throw new Error('the runtime was not configured');
  }
  return runtime;
}

/**
 * The shell the build made of a route's class, without a body: what makes its members the cache's
 * to answer, where a route the build prerendered nothing of is rendered for every request.
 */
function routeShell(route: string): { pages: Map<string, Prerender>; patterns: unknown[] } {
  const prerender: Prerender = {
    id: route,
    pathname: route,
    route,
    parentOutputId: route,
    groupId: 1,
  };
  return { pages: new Map(), patterns: [{ pattern: /^\//u, prerender }] };
}

/** A deployment whose routes are these entrypoints, each with its class's shell and nothing else. */
function storeOf(entrypoints: readonly { pathname: string; kind: string }[]): Store {
  return {
    manifest: { buildId: 'build', entrypoints, config: { basePath: '', i18n: null } },
    prerendersByPathname: new Map<string, Prerender>(),
    shellsByRoute: new Map(entrypoints.map(({ pathname }) => [pathname, routeShell(pathname)])),
  } as unknown as Store;
}

/** A request for `path`, the work it leaves behind collected in `pending`. */
function routed(
  runtime: CacheRuntime,
  path: string,
  pending: Promise<unknown>[],
  method = 'GET',
): RoutedInput {
  const request = new Request(`${HOST}${path}`, { method });
  return {
    app: { entries: {} },
    edge: { entries: {} },
    request,
    waitUntil: (promise) => {
      pending.push(promise);
    },
    cache: runtime,
    initURL: request.url,
    run: (work) => work(),
  };
}

/** What the bridge answers, made afresh for every call: a body is read once. */
function answering(body: string | null, init: ResponseInit): () => Promise<Response> {
  return () => Promise.resolve(new Response(body, init));
}

/**
 * Every piece of work handed to the runtime settled, and whatever that work handed on in turn: a
 * regeneration hands its publish on once its render is made.
 */
async function settle(pending: readonly Promise<unknown>[]): Promise<void> {
  for (let settled = 0; settled < pending.length;) {
    const batch = pending.slice(settled);
    settled = pending.length;
    await Promise.all(batch);
  }
}

async function serve(
  runtime: CacheRuntime,
  store: Store,
  source: GenerationSource,
  now: number,
): Promise<Response | undefined> {
  const pending: Promise<unknown>[] = [];
  const response = await withClock(now, () =>
    serveFromGeneration(routed(runtime, source.url, pending), store, source, handler),
  );
  await settle(pending);
  return response;
}

/**
 * `serve`, with the answer read to its end as a client reads it before the work settles: what the
 * end of an answer begins — a stale generation's regeneration — is only begun then.
 */
async function serveRead(
  runtime: CacheRuntime,
  store: Store,
  source: GenerationSource,
  now: number,
): Promise<string | undefined> {
  const pending: Promise<unknown>[] = [];
  const body = await withClock(now, async () => {
    const response = await serveFromGeneration(
      routed(runtime, source.url, pending),
      store,
      source,
      handler,
    );
    return response?.text();
  });
  await settle(pending);
  return body;
}

/**
 * What an answer tells its visitor: its status, its body, its type, the header of the application's
 * own a generation was stored with (`x-own`), how it marks where it came from, how caches may keep
 * it, and what it says of the regeneration behind it.
 */
async function toldBy(answer: Response | undefined): Promise<Record<string, unknown>> {
  return {
    status: answer?.status,
    body: await answer?.text(),
    type: answer?.headers.get('content-type'),
    own: answer?.headers.get('x-own'),
    cache: answer?.headers.get('x-nextjs-cache'),
    control: answer?.headers.get('cache-control'),
    outcome: answer?.headers.get(CACHE_OUTCOME_HEADER),
  };
}

/** The authority, but for turning every attempt away: another isolate holds the entry's lease. */
function turningAway(authority: FakeAuthority): FetchLike {
  return async (request) => {
    if (request.method !== 'POST' || !new URL(request.url).pathname.endsWith('/attempts')) {
      return authority.fetchImpl(request);
    }
    const { entry } = (await request.clone().json()) as { entry: RouteEntryDescriptor };
    const { entryId } = await deriveEntry(SCOPE, entry);
    return Response.json({
      ok: true,
      result: { kind: 'busy', entryId, attemptId: 'elsewhere', leaseExpiresAt: T0, current: null },
    });
  };
}

/**
 * The edge's request for a regeneration in front of the visitor's (`foregroundDocument`), of the
 * generation it found expired: `generationId`, or none where it found no record at all.
 */
function inFront(
  runtime: CacheRuntime,
  descriptor: RouteEntryDescriptor,
  pending: Promise<unknown>[],
  generationId?: string,
): RoutedInput {
  const headers = new Headers({
    [REGENERATE_HEADER]: 'foreground',
    [CACHE_ROUTE_HEADER]: descriptor.route,
  });
  if (generationId !== undefined) headers.set(GENERATION_HEADER, generationId);
  const request = new Request(`${HOST}${descriptor.pathname}`, { headers });
  return {
    ...routed(runtime, descriptor.pathname, pending),
    app: { entries: { [descriptor.route]: () => ({ handler }) } },
    request,
    initURL: request.url,
  };
}

describe("a route handler's generation", () => {
  const FEED: RouteEntryDescriptor = {
    kind: 'app-route',
    route: '/api/feed',
    pathname: '/api/feed',
  };
  const SOURCE: GenerationSource = {
    route: FEED.route,
    pathname: FEED.pathname,
    url: FEED.pathname,
    representation: 'route-body',
    onMiss: 'build',
  };
  const OWN = {
    'content-type': 'text/csv',
    'content-disposition': 'attachment; filename="feed.csv"',
    'access-control-allow-origin': '*',
  };

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('answers with the headers the handler gave it, seeded and regenerated', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: FEED.route, kind: 'app-route' }]);
    // The build's generation of the route, as the deployment run seeds it.
    const prerender = {
      id: FEED.pathname,
      pathname: FEED.pathname,
      route: FEED.route,
      parentOutputId: FEED.pathname,
      groupId: 1,
      routeType: 'route',
      body: { sha256: 'a'.repeat(64), byteLength: 5, contentType: 'text/csv' },
      initialStatus: 200,
      initialRevalidate: 60,
      initialExpiration: 3600,
      initialHeaders: { ...OWN, 'x-next-cache-tags': '_N_T_/api/feed' },
    } as Prerender;
    const bundle = {
      buildId: 'build',
      config: { ...store.manifest.config, cacheComponents: false },
      entrypoints: [{ id: 'app/api/feed/route', kind: 'app-route', pathname: FEED.route }],
      prerenders: [prerender],
      routing: { beforeMiddleware: [], afterFiles: [], onMatch: [] },
    } as unknown as DeploymentBundle;
    const seeded = await seedRouteFor(bundle, prerender, { scopeId: SCOPE, generatedAt: T0 });
    await authority.record(
      FEED,
      seeded!.input.generation,
      new TextEncoder().encode('built'),
      'build',
    );
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('regenerated', { headers: { ...OWN, 'cache-control': ISR } }),
    );

    const built = await serve(runtime, store, SOURCE, T0 + SECOND);
    // Expired: rendered again in the foreground, then served from what that published.
    const rendered = await serve(runtime, store, SOURCE, T0 + YEAR);
    await rendered?.text();
    const kept = await serve(runtime, store, SOURCE, T0 + YEAR + SECOND);

    expect(built?.headers.get('content-disposition')).toBe(OWN['content-disposition']);
    expect(built?.headers.get('access-control-allow-origin')).toBe('*');
    await expect(built?.text()).resolves.toBe('built');
    expect(authority.commits).toHaveLength(1);
    expect(kept?.headers.get('content-disposition')).toBe(OWN['content-disposition']);
    expect(kept?.headers.get('access-control-allow-origin')).toBe('*');
    await expect(kept?.text()).resolves.toBe('regenerated');
    // Where each answer came from, as Next.js says it on one answered whole (`x-nextjs-cache`).
    expect(
      [built, rendered, kept].map((answer) => answer?.headers.get('x-nextjs-cache')),
    ).toStrictEqual(['HIT', 'MISS', 'HIT']);
  });
});

describe('the Link of a page the build made', () => {
  const PAGE: RouteEntryDescriptor = { kind: 'app-page', route: '/shop', pathname: '/shop' };
  const RULE = '<https://shop.example/>; rel="canonical"';
  const PRELOAD = '</font.woff2>; rel=preload; as="font"; crossorigin=""';
  const PRECONNECT = '<https://images.example>; rel=preconnect';

  interface Asked {
    /** What the page's render set, as the build wrote it down. */
    readonly own: Prerender['initialHeaders'];
    /** What routing lays on the answer. */
    readonly routing?: Headers;
    /** A host from before it kept a page's own headers alone, which seeded the rule's in place. */
    readonly ruled?: boolean;
  }

  /** What the build's generation is answered with, where a rule names a `Link` for the page. */
  async function answeredLink({ own, routing, ruled = false }: Asked) {
    const authority = fakeAuthority(SCOPE);
    const prerender = {
      id: PAGE.pathname,
      pathname: PAGE.pathname,
      route: PAGE.route,
      parentOutputId: PAGE.pathname,
      groupId: 1,
      routeType: 'page',
      body: { sha256: 'a'.repeat(64), byteLength: 5, contentType: 'text/html' },
      initialStatus: 200,
      initialRevalidate: false,
      ...(own !== undefined && { initialHeaders: own }),
    } as Prerender;
    const store = storeOf([{ pathname: PAGE.route, kind: 'app-page' }]);
    const bundle = {
      buildId: 'build',
      config: { ...store.manifest.config, cacheComponents: false },
      entrypoints: [{ id: 'app/shop/page', kind: 'app-page', pathname: PAGE.route }],
      prerenders: [prerender],
      routing: {
        beforeMiddleware: [{ sourceRegex: '^/shop$', headers: { Link: RULE } }],
        afterFiles: [],
        onMatch: [],
      },
    } as unknown as DeploymentBundle;
    const seeded = await seedRouteFor(bundle, prerender, { scopeId: SCOPE, generatedAt: T0 });
    const { generation } = seeded!.input;

    expect(Object.values(generation.headers)).not.toContain(RULE);

    const recorded = ruled
      ? { ...generation, headers: { ...generation.headers, link: RULE } }
      : generation;
    await authority.record(PAGE, recorded, new TextEncoder().encode('built'), 'build');
    const answer = await serve(
      runtimeFor(authority),
      { ...store, prerendersByPathname: new Map([[PAGE.pathname, prerender]]) },
      { ...PAGE, url: PAGE.pathname, representation: 'html', onMiss: 'build' },
      T0 + SECOND,
    );

    await expect(answer?.clone().text()).resolves.toBe('built');

    return withRoutingHeaders(answer!, routing).headers.get('link');
  }

  it.each<[string, Prerender['initialHeaders'], string | null]>([
    ['a page that names none', undefined, null],
    ['a page with preloads', { Link: PRELOAD }, PRELOAD],
    ['a page with two apart', { link: [PRECONNECT, PRELOAD] }, `${PRECONNECT}, ${PRELOAD}`],
  ])('is its own, after the one routing lays: %s', async (_page, own, link) => {
    const routing = new Headers({ link: RULE });
    const both = link === null ? RULE : `${RULE}, ${link}`;

    await expect(answeredLink({ own })).resolves.toBe(link);
    await expect(answeredLink({ own, routing })).resolves.toBe(both);
    await expect(answeredLink({ own, ruled: true })).resolves.toBe(link);
    await expect(answeredLink({ own, routing, ruled: true })).resolves.toBe(both);
  });
});

describe('what a render is told the regeneration was for', () => {
  const PAGE: RouteEntryDescriptor = { kind: 'pages', route: '/reason', pathname: '/reason' };

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  /**
   * Next.js reads `revalidateReason` from one header: `x-prerender-revalidate`, compared against
   * the token the build generated (`checkIsOnDemandRevalidate`). A render without it is told
   * `'stale'` however the regeneration came about, so `res.revalidate()` — which is somebody
   * asking — looked to `getStaticProps` exactly like a lifetime running out.
   */
  async function renderRequestFor(
    reason: 'expired' | 'manual',
    previewToken: string | undefined,
  ): Promise<Request> {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const pending: Promise<unknown>[] = [];
    const input = routed(runtime, PAGE.pathname, pending);
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('rendered', { headers: { 'cache-control': ISR } }),
    );

    await withClock(T0, () => {
      return regenerate({
        runtime,
        request: input.request,
        handler,
        target: { descriptor: PAGE, reason },
        previewToken,
        waitUntil: input.waitUntil,
        run: input.run,
      });
    });
    await Promise.all(pending);

    const [call] = vi.mocked(invokeNodeHandler).mock.calls;
    if (call?.[0] === undefined) {
      throw new Error('the render was never invoked');
    }
    return call[0].request;
  }

  it('says on-demand to a render somebody asked for', async () => {
    const request = await renderRequestFor('manual', 'build-token');

    expect(request.headers.get('x-prerender-revalidate')).toBe('build-token');
  });

  it('says nothing of the sort to a render a lifetime ran out on', async () => {
    const request = await renderRequestFor('expired', 'build-token');

    expect(request.headers.get('x-prerender-revalidate')).toBeNull();
  });

  it('says nothing for a build that generated no token', async () => {
    const request = await renderRequestFor('manual', undefined);

    expect(request.headers.get('x-prerender-revalidate')).toBeNull();
  });
});

describe('a generation no visitor may be answered with as written', () => {
  const MOVED: RouteEntryDescriptor = {
    kind: 'pages',
    route: '/legacy/[slug]',
    pathname: '/legacy/moved',
  };
  const MOVED_SOURCE: GenerationSource = {
    route: MOVED.route,
    pathname: MOVED.pathname,
    url: MOVED.pathname,
    representation: 'html',
    onMiss: 'render',
  };
  const FEED: RouteEntryDescriptor = {
    kind: 'app-route',
    route: '/api/feed',
    pathname: '/api/feed',
  };
  const FEED_SOURCE: GenerationSource = {
    route: FEED.route,
    pathname: FEED.pathname,
    url: FEED.pathname,
    representation: 'route-body',
    onMiss: 'build',
  };
  /** `getStaticProps` answering `redirect` with `revalidate: 5`, as the Pages Router writes it. */
  const REDIRECT: ResponseInit = {
    status: 307,
    headers: {
      location: '/legacy/a',
      'cache-control': 's-maxage=5, stale-while-revalidate=31535995',
    },
  };
  const LIFETIME = policyFromCacheControl({ revalidate: 5, expire: 3600 });

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('answers a redirect from its generation, where it leads included', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: MOVED.route, kind: 'pages' }]);
    vi.mocked(invokeNodeHandler).mockImplementation(answering('/legacy/a', REDIRECT));

    // Rendered once and kept, as Next.js keeps a redirect `getStaticProps` returned.
    const first = await serve(runtime, store, MOVED_SOURCE, T0);
    const kept = await serve(runtime, store, MOVED_SOURCE, T0 + SECOND);

    expect(first?.status).toBe(307);
    expect(first?.headers.get('location')).toBe('/legacy/a');
    expect(first?.headers.get(CACHE_OUTCOME_HEADER)).toBe('accepted');
    expect(kept?.status).toBe(307);
    expect(kept?.headers.get('location')).toBe('/legacy/a');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('renders for the visitor rather than send a redirect its record cannot say the way of', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: MOVED.route, kind: 'pages' }]);
    // A record a seed wrote without the redirect's `Location`, as one before this runtime did.
    await authority.record(
      MOVED,
      { cacheTimestamp: T0, policy: LIFETIME, status: 307, headers: {}, tags: [] },
      new TextEncoder().encode('/legacy/a'),
      'build',
    );
    vi.mocked(invokeNodeHandler).mockImplementation(answering('/legacy/a', REDIRECT));

    const answer = await serve(runtime, store, MOVED_SOURCE, T0 + SECOND);

    expect(answer?.status).toBe(307);
    expect(answer?.headers.get('location')).toBe('/legacy/a');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    expect(authority.commits).toHaveLength(0);
  });

  /** A status below 200 is one no `Response` can carry, and a seed before the upload check wrote one. */
  it('renders for the visitor rather than answer with a status no response can carry', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: FEED.route, kind: 'app-route' }]);
    await authority.record(
      FEED,
      { cacheTimestamp: T0, policy: LIFETIME, status: 199, headers: {}, tags: [] },
      new TextEncoder().encode('{"feed":true}'),
      'build',
    );
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('{"feed":"rendered"}', { status: 200, headers: { 'cache-control': ISR } }),
    );

    const answer = await serve(runtime, store, FEED_SOURCE, T0 + SECOND);

    expect(answer?.status).toBe(200);
    await expect(answer?.text()).resolves.toBe('{"feed":"rendered"}');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('does not keep a server error, answers with the generation it had, and regenerates it again', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: FEED.route, kind: 'app-route' }]);
    await authority.record(
      FEED,
      {
        cacheTimestamp: T0,
        policy: LIFETIME,
        status: 200,
        headers: { 'content-type': 'application/json', 'x-own': 'kept' },
        tags: [],
      },
      new TextEncoder().encode('{"feed":true}'),
      'build',
    );
    // An explicit 500 from a handler whose route revalidates: Next.js still sends it with the
    // route's lifetime.
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('upstream down', { status: 500, headers: { 'cache-control': ISR } }),
    );

    const first = await serve(runtime, store, FEED_SOURCE, T0 + YEAR);
    const second = await serve(runtime, store, FEED_SOURCE, T0 + YEAR + SECOND);

    // Past its expiry, and answered with all the same: the last generation the handler made, with
    // the headers it was kept with, marked stale, and kept from shared caches.
    const kept = {
      status: 200,
      body: '{"feed":true}',
      type: 'application/json',
      own: 'kept',
      cache: 'STALE',
      control: 'private, no-store',
      outcome: 'failed',
    };

    await expect(toldBy(first)).resolves.toStrictEqual(kept);
    await expect(toldBy(second)).resolves.toStrictEqual(kept);
    expect(authority.commits).toHaveLength(0);
    // Each request tried again, and rendered it once: to publish, and never for the visitor too.
    expect(authority.failures.map((failure) => failure.outcome)).toStrictEqual([
      'failed',
      'failed',
    ]);
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);

    // Once the handler answers again, the request that tries publishes what it rendered.
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('{"feed":"again"}', { headers: { 'cache-control': ISR } }),
    );
    const recovered = await serve(runtime, store, FEED_SOURCE, T0 + YEAR + 2 * SECOND);

    await expect(recovered?.text()).resolves.toBe('{"feed":"again"}');
    expect(recovered?.headers.get('x-nextjs-cache')).toBe('MISS');
    expect(authority.commits).toHaveLength(1);
  });

  /**
   * A handler's `204` has no body, and a `Response` handed one under such a status — an empty one
   * included — throws: the render is answered, and its generation served again, with none.
   */
  it('answers a status no body goes with, from the render and from its generation', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: FEED.route, kind: 'app-route' }]);
    await authority.record(
      FEED,
      { cacheTimestamp: T0, policy: LIFETIME, status: 200, headers: {}, tags: [] },
      new TextEncoder().encode('{"feed":true}'),
      'build',
    );
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering(null, { status: 204, headers: { 'cache-control': ISR } }),
    );

    const first = await serve(runtime, store, FEED_SOURCE, T0 + YEAR);
    const kept = await serve(runtime, store, FEED_SOURCE, T0 + YEAR + SECOND);

    expect(first?.status).toBe(204);
    expect(first?.headers.get(CACHE_OUTCOME_HEADER)).toBe('accepted');
    expect(kept?.status).toBe(204);
    await expect(kept?.text()).resolves.toBe('');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });
});

describe('a render no generation can hold', () => {
  const ROUTE = '/big/[slug]';
  const PATHNAME = '/big/a';
  const DATA = '/_next/data/build/big/a.json';
  const CHUNK = 1024 * 1024;
  const TOTAL = MAX_CAPTURED_BYTES + 8 * CHUNK;
  const PAGE: ResponseInit = { headers: { 'content-type': 'text/html', 'cache-control': ISR } };

  /** A page's render that writes `TOTAL` bytes as it is read, and says how much of it was. */
  function rendering() {
    const seen = { pulled: 0, cancelled: false };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const size = Math.min(CHUNK, TOTAL - seen.pulled);
          if (size === 0) {
            controller.close();
            return;
          }
          seen.pulled += size;
          controller.enqueue(new Uint8Array(size));
        },
        cancel() {
          seen.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { seen, stream };
  }

  /** A page's response whose render is `rendering()`, made afresh for every call. */
  function renderingPage(): Promise<Response> {
    return Promise.resolve(new Response(rendering().stream, PAGE));
  }

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('is given up without being read whole or uploaded, and streamed to the visitor', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: ROUTE, kind: 'pages' }]);
    const renders: ReturnType<typeof rendering>[] = [];
    vi.mocked(invokeNodeHandler).mockImplementation(() => {
      const render = rendering();
      renders.push(render);
      return Promise.resolve(new Response(render.stream, PAGE));
    });

    const answer = await serve(
      runtime,
      store,
      {
        route: ROUTE,
        pathname: PATHNAME,
        url: PATHNAME,
        representation: 'html',
        onMiss: 'render',
      },
      T0,
    );
    const [regeneration, visitor] = renders;

    // The regeneration read no further than it took to know, and gave the attempt up.
    expect(regeneration?.seen.pulled).toBeLessThanOrEqual(MAX_CAPTURED_BYTES + CHUNK);
    expect(regeneration?.seen.cancelled).toBe(true);
    expect(authority.calls.filter((call) => call.includes('/artifacts/'))).toStrictEqual([]);
    expect(authority.failures.map((failure) => failure.outcome)).toStrictEqual(['failed']);
    // The visitor's answer went back before any of their render had been read.
    expect(visitor?.seen.pulled).toBe(0);
    expect(answer?.headers.get(CACHE_OUTCOME_HEADER)).toBe('failed');
    expect((await answer?.arrayBuffer())?.byteLength).toBe(TOTAL);
  });

  it('streams a render too large to keep in place of an expired generation, which it does not keep answering with', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: ROUTE, kind: 'pages' }]);
    const descriptor: RouteEntryDescriptor = { kind: 'pages', route: ROUTE, pathname: PATHNAME };
    await authority.record(
      descriptor,
      {
        cacheTimestamp: T0,
        policy: policyFromCacheControl({ revalidate: 5, expire: 3600 }),
        status: 200,
        headers: { 'content-type': 'text/html' },
        tags: [],
      },
      new TextEncoder().encode('kept'),
      'runtime',
    );
    vi.mocked(invokeNodeHandler).mockImplementation(renderingPage);
    const source: GenerationSource = {
      route: ROUTE,
      pathname: PATHNAME,
      url: PATHNAME,
      representation: 'html',
      onMiss: 'render',
    };
    const pending: Promise<unknown>[] = [];

    // Answered by the Function itself, and by the edge's regeneration in front of the request.
    const answer = await serve(runtime, store, source, T0 + YEAR);
    const asked = await withClock(T0 + YEAR + SECOND, () =>
      handleForeground(inFront(runtime, descriptor, pending, 'generation-1'), store),
    );
    await settle(pending);

    // The render answered: the visitor is sent theirs, whole, and not the generation it was to replace.
    expect(answer?.headers.get('x-nextjs-cache')).toBeNull();
    expect((await answer?.arrayBuffer())?.byteLength).toBe(TOTAL);
    expect(asked.usual).toStrictEqual({ regenerated: descriptor });
    expect((await asked.response?.arrayBuffer())?.byteLength).toBe(TOTAL);
    expect(authority.commits).toHaveLength(0);
  });

  /** A `HEAD` is told what a `GET` would be answered with, and is sent none of the render. */
  it('answers a HEAD with what the render says, and none of its body', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: ROUTE, kind: 'pages' }]);
    const renders: ReturnType<typeof rendering>[] = [];
    vi.mocked(invokeNodeHandler).mockImplementation(() => {
      const render = rendering();
      renders.push(render);
      return Promise.resolve(new Response(render.stream, PAGE));
    });

    const pending: Promise<unknown>[] = [];
    const source: GenerationSource = {
      route: ROUTE,
      pathname: PATHNAME,
      url: PATHNAME,
      representation: 'html',
      onMiss: 'render',
    };
    const answer = await withClock(T0, () =>
      serveFromGeneration(routed(runtime, PATHNAME, pending, 'HEAD'), store, source, handler),
    );
    await Promise.all(pending);
    const [, visitor] = renders;

    expect(answer?.status).toBe(200);
    expect(answer?.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(answer?.body).toBeNull();
    // The visitor's render was let go of unread.
    expect(visitor?.seen.pulled).toBe(0);
    expect(visitor?.seen.cancelled).toBe(true);
  });

  it('leaves a payload a page off its response cannot answer to the usual path', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: ROUTE, kind: 'pages' }]);
    vi.mocked(invokeNodeHandler).mockImplementation(renderingPage);

    // The App Router's client asks a Pages Router page for its RSC payload on its way to it: the
    // page has none to give, and the answer must not be its document under the payload's type.
    const answer = await serve(
      runtime,
      store,
      { route: ROUTE, pathname: PATHNAME, url: PATHNAME, representation: 'rsc', onMiss: 'render' },
      T0,
    );

    expect(answer).toBeUndefined();
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it("answers a data request from the page's data route, never from the page read whole", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: ROUTE, kind: 'pages' }]);
    const renders: ReturnType<typeof rendering>[] = [];
    vi.mocked(invokeNodeHandler).mockImplementation((call) => {
      if (call.url === DATA) {
        return Promise.resolve(Response.json({ pageProps: { slug: 'a' } }, PAGE));
      }
      const render = rendering();
      renders.push(render);
      return Promise.resolve(new Response(render.stream, PAGE));
    });

    const answer = await serve(
      runtime,
      store,
      {
        route: ROUTE,
        pathname: PATHNAME,
        url: DATA,
        representation: 'pages-data',
        dataPathname: DATA,
        onMiss: 'render',
      },
      T0,
    );

    expect(vi.mocked(invokeNodeHandler).mock.calls.map(([call]) => call.url)).toStrictEqual([
      PATHNAME,
      DATA,
    ]);
    expect(renders.map((render) => render.seen.cancelled)).toStrictEqual([true]);
    expect(answer?.headers.get('content-type')).toBe('application/json; charset=utf-8');
    await expect(answer?.json()).resolves.toStrictEqual({ pageProps: { slug: 'a' } });
  });

  /**
   * Too many tags is the contract's own bound, and the gateway would turn the commit away under a
   * schema whose message says nothing about tags — the entry failing every regeneration with no
   * way to read why. Said here instead, under a word of its own, and before the outputs are
   * uploaded: a render the contract will not take is one whose bytes are not worth sending.
   */
  it('gives up a render that left more tags than a generation may carry, before uploading it', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: ROUTE, kind: 'pages' }]);
    const tooMany = Array.from(
      { length: MAX_TAGS_PER_ENTRY + 1 },
      (_, index) => `product-${index}`,
    ).join(',');
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('<html></html>', {
        headers: {
          'content-type': 'text/html',
          'cache-control': ISR,
          'x-next-cache-tags': tooMany,
        },
      }),
    );

    await serve(
      runtime,
      store,
      { route: ROUTE, pathname: PATHNAME, url: PATHNAME, representation: 'html', onMiss: 'render' },
      T0,
    );

    expect(authority.commits).toHaveLength(0);
    expect(authority.uploads).toHaveLength(0);
    expect(authority.failures).toMatchObject([
      { outcome: 'failed', error: { code: 'too_many_tags' } },
    ]);
  });
});

describe('a generation invalidated again', () => {
  const FEED: RouteEntryDescriptor = {
    kind: 'app-route',
    route: '/api/feed',
    pathname: '/api/feed',
  };
  const SOURCE: GenerationSource = {
    route: FEED.route,
    pathname: FEED.pathname,
    url: FEED.pathname,
    representation: 'route-body',
    onMiss: 'build',
  };

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  /**
   * A tag revalidated straight after the regeneration another one asked for, within the hold that
   * keeps an entry from being regenerated twice at once: the generation that regeneration
   * published is what the second is for, and was answered as it was until the hold ran out.
   */
  it('is regenerated again within the hold of the regeneration that published it', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: FEED.route, kind: 'app-route' }]);
    await authority.record(
      FEED,
      {
        cacheTimestamp: T0,
        policy: policyFromCacheControl({ revalidate: 3600, expire: 86_400 }),
        status: 200,
        headers: {},
        tags: [{ kind: 'next-explicit', value: 'feed' }],
      },
      new TextEncoder().encode('built'),
      'build',
    );
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('regenerated', { headers: { 'cache-control': ISR, 'x-next-cache-tags': 'feed' } }),
    );

    runtime.tags.applyLocal(['feed'], { staleAt: T0 + SECOND, hardExpireAt: null });
    await serveRead(runtime, store, SOURCE, T0 + 2 * SECOND);
    runtime.tags.applyLocal(['feed'], { staleAt: T0 + 3 * SECOND, hardExpireAt: null });
    await serveRead(runtime, store, SOURCE, T0 + 4 * SECOND);

    expect(authority.commits).toHaveLength(2);
  });
});

/**
 * Reads of a record held until released, as a host that does not answer in time holds them: past
 * the 200 ms a document waits for its record (`RECORD_DEADLINE_MS`).
 */
function heldRecords(inner: FetchLike): { fetchImpl: FetchLike; release: () => void } {
  const gate = Promise.withResolvers<true>();
  return {
    fetchImpl: async (request) => {
      const answer = await inner(request);
      if (new URL(request.url).pathname.endsWith('/record')) {
        await gate.promise;
      }
      return answer;
    },
    release: () => {
      gate.resolve(true);
    },
  };
}

describe('an entry whose record does not come in time', () => {
  const PAGE = '/posts/[slug]';
  const MEMBER = '/posts/late';
  const store = storeOf([{ pathname: PAGE, kind: 'app-page' }]);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(invokeNodeHandler).mockReset();
  });

  /** What the Function answers itself, its record held past the deadline, then let go. */
  async function serveLate(
    source: GenerationSource,
    regenerated?: RoutedInput['regenerated'],
  ): Promise<Response | undefined> {
    const held = heldRecords(fakeAuthority(SCOPE).fetchImpl);
    const runtime = createCacheRuntime({ env: ENV, now: nowMs, fetchImpl: held.fetchImpl });
    if (runtime === undefined) {
      throw new Error('the runtime was not configured');
    }
    vi.spyOn(runtime, 'log').mockImplementation(() => {
      /* The read the deadline gives up on is expected here. */
    });
    const pending: Promise<unknown>[] = [];
    const input = { ...routed(runtime, source.url, pending), regenerated };
    const answer = await withClock(T0, () => serveFromGeneration(input, store, source, handler));
    held.release();
    await settle(pending);
    return answer;
  }

  function asked(onMiss: GenerationSource['onMiss'], onRenderLeft: () => void): GenerationSource {
    return {
      route: PAGE,
      pathname: MEMBER,
      url: MEMBER,
      representation: 'html',
      onMiss,
      onRenderLeft,
    };
  }

  it('leaves a member rendered at a miss to the caller, and tells it so', async () => {
    const told = vi.fn();

    await expect(serveLate(asked('render', told))).resolves.toBeUndefined();
    expect(told).toHaveBeenCalledExactlyOnceWith();
    expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
  });

  it("tells nothing on a second look, after the request's own regeneration found it dynamic", async () => {
    const told = vi.fn();

    await expect(
      serveLate(asked('render', told), { kind: 'app-page', route: PAGE, pathname: MEMBER }),
    ).resolves.toBeUndefined();
    expect(told).not.toHaveBeenCalled();
  });

  it.each(['build', 'behind'] as const)(
    'tells nothing where a miss is answered by the build (%s)',
    async (onMiss) => {
      const told = vi.fn();

      await expect(serveLate(asked(onMiss, told))).resolves.toBeUndefined();
      expect(told).not.toHaveBeenCalled();
    },
  );
});

/** An answer under a rule's public lifetime, carrying the mark's header as `said`. */
function saying(said: string): Response {
  return new Response('page', {
    headers: { 'cache-control': 'public, max-age=600', [KEPT_GENERATION_HEADER]: said },
  });
}

/** What each answer says of who may keep it, and what it tells the edge of a kept generation. */
function keptWordsOf(answers: readonly Response[]): (string | null)[][] {
  return answers.map((answer) => {
    const { headers } = answer;
    return [headers.get('cache-control'), headers.get(KEPT_GENERATION_HEADER)];
  });
}

describe('a regeneration that fails, of an entry that has a generation', () => {
  const PAGE: RouteEntryDescriptor = { kind: 'app-page', route: '/kept', pathname: '/kept' };
  const PAGE_SOURCE: GenerationSource = {
    route: PAGE.route,
    pathname: PAGE.pathname,
    url: PAGE.pathname,
    representation: 'html',
    onMiss: 'render',
  };
  const FEED: RouteEntryDescriptor = { kind: 'app-route', route: '/feed', pathname: '/feed' };
  /** A member of a Pages Router route the build left to the first request for it. */
  const MEMBER_SOURCE: GenerationSource = {
    route: '/post/[id]',
    pathname: '/post/1',
    url: '/post/1',
    representation: 'html',
    onMiss: 'render',
  };
  const PAGE_HTML = '<!DOCTYPE html><html><body><p id="now">0</p></body></html>';
  const LIFETIME = policyFromCacheControl({ revalidate: false, expire: undefined });
  /** When `revalidatePath` expired the page at once, as the host records it against its generation. */
  const REVALIDATED_AT = T0 + SECOND;
  /** What the page's render answers: Next.js's answer to a render that threw, nothing captured. */
  const THREW = answering('Internal Server Error', {
    status: 500,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
  /** What a route handler or a Pages Router page answers: a 500 under the route's own lifetime. */
  const FAILED = answering('upstream down', { status: 500, headers: { 'cache-control': ISR } });
  /** The page as the build made it, kept, and told as a stale generation's answer is. */
  const KEPT = {
    status: 200,
    body: PAGE_HTML,
    type: 'text/html; charset=utf-8',
    own: 'stored',
    cache: 'STALE',
    control: 'private, no-store',
  };

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  /** The page's generation, the build's, as `revalidatePath` left it: expired from `REVALIDATED_AT`. */
  async function revalidated(authority: FakeAuthority): Promise<void> {
    await authority.record(
      PAGE,
      {
        cacheTimestamp: T0,
        policy: LIFETIME,
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'x-own': 'stored' },
        tags: [],
        invalidation: { revision: 2, staleAt: REVALIDATED_AT, hardExpireAt: REVALIDATED_AT },
      },
      new TextEncoder().encode(PAGE_HTML),
      'build',
    );
  }

  /** A route whose build left one shell, a document of its own, for every member it did not render. */
  const SHELL = {
    id: '/[slug]',
    pathname: '/[slug]',
    route: '/[slug]',
    parentOutputId: '/[slug]',
    groupId: 1,
    body: { sha256: 'c'.repeat(64), byteLength: 5, contentType: 'text/html' },
  } as Prerender;
  const CLASS: RouteEntryDescriptor = { kind: 'app-page', route: '/[slug]', pathname: '/[slug]' };
  /** A member of it the edge holds a record of its own of (`runtimeCache.concreteUpgrade`). */
  const MEMBER: RouteEntryDescriptor = { kind: 'app-page', route: '/[slug]', pathname: '/post' };
  const CLASS_HTML = '<!DOCTYPE html><html><body><p>[slug]</p></body></html>';
  const MEMBER_HTML = '<!DOCTYPE html><html><body><p>post</p></body></html>';

  function sharedShellStore(): Store {
    return {
      manifest: {
        buildId: 'build',
        entrypoints: [{ pathname: SHELL.route, kind: 'app-page' }],
        config: { basePath: '', i18n: null },
      },
      prerendersByPathname: new Map<string, Prerender>(),
      shellsByRoute: new Map([
        [
          SHELL.route,
          { pages: new Map(), patterns: [{ pattern: /^\/[^/]+$/u, prerender: SHELL }] },
        ],
      ]),
    } as unknown as Store;
  }

  /** The source the usual path reads the member under: the entry its class's shell stands for. */
  function shellSource(store: Store): GenerationSource {
    const resolved = { route: SHELL.route, pathname: MEMBER.pathname, url: MEMBER.pathname };
    return documentGenerationSource(store, SHELL, resolved, false);
  }

  /** The class shell's generation, fresh; and the member's own, expired by `revalidatePath`. */
  async function sharedShellAndMember(
    authority: FakeAuthority,
    { member }: { readonly member: boolean },
  ): Promise<void> {
    const generation = {
      cacheTimestamp: T0,
      policy: LIFETIME,
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-own': 'class' },
      tags: [],
    };
    await authority.record(CLASS, generation, new TextEncoder().encode(CLASS_HTML), 'build');
    if (!member) return;
    await authority.record(
      MEMBER,
      {
        ...generation,
        headers: { ...generation.headers, 'x-own': 'member' },
        invalidation: { revision: 2, staleAt: REVALIDATED_AT, hardExpireAt: REVALIDATED_AT },
      },
      new TextEncoder().encode(MEMBER_HTML),
      'runtime',
    );
  }

  it('answers with the generation it had, publishes nothing, and regenerates on the next request', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: PAGE.route, kind: 'app-page' }]);
    await revalidated(authority);
    vi.mocked(invokeNodeHandler).mockImplementation(THREW);

    const first = await serve(runtime, store, PAGE_SOURCE, REVALIDATED_AT + SECOND);
    const second = await serve(runtime, store, PAGE_SOURCE, REVALIDATED_AT + 2 * SECOND);

    await expect(toldBy(first)).resolves.toStrictEqual({ ...KEPT, outcome: 'failed' });
    await expect(toldBy(second)).resolves.toStrictEqual({ ...KEPT, outcome: 'failed' });
    expect(authority.commits).toHaveLength(0);
    expect(authority.failures.map((failure) => failure.outcome)).toStrictEqual([
      'failed',
      'failed',
    ]);
    // Rendered once a request, to publish: never again for the visitor, nor as the request came.
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
  });

  it("answers with the generation it had where the regeneration is turned away and the visitor's render fails", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = createCacheRuntime({
      env: ENV,
      now: nowMs,
      fetchImpl: turningAway(authority),
    });
    const store = storeOf([{ pathname: PAGE.route, kind: 'app-page' }]);
    await revalidated(authority);
    vi.mocked(invokeNodeHandler).mockImplementation(THREW);

    const answer = await serve(runtime!, store, PAGE_SOURCE, REVALIDATED_AT + SECOND);

    await expect(toldBy(answer)).resolves.toStrictEqual({ ...KEPT, outcome: 'busy' });
    expect(authority.failures).toHaveLength(0);
    // The visitor's own render, then the request as it came: neither answered.
    expect(invokeNodeHandler).toHaveBeenCalledTimes(2);
  });

  it('leaves a first render that fails to answer as before, with no generation to keep', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: MEMBER_SOURCE.route, kind: 'pages' }]);
    vi.mocked(invokeNodeHandler).mockImplementation(FAILED);

    const answer = await serve(runtime, store, MEMBER_SOURCE, T0);

    expect(answer?.status).toBe(500);
    await expect(answer?.text()).resolves.toBe('upstream down');
    expect(authority.commits).toHaveLength(0);
    expect(authority.failures.map((failure) => failure.outcome)).toStrictEqual(['failed']);
  });

  it("leaves the edge's regeneration in front to the usual path, which answers with the generation it had", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: PAGE.route, kind: 'app-page' }]);
    await revalidated(authority);
    vi.mocked(invokeNodeHandler).mockImplementation(THREW);
    const pending: Promise<unknown>[] = [];
    const input = inFront(runtime, PAGE, pending, 'generation-1');
    const at = REVALIDATED_AT + SECOND;

    const asked = await withClock(at, () => handleForeground(input, store));
    // As `routeRequest` hands the request on to the usual path.
    const usual = { ...input, ...asked.usual };
    const answer = await withClock(at, () =>
      serveFromGeneration(usual, store, PAGE_SOURCE, handler),
    );
    await settle(pending);

    expect(asked.response).toBeUndefined();
    expect(asked.outcome).toBe('failed');
    expect(asked.usual).toStrictEqual({ regenerated: PAGE, regenerationFailed: true });
    await expect(toldBy(answer)).resolves.toStrictEqual({ ...KEPT, outcome: null });
    expect(authority.commits).toHaveLength(0);
    // Rendered once, to publish: not again for the visitor, nor as the request came.
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it('keeps the generation it answers with from every cache, whatever routing lays on it', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: PAGE.route, kind: 'app-page' }]);
    await revalidated(authority);
    vi.mocked(invokeNodeHandler).mockImplementation(THREW);
    // A rule of `next.config` that lets every cache keep the route's answers for ten minutes.
    const laid = new Headers({
      'cache-control': 'public, max-age=600',
      'cdn-cache-control': 'max-age=600',
    });
    const request = new Request(`${HOST}${PAGE.pathname}`);

    const kept = await serve(runtime, store, PAGE_SOURCE, REVALIDATED_AT + SECOND);
    const routedOver = withRoutingHeaders(kept!, laid);
    // As each target delivers it: the edge passes the Function's answer on, the native server its own.
    const answers = [delivered(request, routedOver.clone()), native.delivered(request, routedOver)];
    // Any other answer of the route goes out as routing laid it, where a cache may keep it.
    const other = native.delivered(
      request,
      withRoutingHeaders(
        new Response('rendered', { headers: { 'cache-control': 'private, no-store' } }),
        laid,
      ),
    );

    expect(
      answers.map((answer) => {
        return [
          answer.headers.get('cache-control'),
          answer.headers.get('cdn-cache-control'),
          answer.headers.get(KEPT_GENERATION_HEADER),
        ];
      }),
    ).toStrictEqual([
      // The edge is told, to keep it so after the rules it lays itself; the native server's client
      // sees nothing of it.
      ['private, no-store', null, '1'],
      ['private, no-store', null, null],
    ]);
    await expect(answers[1]?.text()).resolves.toBe(PAGE_HTML);
    expect(other.headers.get('cache-control')).toBe('public, max-age=600');
  });

  it('tells the edge of a page another Function kept, and takes any other word of the mark off', () => {
    const request = new Request(`${HOST}${PAGE.pathname}`);

    // Answered back through this Function by the one a request was routed to, which told the edge.
    const told = delivered(request, saying('1'));
    // A header of the mark's name an application set: no word of the runtime's, on either target.
    const forged = [delivered(request, saying('forged')), native.delivered(request, saying('1'))];

    expect(keptWordsOf([told])).toStrictEqual([['private, no-store', '1']]);
    expect(keptWordsOf(forged)).toStrictEqual([
      ['public, max-age=600', null],
      ['public, max-age=600', null],
    ]);
  });

  it("answers an upgraded member's failed regeneration from the member's own generation, not its class shell's", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = sharedShellStore();
    await sharedShellAndMember(authority, { member: true });
    vi.mocked(invokeNodeHandler).mockImplementation(THREW);
    const pending: Promise<unknown>[] = [];
    // The edge served the member's own record, and asks for the member's (`CACHE_UPGRADE_HEADER`).
    const input = inFront(runtime, MEMBER, pending, 'generation-2');
    input.request.headers.set(CACHE_UPGRADE_HEADER, '1');
    const at = REVALIDATED_AT + SECOND;

    const asked = await withClock(at, () => handleForeground(input, store));
    const answer = await withClock(at, () =>
      serveFromGeneration({ ...input, ...asked.usual }, store, shellSource(store), handler),
    );
    await settle(pending);

    expect(asked.usual).toStrictEqual({ regenerated: MEMBER, regenerationFailed: true });
    await expect(toldBy(answer)).resolves.toStrictEqual({
      ...KEPT,
      body: MEMBER_HTML,
      own: 'member',
      outcome: null,
    });
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });

  it("answers an upgraded member's failed regeneration from its class shell where the member has no generation", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = sharedShellStore();
    await sharedShellAndMember(authority, { member: false });
    const pending: Promise<unknown>[] = [];
    const input = inFront(runtime, MEMBER, pending, 'generation-2');
    const usual = { ...input, regenerated: MEMBER, regenerationFailed: true as const };

    const answer = await withClock(REVALIDATED_AT + SECOND, () =>
      serveFromGeneration(usual, store, shellSource(store), handler),
    );
    await settle(pending);

    expect(answer?.headers.get('x-nextjs-cache')).toBe('HIT');
    await expect(answer?.text()).resolves.toBe(CLASS_HTML);
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it("answers the edge's first regeneration in front that fails as before, with no generation to keep", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = storeOf([{ pathname: FEED.route, kind: 'app-route' }]);
    vi.mocked(invokeNodeHandler).mockImplementation(FAILED);
    const pending: Promise<unknown>[] = [];
    const input = inFront(runtime, FEED, pending);

    const asked = await withClock(T0, () => handleForeground(input, store));
    await settle(pending);

    expect(asked.response?.status).toBe(500);
    await expect(asked.response?.text()).resolves.toBe('upstream down');
    expect(asked.usual).toStrictEqual({ regenerated: FEED });
    expect(authority.commits).toHaveLength(0);
  });
});

/** What each answer says of where it came from, and of who may keep it. */
function marksOf(answers: readonly Response[]): (string | null)[][] {
  return answers.map((answer) => {
    const { headers } = answer;
    return [headers.get('x-nextjs-cache'), headers.get('cache-control')];
  });
}

describe("a generation kept past its expiry, answered from the build's outputs", () => {
  const ROUTE = '/built';
  const PAGE: RouteEntryDescriptor = { kind: 'app-page', route: ROUTE, pathname: ROUTE };
  const HTML = new TextEncoder().encode('<!DOCTYPE html><html><body>built</body></html>');
  const FLIGHT = new TextEncoder().encode('0:{"built":true}\n');
  const DATA = new TextEncoder().encode('{"pageProps":{"built":true}}');
  /** The page as the build wrote it, its payload beside it (`.rsc`). */
  const SHELL = {
    id: ROUTE,
    pathname: ROUTE,
    route: ROUTE,
    parentOutputId: ROUTE,
    groupId: 1,
    routeType: 'page',
    body: { sha256: 'd'.repeat(64), byteLength: HTML.byteLength, contentType: 'text/html' },
  } as Prerender;
  const TWIN = {
    ...SHELL,
    id: `${ROUTE}.rsc`,
    pathname: `${ROUTE}.rsc`,
    routeType: undefined,
    body: {
      sha256: 'e'.repeat(64),
      byteLength: FLIGHT.byteLength,
      contentType: 'text/x-component',
    },
  } as Prerender;
  const PROPS = {
    ...SHELL,
    id: '/_next/data/build/built.json',
    pathname: '/_next/data/build/built.json',
    routeType: undefined,
    body: { sha256: 'f'.repeat(64), byteLength: DATA.byteLength, contentType: 'application/json' },
  } as Prerender;
  const BLOBS = new Map([
    [PROPS.body!.sha256, DATA],
    [SHELL.body!.sha256, HTML],
    [TWIN.body!.sha256, FLIGHT],
  ]);
  const REVALIDATED_AT = T0 + SECOND;
  const THREW = answering('Internal Server Error', { status: 500 });
  /** A rule of `next.config` that lets every cache keep the route's answers for ten minutes. */
  const PUBLIC = new Headers({ 'cache-control': 'public, max-age=600' });

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  function builtStore(kind: RouteEntryDescriptor['kind']): Store {
    return {
      manifest: {
        buildId: 'build',
        entrypoints: [{ id: ROUTE, pathname: ROUTE, kind }],
        config: { basePath: '', i18n: null },
        routing: {
          rsc: {
            header: 'rsc',
            varyHeader: 'rsc, next-router-state-tree, next-router-prefetch',
            prefetchHeader: 'next-router-prefetch',
            prefetchSegmentHeader: 'next-router-segment-prefetch',
            suffix: '.rsc',
            prefetchSegmentSuffix: '.segment.rsc',
            prefetchSegmentDirSuffix: '.segments',
          },
        },
      },
      prerendersByPathname: new Map([SHELL, TWIN, PROPS].map((made) => [made.pathname, made])),
      shellsByRoute: new Map([[ROUTE, { pages: new Map([[ROUTE, SHELL]]), patterns: [] }]]),
      readBlob: (sha256: string) => BLOBS.get(sha256),
    } as unknown as Store;
  }

  /** The build's generation of the page, as the seed put it there, expired by `revalidatePath`. */
  async function seeded(
    authority: FakeAuthority,
    kind: RouteEntryDescriptor['kind'],
  ): Promise<void> {
    await authority.record(
      { ...PAGE, kind },
      {
        cacheTimestamp: T0,
        policy: policyFromCacheControl({ revalidate: false, expire: undefined }),
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        tags: [],
        invalidation: { revision: 2, staleAt: REVALIDATED_AT, hardExpireAt: REVALIDATED_AT },
      },
      HTML,
      'build',
    );
  }

  /** `answer` as the client is sent it on each target, once routing has laid `PUBLIC` over it. */
  function deliveredOn(request: Request, answer: Response | undefined): Response[] {
    const routedOver = withRoutingHeaders(answer!, PUBLIC);
    return [delivered(request, routedOver.clone()), native.delivered(request, routedOver)];
  }

  it("answers a navigation's payload from the build's, stale and kept from every cache", async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = builtStore('app-page');
    await seeded(authority, 'app-page');
    vi.mocked(invokeNodeHandler).mockImplementation(THREW);
    const pending: Promise<unknown>[] = [];
    const input = {
      ...routed(runtime, ROUTE, pending),
      app: { entries: { [ROUTE]: () => ({ handler }) } },
      request: new Request(`${HOST}${ROUTE}`, { headers: { rsc: '1' } }),
    };

    const answer = await withClock(REVALIDATED_AT + SECOND, () =>
      serveRsc(input, store, { route: ROUTE, pathname: ROUTE, url: ROUTE }),
    );
    await settle(pending);
    const answers = deliveredOn(input.request, answer);

    expect(authority.failures.map((failure) => failure.outcome)).toStrictEqual(['failed']);
    expect(marksOf(answers)).toStrictEqual([
      ['STALE', 'private, no-store'],
      ['STALE', 'private, no-store'],
    ]);
    await expect(answers[0]?.text()).resolves.toBe(new TextDecoder().decode(FLIGHT));
  });

  it.each([
    {
      answered: "a Pages Router page's data",
      kind: 'pages' as const,
      source: { representation: 'pages-data' as const, dataPathname: PROPS.pathname },
      body: DATA,
    },
    {
      answered: "a route handler's body",
      kind: 'app-route' as const,
      source: { representation: 'route-body' as const },
      body: HTML,
    },
  ])('answers $answered stale and kept from every cache', async ({ kind, source, body }) => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const store = builtStore(kind);
    await seeded(authority, kind);
    vi.mocked(invokeNodeHandler).mockImplementation(
      answering('upstream down', { status: 500, headers: { 'cache-control': ISR } }),
    );
    const request = new Request(`${HOST}${ROUTE}`);

    const answer = await serve(
      runtime,
      store,
      { route: ROUTE, pathname: ROUTE, url: ROUTE, onMiss: 'build', ...source },
      REVALIDATED_AT + SECOND,
    );
    const answers = deliveredOn(request, answer);

    expect(marksOf(answers)).toStrictEqual([
      ['STALE', 'private, no-store'],
      ['STALE', 'private, no-store'],
    ]);
    expect(new Uint8Array(await answers[1]!.arrayBuffer())).toStrictEqual(body);
  });
});
