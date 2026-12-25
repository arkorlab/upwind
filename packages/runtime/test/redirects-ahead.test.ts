import type { Route } from '@stayingupwind/core/bundle';
import {
  MIDDLEWARE_DONE_HEADER,
  ORIGINAL_URL_HEADER,
  REDIRECTS_JUDGED_HEADER,
} from '@stayingupwind/core/paas';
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
  readonly i18n?: {
    readonly defaultLocale: string;
    readonly locales: string[];
    readonly localeDetection?: false;
  };
  readonly trailingSlash?: boolean;
}

/** The router runs for real, ahead of a middleware that covers every path and a dynamic page. */
function deployment(beforeMiddleware: Route[], options: Options = {}): Store {
  const { shouldNormalizeNextData = false, i18n, trailingSlash = false } = options;
  const dynamic = { sourceRegex: '^/order/(?<nxtPslug>[^/]+?)(?:/)?$', destination: PAGE };
  return {
    manifest: {
      buildId: BUILD_ID,
      config: { basePath: '', trailingSlash, ...(i18n !== undefined && { i18n }) },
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

  /** The edge says the scheme a visitor came over, and a rule sends plain HTTP on to HTTPS by it. */
  it.each([
    { scheme: 'http', status: 308, location: 'https://app.test/order/proxy' },
    { scheme: 'https', status: 202, location: null },
  ])('sends a visitor on to HTTPS who came over $scheme', async ({ scheme, status, location }) => {
    vi.mocked(getStore).mockReturnValue(
      deployment([
        {
          sourceRegex: '^(?:/(.*))$',
          has: [{ type: 'header', key: 'x-forwarded-proto', value: '^http$' }],
          headers: { Location: 'https://app.test/$1' },
          status: 308,
        },
      ]),
    );

    const response = await handle('/order/proxy', { 'x-forwarded-proto': scheme });

    expect(response.status).toBe(status);
    expect(response.headers.get('location')).toBe(location);
    expect(proxy).toHaveBeenCalledTimes(status === 308 ? 0 : 1);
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
   * whole (`matchHas`), as the router is handed it to (`routingRoutes`).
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
   * The router compares a value with the pattern's own text as well: the question is not asked with a
   * text a request can carry, or it would claim a redirect the routing that follows does not hold, and
   * the request would go on without the middleware.
   */
  it.each([String.raw`^(?:v\d+)$`, String.raw`v\d+`])(
    'runs the middleware for a request that carries the pattern itself: %s',
    async (carried) => {
      vi.mocked(getStore).mockReturnValue(
        deployment([
          {
            ...REDIRECT,
            has: [{ type: 'header', key: 'x-plan', value: String.raw`v\d+` }],
          },
        ]),
      );
      proxy.mockResolvedValueOnce(Response.json({ denied: true }, { status: 401 }));

      const response = await handle('/order/redirect', { 'x-plan': carried });

      expect(response.status).toBe(401);
      expect(proxy).toHaveBeenCalledTimes(1);
      expect(invokeNodeHandler).not.toHaveBeenCalled();
    },
  );

  /**
   * What the router normalizes to a page's path and Next.js does not: the question is not asked, the
   * middleware runs, and the redirect the router holds goes out once the middleware lets it on.
   */
  it('passes the query through a redirect the router answers after the middleware let it on', async () => {
    vi.mocked(getStore).mockReturnValue(deployment([REDIRECT], { shouldNormalizeNextData: true }));
    proxy.mockResolvedValueOnce(new Response(null, { headers: { 'x-middleware-next': '1' } }));

    const response = await handle(`/_next/data/${BUILD_ID}/order/redirect?original=preserved`);

    expect(response.status).toBe(307);
    expect(proxy).toHaveBeenCalledTimes(1);

    const location = new URL(response.headers.get('location')!, 'https://app.test');

    expect(location.searchParams.get('stage')).toBe('config-redirect');
    expect(location.searchParams.get('original')).toBe('preserved');
  });

  /**
   * A redirect the router does not hold leaves the middleware to run. A `missing` condition finds
   * only a whole value, however long the one the request carries: as Next.js has it, the redirect of a
   * request whose token merely ends in the one the rule names answers ahead of the middleware.
   */
  it('runs the middleware where the router does not hold the redirect', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ ...REDIRECT, missing: [{ type: 'header', key: 'x-token', value: 'secret' }] }]),
    );
    proxy.mockResolvedValueOnce(Response.json({ denied: true }, { status: 401 }));

    const named = await handle('/order/redirect', { 'x-token': 'secret' });

    expect(named.status).toBe(401);
    expect(proxy).toHaveBeenCalledTimes(1);

    const longer = await handle('/order/redirect', { 'x-token': `${'a'.repeat(5000)}secret` });

    expect(longer.status).toBe(307);
    expect(proxy).toHaveBeenCalledTimes(1);
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });
});

