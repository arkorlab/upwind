import type { Route } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A rewrite of `next.config` to another origin passes on the query the request came to it with, under
 * the values the destination sets itself, as a redirect does (`prepareDestination`). `@next/routing`
 * hands back the destination alone, so that `/api/list?page=2` was asked of the other origin as
 * `/v1/list`.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// workerd's own module behind it is not here, and no page renders in these tests.
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const MIDDLEWARE = '/_middleware';
const ORIGIN = 'https://app.test';
const UPSTREAM = 'https://api.example';

const AHEAD: Route[] = [
  // Rewrites of the application's own, each ahead of one that leaves it.
  { sourceRegex: '^/start$', destination: '/middle?a=start&b=start' },
  { sourceRegex: '^/middle$', destination: '/api/end?b=middle' },
];
const AFTER: Route[] = [
  { sourceRegex: '^/api/(.*)$', destination: `${UPSTREAM}/v1/$1` },
  { sourceRegex: '^/own$', destination: `${UPSTREAM}/v1/own?key=1&page=first` },
  {
    sourceRegex: '^/kept$',
    destination: `${UPSTREAM}/v1/$word`,
    has: [{ type: 'query', key: 'q', value: '(?<word>[a-z]+)' }],
  },
];
const FALLBACK: Route[] = [{ sourceRegex: '^/(.*)$', destination: `${UPSTREAM}/old/$1` }];

function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: AHEAD,
        afterFiles: AFTER,
        dynamicRoutes: [],
        onMatch: [],
        fallback: FALLBACK,
        shouldNormalizeNextData: false,
      },
      entrypoints: [],
    },
    pathnames: [],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
  } as unknown as Store;
}

/** A middleware that lets every request through (`NextResponse.next`), unless told otherwise. */
const middleware = vi.fn<WebHandler>(() =>
  Promise.resolve(new Response(null, { headers: { 'x-middleware-next': '1' } })),
);

/** What another origin is asked for the request. */
async function askedOfUpstream(path: string, init?: RequestInit): Promise<string> {
  const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('upstream')));
  vi.stubGlobal('fetch', upstream);
  const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } };
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${ORIGIN}${path}`, init),
    waitUntil: () => {
      /* No work is scheduled. */
    },
  });

  await expect(response.text()).resolves.toBe('upstream');

  const urls = upstream.mock.calls.map(([input]) =>
    input instanceof Request ? input.url : String(input),
  );

  expect(urls).toHaveLength(1);

  return urls[0]!;
}

function rewrittenTo(url: string): Response {
  return new Response(null, { headers: { 'x-middleware-rewrite': url } });
}

describe('the query another origin is asked with, for a rewrite of next.config', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is the request’s, as it spelled it', async () => {
    await expect(askedOfUpstream('/api/list?page=2&q=a%20b+c&empty=&page=3')).resolves.toBe(
      `${UPSTREAM}/v1/list?page=2&q=a%20b+c&empty=&page=3`,
    );
  });

  it('is the request’s for an upload as well', async () => {
    await expect(askedOfUpstream('/api/list?page=2', { method: 'POST', body: 'x' })).resolves.toBe(
      `${UPSTREAM}/v1/list?page=2`,
    );
  });

  /** Each where the request had its key, as Next.js lays one query over the other. */
  it('keeps the values the destination sets itself over the request’s', async () => {
    await expect(askedOfUpstream('/own?page=2&key=0&sort=up')).resolves.toBe(
      `${UPSTREAM}/v1/own?page=first&key=1&sort=up`,
    );
  });

  it('keeps the query a condition of the rule read', async () => {
    await expect(askedOfUpstream('/kept?q=word&z=1')).resolves.toBe(
      `${UPSTREAM}/v1/word?q=word&z=1`,
    );
  });

  it('is passed on where no page answers and the last rule of all does', async () => {
    await expect(askedOfUpstream('/legacy/page?id=7')).resolves.toBe(
      `${UPSTREAM}/old/legacy/page?id=7`,
    );
  });

  it('holds what the rewrites ahead of the rule added, the later over the earlier', async () => {
    await expect(askedOfUpstream('/start?b=asked&c=asked')).resolves.toBe(
      `${UPSTREAM}/v1/end?b=middle&c=asked&a=start`,
    );
  });

  it('is the one a middleware rewrote the request with, and not the client’s', async () => {
    middleware.mockResolvedValueOnce(rewrittenTo(`${ORIGIN}/api/list?signed=1`));

    await expect(askedOfUpstream('/anything?page=2')).resolves.toBe(`${UPSTREAM}/v1/list?signed=1`);
  });

  it('is left as the middleware wrote it where it names the other origin itself', async () => {
    middleware.mockResolvedValueOnce(rewrittenTo(`${UPSTREAM}/chosen?signed=1`));

    await expect(askedOfUpstream('/anything?page=2')).resolves.toBe(`${UPSTREAM}/chosen?signed=1`);
  });

  it('is none for a request with none', async () => {
    await expect(askedOfUpstream('/api/list')).resolves.toBe(`${UPSTREAM}/v1/list`);
  });
});
