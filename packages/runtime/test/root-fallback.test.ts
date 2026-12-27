import type { Prerender } from '@stayingupwind/core/bundle';
import {
  type CachePolicy,
  deriveEntry,
  hostTagOf,
  IMPLICIT_TAG_PREFIX,
  MAX_TAG_LENGTH,
  packBodyDigests,
  policyFromBuild,
  policyFromCacheControl,
} from '@stayingupwind/core/cache';
import { CACHE_ROUTE_HEADER, SCOPE_REVISION_HEADER } from '@stayingupwind/core/paas';
import { TtlCache } from '@stayingupwind/core/util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import type { BundleBlobReader } from '../src/bundle-blobs.ts';
import { requestContextFor } from '../src/cache/context.ts';
import { HeldTags } from '../src/cache/held-tags.ts';
import type { CacheHost, TagDelta } from '../src/cache/host.ts';
import { regenerate } from '../src/cache/regenerate.ts';
import { platformRevalidate } from '../src/cache/revalidate.ts';
import type { CacheRuntime } from '../src/cache/runtime.ts';
import { TagState } from '../src/cache/tags.ts';
import { handleForeground } from '../src/generations.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn(), hasBundleBlob: () => true };
});
vi.mock(import('../src/cache/regenerate.ts'), () => ({ regenerate: vi.fn() }));
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const NOW = 1_800_000_000_000;
const HOLD_MS = 5000;
const ENTRIES = 64;
const ROUTE = '/[lang]/nested';
const SUBSET = '/[lang]/posts/[id]';
const CATCH_ALL = '/[lang]/posts/[...slug]';
/** `client-params-shallow-routing`'s client page, which reads its `id` with `use(params)`. */
const SHELL = '/page-params/[id]';
/** `prefetch-fallback-static`'s page, whose `generateStaticParams` gives two of its slugs. */
const PARTIAL = '/static-for-some-params/[slug]';
/** Each route's members, as its shell's pattern matches them, and the keys its route forwards. */
const MEMBERS = {
  [ROUTE]: { pattern: /^\/[^/]+\/nested\/?$/u, query: 'nxtPlang=$nxtPlang' },
  [SUBSET]: { pattern: /^\/[^/]+\/posts\/[^/]+\/?$/u, query: 'nxtPlang=$nxtPlang&nxtPid=$nxtPid' },
  [CATCH_ALL]: {
    pattern: /^\/[^/]+\/posts\/.+$/u,
    query: 'nxtPlang=$nxtPlang&nxtPslug=$nxtPslug',
  },
  [SHELL]: { pattern: /^\/page-params\/[^/]+\/?$/u, query: 'nxtPid=$nxtPid' },
  [PARTIAL]: { pattern: /^\/static-for-some-params\/[^/]+\/?$/u, query: 'nxtPslug=$nxtPslug' },
} as const;
/** What a build wrote of a class beyond this file's generic shell and payload. */
interface Built {
  readonly shell?: Partial<Prerender>;
  readonly payload?: Partial<Prerender>;
  readonly partialPrefetching?: boolean;
  /** The prefetch segments the build wrote of the class, by the path each answers, and its bytes. */
  readonly segments?: Readonly<Record<string, string>>;
  /** The host's reader of those bytes, for a build that left them out of the Function. */
  readonly unshipped?: BundleBlobReader;
  /** Where the application rewrites `ALIAS` to: a pathname outside the class's own pattern. */
  readonly rewrittenTo?: string;
}
/** A pathname no route of these has, which the application rewrites (`Built.rewrittenTo`). */
const ALIAS = '/featured';
const STATE = { sha256: 'build-state', byteLength: 5, contentType: 'text/plain; charset=utf-8' };
/** The bundle's blobs by digest: the build's document, its payload and the state beside them. */
const BLOBS: Readonly<Record<string, string>> = {
  'build-html': 'BUILD',
  'build-rsc': 'BUILD-RSC',
  'build-state': 'STATE',
  'build-tree': 'BUILD-TREE',
  'build-full': 'BUILD-FULL',
};
/** A payload as Next.js writes one beside a dynamic route's fallback: unclassified, no body. */
const UNBUILT_PAYLOAD = {
  routeType: undefined,
  response: undefined,
  compute: undefined,
  partialFallback: undefined,
  body: undefined,
};
/**
 * The classes Next.js 16.4.2 builds for three of its own fixtures, as its `onBuildComplete` hands
 * them over, sizes aside. `client-params-shallow-routing`: nothing can prerender `id`, and nothing
 * was postponed, so the shell is the last of its class and keeps every route key.
 */