/**
 * The one redirect Next.js answers ahead of every rule there is (`router-server.ts`): a visitor of the
 * root of an application with `i18n`, sent to the locale they prefer. `@next/routing` sends it once the
 * middleware has run, with a slash after the locale whatever the application keeps its pages behind.
 */
describe('the redirect of the root to the locale a visitor prefers', () => {
  const I18N = { defaultLocale: 'en', locales: ['en', 'ja'] };
  const JAPANESE = { 'accept-language': 'ja' };

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment([PHASE_RULE], { i18n: I18N }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    ['/', JAPANESE, '/ja'],
    ['/?q=1', JAPANESE, '/ja?q=1'],
    ['/', { ...JAPANESE, cookie: 'NEXT_LOCALE=en' }, null],
    ['/', { cookie: 'NEXT_LOCALE=ja' }, '/ja'],
    ['/order/a', JAPANESE, null],
    ['/en', JAPANESE, null],
  ])('answers %s, sent with %o, before the middleware runs: %s', async (path, headers, to) => {
    const response = await handle(path, headers);

    expect(response.status).toBe(to === null ? 202 : 307);
    expect(response.headers.get('location')).toBe(to);
    // No rule was asked yet, and none lays its headers on it.
    expect(response.headers.has('x-contract-phase')).toBe(to === null);
    expect(proxy).toHaveBeenCalledTimes(to === null ? 1 : 0);
  });

  it('has the slash the application keeps its pages behind', async () => {
    vi.mocked(getStore).mockReturnValue(deployment([], { i18n: I18N, trailingSlash: true }));

    const response = await handle('/', JAPANESE);

    expect(response.headers.get('location')).toBe('/ja/');
  });

  it('is none where the application detects no locale', async () => {
    const i18n = { ...I18N, localeDetection: false as const };
    vi.mocked(getStore).mockReturnValue(deployment([], { i18n }));

    const response = await handle('/', JAPANESE);

    expect(response.status).toBe(202);
  });

  /** An edge from before it judged this redirect says only that it ran the middleware. */
  it.each([
    ['/order/a', { [ORIGINAL_URL_HEADER]: 'https://app.test/' }, '/ja'],
    ['/', { [ORIGINAL_URL_HEADER]: 'https://app.test/order/a' }, null],
    ['/', { [ORIGINAL_URL_HEADER]: 'https://app.test/', [REDIRECTS_JUDGED_HEADER]: '1' }, null],
  ])(
    'is judged on the URL the client asked for, and once: %s, sent with %o',
    async (path, headers, to) => {
      const response = await handle(path, {
        ...JAPANESE,
        [MIDDLEWARE_DONE_HEADER]: '1',
        ...headers,
      });

      expect(response.headers.get('location')).toBe(to);
      expect(proxy).not.toHaveBeenCalled();
    },
  );
});

/**
 * A rule for one host is not another's (`matchHas`). The router would take `example.com` for a part
 * of `www.example.com`, and the redirect from the one to the other answered the other with itself.
 */
describe('a rule of next.config for one host', () => {
  const APEX: Route = {
    sourceRegex: '^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$',
    has: [{ type: 'host', value: 'example.com' }],
    headers: { Location: 'https://www.example.com/$1' },
    status: 308,
  };

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment([APEX]));
    proxy.mockResolvedValue(new Response(null, { headers: { 'x-middleware-next': '1' } }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { host: 'example.com', location: 'https://www.example.com/order/one' },
    { host: 'www.example.com', location: null },
    { host: 'shop.example.com', location: null },
    { host: 'example.com.test', location: null },
  ])('answers $host alone: $location', async ({ host, location }) => {
    const app: AppModule = {
      entries: { [MIDDLEWARE]: () => ({ handler: proxy }), [PAGE]: () => ({ handler: page }) },
    };
    const response = await handleRequest({
      app,
      edge: { entries: {} },
      request: new Request(`https://${host}/order/one`),
      waitUntil: () => {
        /* No work is scheduled. */
      },
    });

    expect(response.headers.get('location')).toBe(location);
    expect(response.status).toBe(location === null ? 200 : 308);
  });
});
