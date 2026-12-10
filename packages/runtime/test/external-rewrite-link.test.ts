import { MIDDLEWARE_DONE_HEADER, PROXIED_ANSWER_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * Routing's `Link` on another origin's answer to an external rewrite: only where the origin names
 * none. Next.js's router sets what it collected on the response and then proxies, and the proxy
 * writes each header of the origin's answer over it (`router-server.ts`, `proxy-request.ts`).
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// The one route handler here hands back another origin's answer as it came.
vi.mock(import('../src/node-bridge.ts'), () => {
  const relayed = (): Promise<Response> => fetch('https://upstream.test/page');
  return { invokeNodeHandler: relayed };
});

const MIDDLEWARE = '/_middleware';
const RELAY = '/api/relay';
const RULE_LINK = '<https://site.example/>; rel="canonical"';
const MIDDLEWARE_LINK = '<https://site.example/ru>; rel="canonical"';
const UPSTREAM_LINK = '<https://upstream.example/page>; rel="canonical"';

/**
 * A build that rewrites `/external` to another origin, and whose route handler at `/api/relay`
 * fetches it itself. A header rule of `next.config` and its middleware both set a `Link` on every
 * path.
 */
function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: [{ sourceRegex: '^/.*$', headers: { link: RULE_LINK } }],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [{ sourceRegex: '^/external$', destination: 'https://upstream.test/page' }],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [{ id: RELAY, kind: 'app-route', pathname: RELAY }],
    },
    pathnames: [RELAY],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

const middleware: WebHandler = () => {
  return Promise.resolve(
    new Response(null, { headers: { 'x-middleware-next': '1', link: MIDDLEWARE_LINK } }),
  );
};
const relay: NodeHandler = () => Promise.resolve();
const app: AppModule = {
  entries: {
    [MIDDLEWARE]: () => ({ handler: middleware }),
    [RELAY]: () => ({ handler: relay }),
  },
};
const FROM_THE_EDGE = { [MIDDLEWARE_DONE_HEADER]: '1' };

/** `pathname`, sent with `headers`, where the origin answers with `upstream`. */
async function answered(
  upstream: Record<string, string>,
  headers: Record<string, string> = {},
  pathname = '/external',
): Promise<{ link: string | null; proxied: string | null }> {
  const origin = new Response('upstream', { headers: upstream });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(origin));
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${pathname}`, { headers }),
    waitUntil: () => {
      // Nothing is scheduled.
    },
  });
  await response.body?.cancel();
  return {
    link: response.headers.get('link'),
    proxied: response.headers.get(PROXIED_ANSWER_HEADER),
  };
}

describe('routing’s Link on an answer an external rewrite proxied', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    ['leaves the origin’s own', { link: UPSTREAM_LINK }, UPSTREAM_LINK],
    ['is the middleware’s, not a rule’s, where the origin names none', {}, MIDDLEWARE_LINK],
    ['is the middleware’s where the origin’s is empty', { link: '' }, MIDDLEWARE_LINK],
  ])('%s', async (_, upstream, link) => {
    await expect(answered(upstream)).resolves.toStrictEqual({ link, proxied: null });
  });

  /**
   * The edge that ran the middleware lays the middleware's on the answer after this, where a rule's
   * may stand already: the answer names what routing laid on it (`PROXIED_ANSWER_HEADER`).
   */
  it.each([
    ['the origin’s own', { link: UPSTREAM_LINK }, UPSTREAM_LINK, '1'],
    ['a rule’s, the origin naming none', {}, RULE_LINK, '1,link'],
    ['a rule’s, the origin’s being empty', { link: '' }, RULE_LINK, '1,link'],
  ])('tells the edge that ran the middleware it is %s', async (_, upstream, link, proxied) => {
    await expect(answered(upstream, FROM_THE_EDGE)).resolves.toStrictEqual({ link, proxied });
  });

  /** The word is the runtime's alone, whatever the origin says under its name. */
  it.each(['1', '1,link', 'link'])('takes no such word from the origin: %s', async (said) => {
    const upstream = { link: UPSTREAM_LINK, [PROXIED_ANSWER_HEADER]: said };

    await expect(answered(upstream, FROM_THE_EDGE)).resolves.toStrictEqual({
      link: UPSTREAM_LINK,
      proxied: '1',
    });
    await expect(answered(upstream)).resolves.toStrictEqual({ link: UPSTREAM_LINK, proxied: null });
  });

  /** The application's own answer, whatever it was made of: not one a rewrite proxied. */
  it.each(['1', '1,link', 'link'])(
    'nor from one a route handler hands back as it came: %s',
    async (said) => {
      const upstream = { link: UPSTREAM_LINK, [PROXIED_ANSWER_HEADER]: said };

      await expect(answered(upstream, FROM_THE_EDGE, RELAY)).resolves.toStrictEqual({
        link: `${RULE_LINK}, ${UPSTREAM_LINK}`,
        proxied: null,
      });
    },
  );
});
