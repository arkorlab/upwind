import type { Route } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A redirect of `next.config` answers a request before the middleware runs for it, as Next.js's
 * router orders them: headers, redirects, then the middleware (`proxy.mdx#execution-order`;
 * `docs-router-contract`, "terminates a config redirect before Proxy"). `@next/routing` holds such a
 * redirect until after the middleware, which ran and answered in its place.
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
const PAGE = '/order/[slug]';
const BUILD_ID = 'build';
const page: NodeHandler = () => Promise.resolve();

const PHASE_RULE: Route = {
  sourceRegex: '^(?:/(.*))$',
  headers: { 'x-contract-phase': 'config-headers' },
};
const REDIRECT: Route = {
  sourceRegex: '^/order/redirect$',
  headers: { Location: '/api/echo?stage=config-redirect' },
  status: 307,
};

interface Options {
  readonly shouldNormalizeNextData?: boolean;
  readonly i18n?: { readonly defaultLocale: string; readonly locales: string[] };
}

/** The router runs for real, ahead of a middleware that covers every path and a dynamic page. */
function deployment(beforeMiddleware: Route[], options: Options = {}): Store {
  const { shouldNormalizeNextData = false, i18n } = options;
  const dynamic = { sourceRegex: '^/order/(?<nxtPslug>[^/]+?)(?:/)?$', destination: PAGE };
  return {
    manifest: {
      buildId: BUILD_ID,
      config: { basePath: '', ...(i18n !== undefined && { i18n }) },
      routing: {
        beforeMiddleware,
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [dynamic],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData,
      },
      entrypoints: [{ id: PAGE, kind: 'pages', pathname: PAGE }],
    },
    pathnames: [PAGE],
    slashSpellings: new Map(),
    dynamicRoutes: [dynamic],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
  } as unknown as Store;
}

/** A Proxy that answers every request it runs for itself, as the contract's does. */
const proxy = vi.fn<WebHandler>(() => {
  return Promise.resolve(
    Response.json(
      { destination: 'proxy' },
      { status: 202, headers: { 'x-contract-proxy': 'ran' } },
    ),
  );
});

