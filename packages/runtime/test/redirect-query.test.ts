import type { Route } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { withQueryPassed } from '../src/redirect-query.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A redirect of `next.config` passes the request's query through to its destination, under the
 * values the destination sets itself (`redirects.mdx`; `prepareDestination`). `@next/routing` passed
 * it through only to a destination with no query of its own (`docs-router-contract`, "preserves
 * POST and its body through the 307 redirect").
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: vi.fn(() => Promise.resolve(new Response('<!DOCTYPE html>'))),
  };
});

const MIDDLEWARE = '/_middleware';
const ORIGIN = 'https://app.test';

const REDIRECTS: Route[] = [
  {
    sourceRegex: '^/preserve/temporary(?:/([^/]+?))$',
    headers: { Location: '/api/echo?slug=$1' },
    status: 307,
  },
  {
    sourceRegex: '^/preserve/permanent(?:/([^/]+?))$',
    headers: { Location: '/api/echo?slug=$1' },
    status: 308,
  },
  { sourceRegex: '^/moved$', headers: { Location: '/target' }, status: 307 },
];

/** The router runs for real, behind a middleware that covers every path. */
function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: REDIRECTS,
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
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

function handle(path: string, method = 'GET'): Promise<Response> {
  const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } };
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${ORIGIN}${path}`, {
      method,
      ...(method !== 'GET' && { body: 'payload' }),
    }),
    waitUntil: () => {
      /* No work is scheduled. */
    },
  });
}

function locationOf(response: Response): URL {
  return new URL(response.headers.get('location')!, ORIGIN);
}

describe('the query a redirect of next.config is sent on with', () => {
  it("adds the request's parameters after the destination's own", () => {
    expect(withQueryPassed('/api/echo?slug=captured', '?original=preserved')).toBe(
      '/api/echo?slug=captured&original=preserved',
    );
  });

  it('keeps the value the destination sets over the request’s', () => {
    expect(withQueryPassed('/api/echo?slug=captured', '?slug=asked&slug=again&other=1')).toBe(
      '/api/echo?slug=captured&other=1',
    );
  });

  it('keeps the request’s parameters as it spelled them, ahead of the fragment', () => {
    expect(withQueryPassed('/docs?tab=a#part', '?q=a%20b+c&empty=&flag')).toBe(
      '/docs?tab=a&q=a%20b+c&empty=&flag#part',
    );
  });

  it('adds them to a destination on another origin as well', () => {
    expect(withQueryPassed('https://example.com/landing?ref=site', '?utm=1')).toBe(
      'https://example.com/landing?ref=site&utm=1',
    );
  });

  /** A key spelled with a literal leading `?` is that key, `?x`, not `x` (CodeRabbit). */
  it('reads a key that starts with a literal question mark as it is spelled', () => {
    expect(withQueryPassed('/new?fixed=1&?x=destination', '?normal=1&?x=request')).toBe(
      '/new?fixed=1&?x=destination&normal=1',
    );
    expect(withQueryPassed('/new??x=destination', '??x=request&x=plain')).toBe(
      '/new??x=destination&x=plain',
    );
  });

  it('leaves a destination that already has them, or a request with none, as it is', () => {
    expect(withQueryPassed('/target?a=1', '?a=1')).toBe('/target?a=1');
    expect(withQueryPassed('/target?a=1', '')).toBe('/target?a=1');
    expect(withQueryPassed('/target?a=1', '?')).toBe('/target?a=1');
  });
});

describe('a redirect of next.config the router answers', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    ['temporary', 307, 'POST'],
    ['permanent', 308, 'PUT'],
  ] as const)(
    'passes the request’s query through a %s redirect with a query of its own',
    async (kind, status, method) => {
      const response = await handle(`/preserve/${kind}/captured?original=preserved`, method);

      expect(response.status).toBe(status);

      const location = locationOf(response);

      expect(location.pathname).toBe('/api/echo');
      expect(location.searchParams.get('slug')).toBe('captured');
      expect(location.searchParams.get('original')).toBe('preserved');
      expect(middleware).not.toHaveBeenCalled();
    },
  );

  it('answers a permanent redirect with the merged destination for its body and Refresh', async () => {
    const response = await handle('/preserve/permanent/captured?original=preserved');

    const merged = '/api/echo?slug=captured&original=preserved';

    expect(response.headers.get('location')).toBe(merged);
    expect(response.headers.get('refresh')).toBe(`0;url=${merged}`);
    await expect(response.text()).resolves.toBe(merged);
  });

  it('passes it through to a destination with none, as before', async () => {
    const response = await handle('/moved?a=1&b=2');

    expect(response.headers.get('location')).toBe('/target?a=1&b=2');
  });

  it('sends a redirect of the middleware’s own where the middleware said', async () => {
    middleware.mockResolvedValueOnce(
      new Response(null, { status: 307, headers: { location: `${ORIGIN}/elsewhere?from=proxy` } }),
    );

    const response = await handle('/somewhere?asked=1');

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/elsewhere?from=proxy');
  });
});