const CLIENT_PARAMS: Built = {
  shell: { routeType: 'shell', response: 'initial', compute: 'static' },
  payload: UNBUILT_PAYLOAD,
};
/** The one entry every member of that shell is answered from: the shell's own. */
const SHELL_ENTRY = { kind: 'app-page', route: SHELL, pathname: SHELL } as const;
/** A generation's lifetime, as its render gave it, and how long before now it was made. */
interface Lifetime {
  readonly policy: CachePolicy;
  readonly age: number;
}
/** Kept for a minute and served stale for an hour, as a shell's `cacheLife` would have it. */
const MINUTE_SHELL = policyFromCacheControl({ revalidate: 60, expire: 3600 });
/** Past its minute: answered, and regenerated behind the answer. */
const STALE: Lifetime = { policy: MINUTE_SHELL, age: 120_000 };
/** Past its hour: regenerated in front of the answer. */
const EXPIRED: Lifetime = { policy: MINUTE_SHELL, age: 7_200_000 };
/** `param-matching-root-params`: `lang`, a root parameter, can still be prerendered; reads postpone. */
const ROOT_PARAMS: Built = {
  shell: { routeType: 'fallback', response: 'initial', compute: 'resuming', postponed: STATE },
  payload: { ...UNBUILT_PAYLOAD, postponed: STATE },
};
/** `prefetch-fallback-static`: a partial fallback, which each member's own entry upgrades. */
const PREFETCH_FALLBACK: Built = {
  shell: { ...ROOT_PARAMS.shell, partialFallback: true },
  payload: { ...UNBUILT_PAYLOAD, postponed: STATE },
  partialPrefetching: true,
};
/**
 * `full-segment-emission`'s static page, as Next.js 16.5.0 builds it: `slug` can be prerendered, and
 * only a client component reads it, so nothing was postponed and the browser finishes the page from
 * `/_full`. It holds no cached value, and no tag but the ones of its route.
 */
const STATIC_FALLBACK: Built = {
  shell: {
    routeType: 'fallback',
    response: 'initial',
    compute: 'static',
    initialRevalidate: false,
    initialHeaders: {
      'x-next-cache-tags': `${IMPLICIT_TAG_PREFIX}/layout,${IMPLICIT_TAG_PREFIX}${PARTIAL}/page`,
    },
  },
  payload: UNBUILT_PAYLOAD,
  segments: { '/_tree': 'build-tree', '/_full': 'build-full' },
  partialPrefetching: true,
};
const HOST = 'https://app.test';
const SCOPE = 'root-fallback';
const encoder = new TextEncoder();
const handler: NodeHandler = () => Promise.resolve();

function frozen(): number {
  return NOW;
}

/** What the host says of a scope none of whose tags was ever invalidated. */
const NOTHING_INVALIDATED: TagDelta = { tags: [], revision: 0, truncated: false };

function unasked(): Promise<never> {
  return Promise.reject(new Error('not asked by a root fallback read'));
}

function unanswered(): Promise<never> {
  return Promise.race([]);
}

/** Only the cache host and the Next.js bridge are replaced; routing and generation reads run. */
function scenario(
  allowQuery = ['nxtPlang'],
  route: keyof typeof MEMBERS = ROUTE,
  kind = 'app-page',
  built: Built = {},
) {
  const template: Prerender = {
    id: route,
    pathname: route,
    route,
    parentOutputId: route,
    groupId: 1,
    routeType: 'page',
    renderingMode: kind === 'app-page' ? 'PARTIALLY_STATIC' : 'STATIC',
    allowQuery,
    body: { sha256: 'build-html', byteLength: 5, contentType: 'text/html' },
    ...built.shell,
  };
  const payload: Prerender = {
    ...template,
    id: `${route}.rsc`,
    pathname: `${route}.rsc`,
    body: { sha256: 'build-rsc', byteLength: 9, contentType: 'text/x-component' },
    ...built.payload,
  };
  const sourceRegex = `^${route
    .replace('[lang]', '(?<nxtPlang>[^/]+?)')
    .replace('[id]', '(?<nxtPid>[^/]+?)')
    .replace('[...slug]', '(?<nxtPslug>.+?)')
    .replace('[slug]', '(?<nxtPslug>[^/]+?)')}(?:/)?$`;
  const { pattern, query } = MEMBERS[route];
  const dynamic = { sourceRegex, destination: `${route}?${query}` };
  const segments = Object.entries(built.segments ?? {}).map(([segmentPath, sha256]) => {
    const pathname = `${route}.segments${segmentPath}.segment.rsc`;
    const body = { sha256, byteLength: 10, contentType: 'text/x-component' };
    return { ...template, id: pathname, pathname, segmentPath, body };
  });
  const prerenders = [template, payload, ...segments];
  const store = {
    manifest: {
      buildId: 'build',
      deploymentId: SCOPE,
      config: {
        basePath: '',
        i18n: null,
        cacheComponents: true,
        partialPrefetching: built.partialPrefetching === true,
      },
      entrypoints: [{ id: route, pathname: route, kind }],
      prerenders,
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [],
        beforeFiles:
          built.rewrittenTo === undefined
            ? []
            : [{ sourceRegex: `^${ALIAS}$`, destination: built.rewrittenTo }],
        afterFiles: [],
        dynamicRoutes: [dynamic],
        onMatch: [],
        fallback: [],
        rsc: {
          header: 'rsc',
          prefetchHeader: 'next-router-prefetch',
          prefetchSegmentHeader: 'next-router-segment-prefetch',
          prefetchSegmentSuffix: '.segment.rsc',
          prefetchSegmentDirSuffix: '.segments',
          varyHeader: 'rsc, next-router-segment-prefetch',
        },
      },
    },
    pathnames: [route],
    slashSpellings: new Map(),
    dynamicRoutes: [dynamic],
    staticFiles: new Map(),
    shellsByRoute: new Map([
      [
        route,
        {
          pages: new Map(),
          patterns: [
            {
              pattern,
              prerender: template,
            },
          ],
        },
      ],
    ]),
    prerendersById: new Map(prerenders.map((each) => [each.id, each])),
    prerendersByPathname: new Map(prerenders.map((each) => [each.pathname, each])),
    renderedPages: new Set(),
    readBlob: (sha256: string) => encoder.encode(BLOBS[sha256] ?? ''),
    tryReadBlob: (sha256: string) =>
      built.unshipped === undefined ? encoder.encode(BLOBS[sha256] ?? '') : undefined,
  } as unknown as Store;
  vi.mocked(getStore).mockReturnValue(store);
  const readRecord = vi.fn<CacheHost['readRecord']>().mockResolvedValue(undefined);
  const tagsDelta = vi.fn<CacheHost['tagsDelta']>().mockResolvedValue(NOTHING_INVALIDATED);
  const host: CacheHost = {
    startAttempt: unasked,
    uploadArtifact: unasked,
    heartbeat: unasked,
    commit: unasked,
    fail: unasked,
    readRecord,
    readArtifact: unasked,
    getData: unasked,
    setData: unasked,
    getTags: unasked,
    tagsDelta,
    invalidate: unasked,
  };
  const runtime: CacheRuntime = {
    scopeId: SCOPE,
    host,
    tags: new TagState({ holdMs: HOLD_MS }),
    holdMs: HOLD_MS,
    clockOf: frozen,
    dataMemo: new TtlCache(HOLD_MS, ENTRIES, frozen),
    dataStates: new TtlCache(Infinity, ENTRIES, frozen),
    dataWrites: new Map(),
    entryIds: new TtlCache(Infinity, ENTRIES, frozen),
    recordMemo: new TtlCache(HOLD_MS, ENTRIES, frozen),
    recordReads: new Map(),
    regenerationMemo: new TtlCache(HOLD_MS, ENTRIES, frozen),
    publishing: new TtlCache(HOLD_MS, ENTRIES, frozen),
    letGo: new WeakSet(),
    givenBack: new TtlCache(HOLD_MS, ENTRIES, frozen),
    artifactMemo: new TtlCache(Infinity, ENTRIES, frozen),
    log: vi.fn(),
  };
  const app: AppModule = { entries: { [route]: () => ({ handler }) } };
  const tables = { app, edge: { entries: {} } };
  const pending: Promise<unknown>[] = [];
  const waitUntil = (work: Promise<unknown>) => {
    pending.push(work);
  };
  const answer = (path: string, headers: Record<string, string> = {}, method = 'GET') => {
    return handleRequest({
      ...tables,
      request: new Request(`${HOST}${path}`, { headers, method }),
      cache: runtime,
      blobs: built.unshipped,
      waitUntil,
      clock: NOW,
    });
  };
  /** The body of `response`, once everything it left behind it is done. */
  const finish = async (response: Response) => {
    const body = await response.text();
    // What a response's end begins can begin more: a partial fallback's upgrade is one.
    while (pending.length > 0) {
      await Promise.all(pending.splice(0));
    }
    return body;
  };
  const ask = async (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    finish(await answer(path, headers, method));
  const context = (path: string, headers: Record<string, string> = {}) => {
    return requestContextFor({
      tables,
      runtime,
      request: new Request(`${HOST}${path}`, { headers }),
      startedAt: NOW,
      clock: NOW,
      waitUntil,
    });
  };
  return {
    store,
    runtime,
    host,
    answer,
    finish,
    ask,
    context,
    tables,
    waitUntil,
    readRecord,
    tagsDelta,
  };
}

