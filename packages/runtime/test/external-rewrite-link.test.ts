import { MIDDLEWARE_DONE_HEADER, PROXIED_ANSWER_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * Routing's `Link` on another origin's answer to an external rewrite: set over the answer's own, as
 * every other field routing collected is. Next.js lays a `Link` routing collected ahead of a
 * page's own preloads only because the page appends them after routing set it; of a proxied
 * answer it renders nothing, and two origins' `Link`s joined would give a crawler two canonicals.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// Nothing here renders.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const MIDDLEWARE = '/_middleware';
const CANONICAL = '<https://site.example/ru>; rel="canonical"';
const UPSTREAM_CANONICAL = '<https://upstream.example/page>; rel="canonical"';

/** A build that rewrites `/external` to another origin, its middleware running for every path. */
function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [{ sourceRegex: '^/external$', destination: 'https://upstream.test/page' }],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [],
    },
    pathnames: [],
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

/** A middleware that lets the request on with a `Link` and another field of its own. */
const middleware: WebHandler = () => {
  return Promise.resolve(
    new Response(null, {
      headers: { 'x-middleware-next': '1', link: CANONICAL, 'x-said': 'middleware' },
    }),
  );
};
const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } };

function handle(headers: Record<string, string> = {}): Promise<Response> {
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request('https://app.test/external', { headers }),
    waitUntil: () => {
      // Nothing is scheduled.
    },
  });
}

describe('routing’s Link on an answer an external rewrite proxied', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
    const upstream = new Response('upstream', {
      headers: { link: UPSTREAM_CANONICAL, 'x-said': 'upstream' },
    });
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(upstream));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is set over the answer’s own, as every other field routing collected is', async () => {
    const response = await handle();
    await response.body?.cancel();

    expect({
      link: response.headers.get('link'),
      said: response.headers.get('x-said'),
      proxied: response.headers.get(PROXIED_ANSWER_HEADER),
    }).toStrictEqual({ link: CANONICAL, said: 'middleware', proxied: null });
  });

  /**
   * The edge that ran the middleware lays what it collected on the answer as well, and is told the
   * answer is another origin's, to set a `Link` over it alike (`PROXIED_ANSWER_HEADER`).
   */
  it('says the answer is proxied where the edge ran the middleware', async () => {
    const response = await handle({ [MIDDLEWARE_DONE_HEADER]: '1' });
    await response.body?.cancel();

    expect({
      link: response.headers.get('link'),
      proxied: response.headers.get(PROXIED_ANSWER_HEADER),
    }).toStrictEqual({ link: UPSTREAM_CANONICAL, proxied: '1' });
  });
});
