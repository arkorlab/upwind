import {
  MIDDLEWARE_DONE_HEADER,
  PROXIED_ANSWER_HEADER,
  PROXIED_LINK_OWN,
} from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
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

// Nothing here renders.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const MIDDLEWARE = '/_middleware';
const RULE_LINK = '<https://site.example/>; rel="canonical"';
const MIDDLEWARE_LINK = '<https://site.example/ru>; rel="canonical"';
const UPSTREAM_LINK = '<https://upstream.example/page>; rel="canonical"';

/**
 * A build that rewrites `/external` to another origin, a header rule of `next.config` and its
 * middleware both setting a `Link` on every path.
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

const middleware: WebHandler = () => {
  return Promise.resolve(
    new Response(null, { headers: { 'x-middleware-next': '1', link: MIDDLEWARE_LINK } }),
  );
};
const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } };

/** `/external`, sent with `headers`, where the origin names `upstream` as its `Link`. */
async function answered(
  upstream: string | undefined,
  headers: Record<string, string> = {},
): Promise<{ link: string | null; proxied: string | null }> {
  const origin = new Response('upstream', {
    headers: upstream === undefined ? {} : { link: upstream },
  });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(origin));
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request('https://app.test/external', { headers }),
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
    ['leaves the origin’s own', UPSTREAM_LINK, UPSTREAM_LINK],
    ['is the middleware’s, not a rule’s, where the origin names none', undefined, MIDDLEWARE_LINK],
    ['is the middleware’s where the origin’s is empty', '', MIDDLEWARE_LINK],
  ])('%s', async (_, upstream, link) => {
    await expect(answered(upstream)).resolves.toStrictEqual({ link, proxied: null });
  });

  /**
   * The edge that ran the middleware lays the middleware's on the answer after this, where a rule's
   * may stand already: the answer says which of the two `Link`s it carries (`PROXIED_ANSWER_HEADER`).
   */
  it.each([
    ['the origin’s own', UPSTREAM_LINK, UPSTREAM_LINK, PROXIED_LINK_OWN],
    ['a rule’s, the origin naming none', undefined, RULE_LINK, '1'],
  ])('tells the edge that ran the middleware it is %s', async (_, upstream, link, proxied) => {
    await expect(answered(upstream, { [MIDDLEWARE_DONE_HEADER]: '1' })).resolves.toStrictEqual({
      link,
      proxied,
    });
  });
});