/**
 * A complete runtime generation with both representations, keyed by the pathname it was made for:
 * made a moment ago and kept until an invalidation, unless its `lifetime` says otherwise.
 */
async function remember(
  runtime: CacheRuntime,
  route: string,
  pathname: string,
  {
    text,
    postponed,
    lifetime,
  }: { readonly text: string; readonly postponed?: string; readonly lifetime?: Lifetime },
) {
  const descriptor = { kind: 'app-page' as const, route, pathname };
  const { entryId } = await deriveEntry(SCOPE, descriptor);
  const html = encoder.encode(text);
  const artifactId = `rsc:${pathname}`;
  const madeAt = NOW - (lifetime?.age ?? 1);
  runtime.artifactMemo.set(artifactId, encoder.encode(`RSC:${text}`));
  runtime.recordMemo.set(entryId, {
    header: {
      schemaVersion: 1,
      scopeId: SCOPE,
      entryId,
      generationId: `generation:${pathname}`,
      seq: 1,
      source: 'runtime',
      ...descriptor,
      cacheTimestamp: madeAt,
      producedAt: madeAt,
      policy: lifetime?.policy ?? policyFromBuild({ initialRevalidate: false }),
      status: 200,
      headers: {},
      tags: [{ kind: 'next-explicit', value: pathname }],
      artifacts: [
        {
          artifactId,
          role: 'rsc',
          representationKey: 'rsc',
          sha256: '0'.repeat(64),
          byteLength: text.length + 4,
          contentType: 'text/x-component',
          encoding: 'identity',
        },
      ],
      revision: 1,
      ...(await packBodyDigests(
        html,
        postponed === undefined ? undefined : encoder.encode(postponed),
      )),
    },
    html,
    postponed: postponed === undefined ? undefined : encoder.encode(postponed),
  });
}

/** What a client's router, or a fallback's own script, asks for a segment of the page with. */
function segment(path: string): Record<string, string> {
  return { rsc: '1', 'next-router-segment-prefetch': path };
}

/** What a render captured, of the page and of the segments named. */
function rendered(text: string, segments: Readonly<Record<string, string>> = {}) {
  return {
    html: encoder.encode(text),
    rscData: encoder.encode(`RSC:${text}`),
    postponed: undefined,
    segments: new Map(
      Object.entries(segments).map(([path, bytes]) => [path, encoder.encode(bytes)]),
    ),
    headers: {},
    status: 200,
    cacheControl: { revalidate: 60, expire: undefined },
    data: undefined,
  };
}

