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

/** The router runs for real, ahead of a middleware that covers every path and a dynamic page. */
function deployment(beforeMiddleware: Route[], shouldNormalizeNextData = false): Store {
  const dynamic = { sourceRegex: '^/order/(?<nxtPslug>[^/]+?)(?:/)?$', destination: PAGE };
  return {
    manifest: {
      buildId: BUILD_ID,
      config: { basePath: '' },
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
    vi.mocked(getStore).mockReturnValue(deployment([PHASE_RULE, REDIRECT], true));

    const response = await handle(`/_next/data/${BUILD_ID}/order/redirect.json`);

    expect(response.status).toBe(307);
    expect(proxy).not.toHaveBeenCalled();
  });
});