function handle(path: string, headers: Record<string, string> = {}): Promise<Response> {
  const app: AppModule = {
    entries: { [MIDDLEWARE]: () => ({ handler: proxy }), [PAGE]: () => ({ handler: page }) },
  };
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${path}`, { headers }),
    waitUntil: () => {
      /* No work is scheduled. */
    },
  });
}

describe('a redirect of next.config ahead of the middleware', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment([PHASE_RULE, REDIRECT]));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('answers before the middleware runs', async () => {
    const response = await handle('/order/redirect?original=preserved');

    expect(response.status).toBe(307);
    expect(response.headers.get('x-contract-proxy')).toBeNull();

    const location = new URL(response.headers.get('location')!, 'https://app.test');

    expect(location.pathname).toBe('/api/echo');
    // The request's query goes along, under the destination's own (`withRequestQueryPassed`).
    expect(location.searchParams.get('stage')).toBe('config-redirect');
    expect(location.searchParams.get('original')).toBe('preserved');
    expect(proxy).not.toHaveBeenCalled();
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it('leaves every other path the middleware covers to it', async () => {
    const response = await handle('/order/proxy');

    expect(response.status).toBe(202);
    // The middleware's own answer goes out under the header rules ahead of it, as Next.js sends it.
    expect(response.headers.get('x-contract-phase')).toBe('config-headers');
    expect(response.headers.get('x-contract-proxy')).toBe('ran');
    await expect(response.json()).resolves.toStrictEqual({ destination: 'proxy' });
    expect(proxy).toHaveBeenCalledTimes(1);
  });

  it('runs the middleware where the redirect does not hold for the request', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ ...REDIRECT, has: [{ type: 'header', key: 'x-moved' }] }]),
    );

    const unmoved = await handle('/order/redirect');

    expect(unmoved.status).toBe(202);
    expect(proxy).toHaveBeenCalledTimes(1);

    const moved = await handle('/order/redirect', { 'x-moved': '1' });

    expect(moved.status).toBe(307);
    expect(proxy).toHaveBeenCalledTimes(1);
  });

  it('matches it in any case, as the router does', async () => {
    const response = await handle('/Order/Redirect');

    expect(response.status).toBe(307);
    expect(proxy).not.toHaveBeenCalled();
  });

  it('answers a data request it claims at the page path the router matched it on', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([PHASE_RULE, REDIRECT], { shouldNormalizeNextData: true }),
    );

    const response = await handle(`/_next/data/${BUILD_ID}/order/redirect.json`);

    expect(response.status).toBe(307);
    expect(proxy).not.toHaveBeenCalled();
  });

  /**
   * Next.js takes a path under the data prefix for a data request only with `.json`
   * (`middleware_next_data`), and no redirect of the page's path holds for one without; the router
   * normalizes it all the same. The middleware runs, and its own answer stands, without the
   * redirect's `Location`.
   */
  it('runs the middleware for a path under the data prefix without .json', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([PHASE_RULE, REDIRECT], { shouldNormalizeNextData: true }),
    );

    const response = await handle(`/_next/data/${BUILD_ID}/order/redirect`);

    expect(response.status).toBe(202);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-contract-phase')).toBe('config-headers');
    expect(proxy).toHaveBeenCalledTimes(1);
  });

  it('answers a redirect the router matches on the locale it put in front of the path', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ ...REDIRECT, sourceRegex: '^/en/old$' }], {
        i18n: { defaultLocale: 'en', locales: ['en', 'fr'] },
      }),
    );

    const response = await handle('/old');

    expect(response.status).toBe(307);
    expect(proxy).not.toHaveBeenCalled();
  });

  /**
   * The router tries a condition's value against part of the request's too, where Next.js takes it
   * whole (`matchHas`): the middleware is left out only where both would hold the redirect.
   */
  it('runs the middleware where a condition holds only for part of the value', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ ...REDIRECT, has: [{ type: 'header', key: 'x-plan', value: 'pro' }] }]),
    );

    const partly = await handle('/order/redirect', { 'x-plan': 'trial-pro' });

    expect(partly.status).toBe(202);
    expect(proxy).toHaveBeenCalledTimes(1);

    const whole = await handle('/order/redirect', { 'x-plan': 'pro' });

    expect(whole.status).toBe(307);
    expect(proxy).toHaveBeenCalledTimes(1);
  });

  /**
   * The router reads a query key the request repeats by its first value, and Next.js by its last
   * (`matchHas`): neither is known to hold a redirect the other does, and the middleware is not left
   * out for it.
   */
  it.each([
    { has: [{ type: 'query' as const, key: 'plan', value: 'pro' }] },
    { missing: [{ type: 'query' as const, key: 'plan', value: 'free' }] },
  ])('runs the middleware where the request repeats a query key of %j', async (conditions) => {
    vi.mocked(getStore).mockReturnValue(deployment([{ ...REDIRECT, ...conditions }]));

    for (const query of ['?plan=pro&plan=free', '?plan=free&plan=pro', '?plan=pro&%70lan=free']) {
      const repeated = await handle(`/order/redirect${query}`);

      expect(repeated.status).toBe(202);
    }

    expect(proxy).toHaveBeenCalledTimes(3);

    const single = await handle('/order/redirect?plan=pro&other=1&other=2');

    expect(single.status).toBe(307);
    expect(proxy).toHaveBeenCalledTimes(3);
  });

  it('passes the query through a redirect the router answers after the middleware let it on', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ ...REDIRECT, has: [{ type: 'header', key: 'x-plan', value: 'pro' }] }]),
    );
    proxy.mockResolvedValueOnce(new Response(null, { headers: { 'x-middleware-next': '1' } }));

    const response = await handle('/order/redirect?original=preserved', { 'x-plan': 'trial-pro' });

    expect(response.status).toBe(307);
    expect(proxy).toHaveBeenCalledTimes(1);

    const location = new URL(response.headers.get('location')!, 'https://app.test');

    expect(location.searchParams.get('stage')).toBe('config-redirect');
    expect(location.searchParams.get('original')).toBe('preserved');
  });

  /**
   * A redirect the router does not hold leaves the middleware to run, whatever upwind would make of
   * the request: a `missing` condition the router finds in part of a value past any length a matcher
   * of upwind's tries, which held the redirect there, let a request past a middleware that denies it.
   */
  it('runs the middleware where the router does not hold the redirect', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ ...REDIRECT, missing: [{ type: 'header', key: 'x-token', value: 'secret' }] }]),
    );
    proxy.mockResolvedValueOnce(Response.json({ denied: true }, { status: 401 }));

    const response = await handle('/order/redirect', { 'x-token': `${'a'.repeat(5000)}secret` });

    expect(response.status).toBe(401);
    expect(proxy).toHaveBeenCalledTimes(1);
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });
});