function accepted(...render: Parameters<typeof rendered>): ReturnType<typeof regenerate> {
  return Promise.resolve({
    kind: 'accepted',
    render: rendered(...render),
    published: Promise.resolve({ kind: 'published', generationId: 'new' }),
  });
}

describe('a built root fallback keyed by route parameters', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(invokeNodeHandler).mockResolvedValue(new Response('DYNAMIC'));
    vi.mocked(regenerate).mockImplementation(() => accepted('NEW-IT'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([{}, { rsc: '1' }])(
    'uses the same root-specific generation for headers %j',
    async (headers) => {
      const { runtime, ask, readRecord } = scenario();
      await remember(runtime, ROUTE, '/it/nested', { text: 'CURRENT-IT' });
      await remember(runtime, ROUTE, '/en/nested', { text: 'CURRENT-EN' });
      const prefix = 'rsc' in headers ? 'RSC:' : '';

      await expect(ask('/it/nested', headers)).resolves.toBe(`${prefix}CURRENT-IT`);
      await expect(ask('/en/nested', headers)).resolves.toBe(`${prefix}CURRENT-EN`);
      expect(readRecord).not.toHaveBeenCalled();
      expect(regenerate).not.toHaveBeenCalled();
    },
  );

  it('regenerates an invalidated root without replacing an unrelated root', async () => {
    const { runtime, ask } = scenario();
    await remember(runtime, ROUTE, '/it/nested', { text: 'OLD-IT' });
    await remember(runtime, ROUTE, '/en/nested', { text: 'CURRENT-EN' });
    runtime.tags.applyLocal(['/it/nested'], { staleAt: NOW, hardExpireAt: NOW });

    await expect(ask('/it/nested')).resolves.toBe('NEW-IT');
    await expect(ask('/en/nested')).resolves.toBe('CURRENT-EN');
    expect(regenerate).toHaveBeenCalledTimes(1);
    expect(vi.mocked(regenerate).mock.calls[0]?.[0].target.descriptor).toStrictEqual({
      kind: 'app-page',
      route: ROUTE,
      pathname: '/it/nested',
    });
    expect(vi.mocked(regenerate).mock.calls[0]?.[0].target.reason).toBe('expired');
  });

  it('renders a novel root on a miss rather than returning the generic build body', async () => {
    const { ask } = scenario();

    await expect(ask('/it/nested')).resolves.toBe('NEW-IT');
    expect(vi.mocked(regenerate).mock.calls[0]?.[0].target.descriptor).toStrictEqual({
      kind: 'app-page',
      route: ROUTE,
      pathname: '/it/nested',
    });
    expect(vi.mocked(regenerate).mock.calls[0]?.[0].target.reason).toBe('miss');
  });

  it('uses a completed subset key for document, payload, foreground and manual regeneration', async () => {
    const { runtime, ask, context, store, tables, waitUntil } = scenario(['nxtPlang'], SUBSET);
    const pathname = '/it/posts/[id]';
    await remember(runtime, SUBSET, pathname, { text: 'CURRENT-IT' });

    await expect(ask('/it/posts/1')).resolves.toBe('CURRENT-IT');
    await expect(ask('/it/posts/2', { rsc: '1' })).resolves.toBe('RSC:CURRENT-IT');

    const foreground = context('/it/posts/1', { [CACHE_ROUTE_HEADER]: SUBSET });
    await foreground.run(() => {
      return handleForeground(
        {
          ...tables,
          request: foreground.request,
          initURL: foreground.request.url,
          cache: runtime,
          waitUntil,
          run: foreground.run,
        },
        store,
      );
    });
    const manual = context('/api/revalidate');
    await manual.run(() => platformRevalidate({ urlPath: '/it/posts/2' }));

    expect(regenerate).toHaveBeenCalledTimes(2);

    for (const [call] of vi.mocked(regenerate).mock.calls) {
      expect(call.target.descriptor).toStrictEqual({ kind: 'app-page', route: SUBSET, pathname });
    }
  });

  it('passes the completed subset generation state to a server action', async () => {
    const { runtime, ask } = scenario(['nxtPlang'], SUBSET);
    await remember(runtime, SUBSET, '/it/posts/[id]', {
      text: 'CURRENT-IT',
      postponed: 'CURRENT-IT-STATE',
    });

    await ask(
      '/it/posts/1',
      { 'next-action': 'an-action', 'content-type': 'text/plain;charset=UTF-8' },
      'POST',
    );

    expect(vi.mocked(invokeNodeHandler).mock.calls[0]?.[0].requestMeta['postponed']).toBe(
      'CURRENT-IT-STATE',
    );
  });

  it('keeps an unkeyed built shell shared while manual regeneration remains concrete', async () => {
    const { runtime, ask, context, readRecord } = scenario([]);
    await remember(runtime, ROUTE, ROUTE, { text: 'SHARED' });

    await expect(ask('/it/nested')).resolves.toBe('SHARED');
    await expect(ask('/en/nested')).resolves.toBe('SHARED');
    expect(readRecord).not.toHaveBeenCalled();
    expect(regenerate).not.toHaveBeenCalled();

    const manual = context('/api/revalidate');
    await manual.run(() => platformRevalidate({ urlPath: '/it/nested' }));

    expect(vi.mocked(regenerate).mock.calls[0]?.[0].target.descriptor).toStrictEqual({
      kind: 'app-page',
      route: ROUTE,
      pathname: '/it/nested',
    });
  });

  it('does not read a generation for a build body varying on an unrelated query', async () => {
    const { ask, readRecord } = scenario(['preview']);

    await expect(ask('/it/nested')).resolves.toBe('BUILD');
    expect(readRecord).not.toHaveBeenCalled();
    expect(regenerate).not.toHaveBeenCalled();
  });

  it('keeps a Pages Router loading fallback rather than generating a blocking member', async () => {
    const { ask, readRecord } = scenario(['nxtPlang'], ROUTE, 'pages');

    await expect(ask('/it/nested')).resolves.toBe('BUILD');
    expect(readRecord).not.toHaveBeenCalled();
    expect(regenerate).not.toHaveBeenCalled();
  });

  it('keeps an unsupported root-keyed catch-all on the build path without per-member records', async () => {
    const { ask, readRecord } = scenario(['nxtPlang'], CATCH_ALL);

    await expect(ask('/it/posts/one/two')).resolves.toBe('BUILD');
    expect(readRecord).not.toHaveBeenCalled();
    expect(regenerate).not.toHaveBeenCalled();
  });
});

describe('the classes Next.js 16.4.2 builds for three of its own fixtures', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(invokeNodeHandler).mockResolvedValue(new Response('DYNAMIC'));
    vi.mocked(regenerate).mockImplementation(() => accepted('RENDERED'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("answers every member of client-params-shallow-routing's shell with the build body", async () => {
    const { ask, readRecord } = scenario(['nxtPid'], SHELL, 'app-page', CLIENT_PARAMS);
    const { entryId } = await deriveEntry(SCOPE, SHELL_ENTRY);

    await expect(ask('/page-params/1')).resolves.toBe('BUILD');
    await expect(ask('/page-params/2')).resolves.toBe('BUILD');
    // The record of the shell both are answered from, which holds no generation yet, and none of
    // a member's own.
    expect(readRecord).toHaveBeenCalledExactlyOnceWith(entryId, expect.any(AbortSignal));
    expect(regenerate).not.toHaveBeenCalled();
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it("renders a payload of that shell's member for the request, regenerating nothing", async () => {
    const { ask, readRecord } = scenario(['nxtPid'], SHELL, 'app-page', CLIENT_PARAMS);
    const { entryId } = await deriveEntry(SCOPE, SHELL_ENTRY);

    // Nothing postponed to resume and no payload of the class's own: the request is rendered as it
    // came, as Next.js renders a navigation's payload of a member it did not build.
    await expect(ask('/page-params/1', { rsc: '1' })).resolves.toBe('DYNAMIC');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
    expect(readRecord).toHaveBeenCalledExactlyOnceWith(entryId, expect.any(AbortSignal));
    expect(regenerate).not.toHaveBeenCalled();
  });

  it.each([{}, { rsc: '1' }])(
    "answers that shell's members from its stale generation, regenerated behind, for headers %j",
    async (headers) => {
      const { runtime, ask } = scenario(['nxtPid'], SHELL, 'app-page', CLIENT_PARAMS);
      await remember(runtime, SHELL, SHELL, { text: 'SHELL', lifetime: STALE });
      const prefix = 'rsc' in headers ? 'RSC:' : '';

      await expect(ask('/page-params/1', headers)).resolves.toBe(`${prefix}SHELL`);
      await expect(ask('/page-params/2', headers)).resolves.toBe(`${prefix}SHELL`);
      // Once, for the generation both were answered from, as the shell: `next start` regenerates a
      // stale fallback shell behind its answer, with its open parameters deferred.
      expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
        { descriptor: SHELL_ENTRY, isClass: true, reason: 'stale' },
      ]);
    },
  );

  it('keeps that shell on the build path where it varies on a query besides its parameters', async () => {
    const { runtime, ask, readRecord } = scenario(
      ['nxtPid', 'preview'],
      SHELL,
      'app-page',
      CLIENT_PARAMS,
    );
    await remember(runtime, SHELL, SHELL, { text: 'SHELL' });

    // The build's body answered one value of the query, and no one generation stands for them all.
    await expect(ask('/page-params/1')).resolves.toBe('BUILD');
    expect(readRecord).not.toHaveBeenCalled();
    expect(regenerate).not.toHaveBeenCalled();
  });

  it.each([{}, { rsc: '1' }])(
    "regenerates that shell in front of a member's answer once it has expired, for headers %j",
    async (headers) => {
      const { runtime, ask } = scenario(['nxtPid'], SHELL, 'app-page', CLIENT_PARAMS);
      await remember(runtime, SHELL, SHELL, { text: 'SHELL', lifetime: EXPIRED });
      const prefix = 'rsc' in headers ? 'RSC:' : '';

      await expect(ask('/page-params/1', headers)).resolves.toBe(`${prefix}RENDERED`);
      expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
        { descriptor: SHELL_ENTRY, isClass: true, reason: 'expired' },
      ]);
    },
  );

  it.each([{}, { rsc: '1' }])(
    "renders param-matching-root-params' roots for themselves for headers %j",
    async (headers) => {
      const { runtime, ask } = scenario(['nxtPlang'], ROUTE, 'app-page', ROOT_PARAMS);
      await remember(runtime, ROUTE, '/fr/nested', { text: 'CURRENT-FR' });
      await remember(runtime, ROUTE, '/it/nested', { text: 'OLD-IT' });
      runtime.tags.applyLocal(['/it/nested'], { staleAt: NOW, hardExpireAt: NOW });
      const prefix = 'rsc' in headers ? 'RSC:' : '';

      await expect(ask('/fr/nested', headers)).resolves.toBe(`${prefix}CURRENT-FR`);
      // Neither a root an invalidation expired nor one never asked for is answered with the shell
      // the build rendered before either: each is rendered for its own root.
      await expect(ask('/it/nested', headers)).resolves.toBe(`${prefix}RENDERED`);
      await expect(ask('/nl/nested', headers)).resolves.toBe(`${prefix}RENDERED`);
      expect(
        vi.mocked(regenerate).mock.calls.map(([call]) => call.target.descriptor.pathname),
      ).toStrictEqual(['/it/nested', '/nl/nested']);
    },
  );

  it.each([{}, { rsc: '1' }])(
    "upgrades prefetch-fallback-static's unbuilt member behind its fallback for headers %j",
    async (headers) => {
      const { ask } = scenario(['nxtPslug'], PARTIAL, 'app-page', PREFETCH_FALLBACK);
      const member = '/static-for-some-params/not-prerendered_no-cookies_prefetch-auto';

      // The partial fallback first, resumed for the member, and the member's own entry rendered
      // behind it: what the client's retry of its static request is answered from.
      await expect(ask(member, headers)).resolves.toBe(
        'rsc' in headers ? 'DYNAMIC' : 'BUILDDYNAMIC',
      );
      expect(
        vi.mocked(regenerate).mock.calls.map(([call]) => call.target.descriptor),
      ).toStrictEqual([{ kind: 'app-page', route: PARTIAL, pathname: member }]);
    },
  );

  it('regenerates that shell, never the member, for a foreground regeneration of a member', async () => {
    const { runtime, context, store, tables, waitUntil } = scenario(
      ['nxtPid'],
      SHELL,
      'app-page',
      CLIENT_PARAMS,
    );
    const foreground = context('/page-params/1', { [CACHE_ROUTE_HEADER]: SHELL });

    const answer = await foreground.run(() => {
      return handleForeground(
        {
          ...tables,
          request: foreground.request,
          initURL: foreground.request.url,
          cache: runtime,
          waitUntil,
          run: foreground.run,
        },
        store,
      );
    });

    expect(answer.outcome).toBe('accepted');
    expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
      { descriptor: SHELL_ENTRY, isClass: true },
    ]);
  });

  it('revalidates a member as that shell, whose new generation every member is answered from', async () => {
    const { runtime, host, ask, context } = scenario(['nxtPid'], SHELL, 'app-page', CLIENT_PARAMS);
    const invalidate = vi.spyOn(host, 'invalidate').mockResolvedValue({ invalidations: [] });
    // What the host holds once the regeneration is published: a generation of the entry it named.
    vi.mocked(regenerate).mockImplementation(async ({ target }) => {
      const { route, pathname } = target.descriptor;
      await remember(runtime, route, pathname, { text: 'REVALIDATED' });
      return accepted('REVALIDATED');
    });

    const manual = context('/api/revalidate');
    await manual.run(() => platformRevalidate({ urlPath: '/page-params/1' }));

    // As `next start` writes a member's explicit revalidation to the shell's own entry, its open
    // parameters deferred, and not to one of the member's that nothing reads.
    expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
      { descriptor: SHELL_ENTRY, isClass: true, reason: 'manual' },
    ]);
    await expect(ask('/page-params/1')).resolves.toBe('REVALIDATED');
    await expect(ask('/page-params/2')).resolves.toBe('REVALIDATED');
    // Once it is published, a member's own entry is invalidated by the member's tag, as under any
    // shell a class shares, and the shell's new generation by nothing.
    expect(invalidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tags: [`${IMPLICIT_TAG_PREFIX}/page-params/1`] }),
    );
  });
});

describe("a member the build left to its first request, of full-segment-emission's static fallback", () => {
  const member = '/static-for-some-params/hydrated';
  const descriptor = { kind: 'app-page', route: PARTIAL, pathname: member } as const;
  /** What the edge says of a scope none of whose tags was ever invalidated. */
  const UNTOUCHED = { [SCOPE_REVISION_HEADER]: '0;-' };

  function built(change: Partial<Prerender> = {}, unshipped?: BundleBlobReader) {
    const { shell } = STATIC_FALLBACK;
    return scenario(['nxtPslug'], PARTIAL, 'app-page', {
      ...STATIC_FALLBACK,
      shell: { ...shell, ...change },
      ...(unshipped !== undefined && { unshipped }),
    });
  }

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(invokeNodeHandler).mockResolvedValue(new Response('DYNAMIC'));
    vi.mocked(regenerate).mockImplementation(() => accepted('RENDERED'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { name: 'its document', headers: {}, body: 'BUILD' },
    { name: 'the whole page as one segment', headers: segment('/_full'), body: 'BUILD-FULL' },
    { name: 'its route tree', headers: segment('/_tree'), body: 'BUILD-TREE' },
  ])(
    'is answered with the fallback for $name, and rendered behind it',
    async ({ headers, body }) => {
      const { runtime, answer, ask, finish } = built();
      const response = await answer(member, headers);

      expect(regenerate).not.toHaveBeenCalled();
      await expect(finish(response)).resolves.toBe(body);
      expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
        { descriptor, isClass: false, reason: 'miss' },
      ]);

      // The render behind the fallback was published: the next visitor is answered from it.
      await remember(runtime, PARTIAL, member, { text: 'MEMBER' });

      await expect(ask(member)).resolves.toBe('MEMBER');
      expect(regenerate).toHaveBeenCalledTimes(1);
      expect(invokeNodeHandler).not.toHaveBeenCalled();
    },
  );

  it('is answered with the fallback without partialPrefetching too', async () => {
    const { ask } = scenario(['nxtPslug'], PARTIAL, 'app-page', {
      ...STATIC_FALLBACK,
      partialPrefetching: false,
    });

    await expect(ask(member)).resolves.toBe('BUILD');
    expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
      { descriptor, reason: 'miss' },
    ]);
  });

  it('is answered from its own render, the host asked nothing, while this isolate publishes one', async () => {
    const { runtime, ask, tagsDelta } = built();
    const { entryId } = await deriveEntry(SCOPE, descriptor);
    runtime.publishing.set(entryId, {
      render: rendered('PUBLISHING'),
      attemptId: 'attempt',
      tags: [],
      observedTagRevision: 0,
      observedLosses: runtime.tags.losses.count,
      held: new HeldTags(),
      observedAt: NOW,
      published: Promise.resolve({ kind: 'published' }),
    });

    // What `regenerate` answers the request from, which stands in for that render here.
    await expect(ask(member)).resolves.toBe('RENDERED');
    expect(tagsDelta).not.toHaveBeenCalled();
  });

  it("is left to the build's answer where its record is late, the host asked nothing more", async () => {
    const { ask, readRecord, tagsDelta } = built();
    // Past the 200ms a visitor waits for a record, and well within the read's own lifetime.
    readRecord.mockImplementation(() => {
      return new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
    });

    await expect(ask(member)).resolves.toBe('BUILD');
    expect(tagsDelta).not.toHaveBeenCalled();
    expect(regenerate).not.toHaveBeenCalled();
  });

  it('is sent the headers of the fallback for a HEAD, and rendered for none', async () => {
    const { ask } = built();

    await expect(ask(member, {}, 'HEAD')).resolves.toBe('');
    expect(regenerate).not.toHaveBeenCalled();
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it('is rendered first for an agent that is sent its metadata blocking', async () => {
    const { ask } = built();

    await expect(ask(member, { 'user-agent': 'Bingbot/2.0' })).resolves.toBe('RENDERED');
  });

  it("is rendered first for a navigation's payload, which the fallback has none of", async () => {
    const { ask } = built();

    await expect(ask(member, { rsc: '1' })).resolves.toBe('RSC:RENDERED');
  });

  it.each([
    { name: 'a value with a lifetime', change: { initialRevalidate: 900 } },
    { name: 'a value that expires', change: { initialExpiration: 3600 } },
    {
      name: "a value under the application's own tag",
      change: { initialHeaders: { 'x-next-cache-tags': `${IMPLICIT_TAG_PREFIX}/layout,posts` } },
    },
  ])('is rendered first where the fallback holds $name', async ({ change }) => {
    const { ask } = built(change);

    await expect(ask(member)).resolves.toBe('RENDERED');
  });

  it.each([`${IMPLICIT_TAG_PREFIX}/layout`, `${IMPLICIT_TAG_PREFIX}${member}`])(
    'is rendered first once this isolate knows %s was revalidated',
    async (tag) => {
      const { runtime, ask, tagsDelta } = built();
      runtime.tags.applyLocal([tag], { staleAt: NOW, hardExpireAt: null });

      await expect(ask(member)).resolves.toBe('RENDERED');
      // The render asks the host for the tags itself: nothing is asked in front of it.
      expect(tagsDelta).not.toHaveBeenCalled();
    },
  );

  it('is rendered first once this isolate knows its path was revalidated, however long', async () => {
    const { runtime, ask } = built();
    const long = `${member}-${'a'.repeat(MAX_TAG_LENGTH)}`;
    const tag = await hostTagOf(`${IMPLICIT_TAG_PREFIX}${long}`);
    runtime.tags.applyLocal([tag], { staleAt: NOW, hardExpireAt: null });

    await expect(ask(long)).resolves.toBe('RENDERED');
    await expect(ask(`${long}-2`)).resolves.toBe('BUILD');
  });

  it('is rendered first where its entry is shared with members whose tags are not its own', async () => {
    const { runtime, ask } = scenario(['nxtPlang'], SUBSET, 'app-page', STATIC_FALLBACK);
    const tag = `${IMPLICIT_TAG_PREFIX}/it/posts/1`;
    runtime.tags.applyLocal([tag], { staleAt: NOW, hardExpireAt: null });

    await expect(ask('/it/posts/1')).resolves.toBe('RENDERED');
    expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
      { descriptor: { route: SUBSET, pathname: '/it/posts/[id]' }, reason: 'miss' },
    ]);
  });

  describe('whose segments the build left out of the Function', () => {
    beforeEach(() => {
      vi.mocked(regenerate).mockImplementation(() =>
        accepted('RENDERED', { '/_full': 'RENDERED-FULL' }),
      );
    });

    it('is answered with the bytes the host kept, and rendered behind them', async () => {
      const { answer, finish } = built({}, (sha256) =>
        Promise.resolve(encoder.encode(BLOBS[sha256])),
      );
      const response = await answer(member, segment('/_full'));

      expect(regenerate).not.toHaveBeenCalled();
      await expect(finish(response)).resolves.toBe('BUILD-FULL');
      expect(regenerate).toHaveBeenCalledTimes(1);
    });

    it.each([
      { name: 'has none of them', reader: () => Promise.resolve(undefined) },
      { name: 'does not answer in time', reader: unanswered },
    ])('is rendered first where the host $name', async ({ reader }) => {
      const { answer, finish } = built({}, reader);
      const response = await answer(member, segment('/_full'));

      expect(response.status).toBe(200);
      await expect(finish(response)).resolves.toBe('RENDERED-FULL');
      expect(regenerate).toHaveBeenCalledTimes(1);
    });
  });

  describe('of a scope whose invalidations this isolate may not have heard of', () => {
    /** An invalidation long past: no request is held for it as it comes in (`catchUpWithScope`). */
    const LONG_AGO = Date.now() - 86_400_000;
    const REVISION = 7;
    const BEHIND = { [SCOPE_REVISION_HEADER]: `${String(REVISION)};${String(LONG_AGO)}` };

    function invalidated(value: string): TagDelta {
      const tag = { kind: 'next-implicit' as const, value, staleAt: LONG_AGO, hardExpireAt: null };
      return { tags: [{ ...tag, revision: REVISION }], revision: REVISION, truncated: false };
    }

    it.each([
      { name: 'the edge says the scope has moved', headers: BEHIND },
      { name: 'the edge has yet to hear of it', headers: UNTOUCHED },
      { name: 'nothing says where the scope stands', headers: {} },
    ])('is rendered first where its path was revalidated, when $name', async ({ headers }) => {
      const { ask, tagsDelta } = built();
      tagsDelta.mockResolvedValue(invalidated(`${IMPLICIT_TAG_PREFIX}${member}`));

      await expect(ask(member, headers)).resolves.toBe('RENDERED');
      expect(tagsDelta).toHaveBeenCalledTimes(1);
    });

    it('is rendered first where its path was revalidated since the view was last brought up', async () => {
      const { runtime, host, ask, tagsDelta } = built();
      await runtime.tags.sync(host, NOW);
      tagsDelta.mockResolvedValue(invalidated(`${IMPLICIT_TAG_PREFIX}${member}`));

      await expect(ask(member)).resolves.toBe('RENDERED');
      expect(tagsDelta).toHaveBeenCalledTimes(2);
    });

    it('is rendered first, the host asked no more, where a recent invalidation was waited for in vain', async () => {
      const { ask, tagsDelta } = built();
      const recent = { [SCOPE_REVISION_HEADER]: `${String(REVISION)};${String(NOW - 1000)}` };

      await expect(ask(member, recent)).resolves.toBe('RENDERED');
      // Both as the request came in (`catchUpWithScope`): the host had yet to hear of it.
      expect(tagsDelta).toHaveBeenCalledTimes(2);
    });

    it('is answered with the fallback where what was revalidated is not its own', async () => {
      const { ask, tagsDelta } = built();
      tagsDelta.mockResolvedValue(invalidated(`${IMPLICIT_TAG_PREFIX}/elsewhere`));

      await expect(ask(member, BEHIND)).resolves.toBe('BUILD');
      expect(tagsDelta).toHaveBeenCalledTimes(1);
    });

    it('is rendered first where the view let go of what it was told of its tags', async () => {
      const { runtime, ask } = built();
      vi.spyOn(runtime.tags, 'holdsWhole').mockReturnValue(false);

      await expect(ask(member, UNTOUCHED)).resolves.toBe('RENDERED');
    });

    it.each([
      { name: 'cannot be asked', tags: () => Promise.reject(new Error('out of reach')) },
      { name: 'does not answer in time', tags: unanswered },
    ])('is rendered first where the host $name', async ({ tags }) => {
      const { answer, tagsDelta } = built();
      tagsDelta.mockImplementation(tags);
      const response = await answer(member, UNTOUCHED);

      await expect(response.text()).resolves.toBe('RENDERED');
    });
  });
});

describe('an unbuilt member the application rewrites another path to', () => {
  const member = '/static-for-some-params/hydrated';

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(invokeNodeHandler).mockResolvedValue(new Response('DYNAMIC'));
    vi.mocked(regenerate).mockImplementation(() => accepted('RENDERED'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { name: 'the document', headers: {}, body: 'BUILD' },
    { name: 'the whole page as one segment', headers: segment('/_full'), body: 'BUILD-FULL' },
  ])('is answered with $name of its static fallback', async ({ headers, body }) => {
    const { ask } = scenario(['nxtPslug'], PARTIAL, 'app-page', {
      ...STATIC_FALLBACK,
      rewrittenTo: member,
    });

    await expect(ask(ALIAS, headers)).resolves.toBe(body);
    expect(vi.mocked(regenerate).mock.calls.map(([call]) => call.target)).toMatchObject([
      { descriptor: { route: PARTIAL, pathname: member }, reason: 'miss' },
    ]);
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it('is answered with its partial fallback, resumed for the path asked for', async () => {
    const { ask } = scenario(['nxtPslug'], PARTIAL, 'app-page', {
      ...PREFETCH_FALLBACK,
      rewrittenTo: member,
    });

    await expect(ask(ALIAS)).resolves.toBe('BUILDDYNAMIC');
    expect(invokeNodeHandler).toHaveBeenCalledTimes(1);
  });
});
