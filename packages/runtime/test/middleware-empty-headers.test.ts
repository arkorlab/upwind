import type { Route } from '@stayingupwind/core/bundle';
import { MIDDLEWARE_ONLY_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { deploymentConfig, getStore, type Store } from '../src/store.ts';

/**
 * A header a middleware sets to nothing. Next.js's router reads one only where it holds something:
 * an empty one takes nothing off what a rule of `next.config` set or the client sent, and an empty
 * rewrite, redirect or list of headers to hand on is none.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn(), deploymentConfig: vi.fn() };
});

// The render's own answer is the test's to choose.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: vi.fn(() => Promise.resolve(new Response('rendered'))),
  };
});

const PAGE = '/news';
const MIDDLEWARE = '/_middleware';
const RULE: Route = { sourceRegex: '^/news$', headers: { 'x-robots-tag': 'noindex' } };
const CONFIG = {
  basePath: '',
  trailingSlash: false,
  skipTrailingSlashRedirect: false,
  poweredByHeader: true,
};

/** The router runs for real; only its immutable deployment bundle is supplied by this test. */
function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: CONFIG,
      routing: {
        beforeMiddleware: [RULE],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [{ id: PAGE, kind: 'app-page', pathname: PAGE }],
    },
    pathnames: [PAGE],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    renderedPages: new Set(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

const page: NodeHandler = () => Promise.resolve();

/** The answer to a request for the page behind a middleware that answers with `answer`. */
function answered(answer: Response, headers: Record<string, string> = {}): Promise<Response> {
  const middleware: WebHandler = () => Promise.resolve(answer);
  const app: AppModule = {
    entries: { [MIDDLEWARE]: () => ({ handler: middleware }), [PAGE]: () => ({ handler: page }) },
  };
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${PAGE}`, { headers }),
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
}

/** What a middleware that lets the request on answers with, `headers` beside. */
function next(headers: Record<string, string>): Response {
  return new Response(null, { headers: { 'x-middleware-next': '1', ...headers } });
}

/** The headers the page was rendered for. */
function handedOn(): Headers {
  const [call] = vi.mocked(invokeNodeHandler).mock.calls;
  if (call === undefined) {
    throw new Error('no page was rendered');
  }
  return call[0].request.headers;
}

describe('a header a middleware sets to nothing', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
    vi.mocked(deploymentConfig).mockReturnValue({ ...CONFIG, i18n: undefined });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('leaves the header a rule of `next.config` set', async () => {
    const response = await answered(next({ 'x-robots-tag': '', 'x-seen': 'proxy' }));

    await expect(response.text()).resolves.toBe('rendered');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('x-seen')).toBe('proxy');
  });

  it('leaves the header the client sent', async () => {
    await answered(next({ 'x-tenant': '' }), { 'x-tenant': 'acme' });

    expect(handedOn().get('x-tenant')).toBe('acme');
  });

  it('hands on every header the client sent where the list of those to hand on is empty', async () => {
    await answered(next({ 'x-middleware-override-headers': '' }), { 'x-tenant': 'acme' });

    expect(handedOn().get('x-tenant')).toBe('acme');
  });

  it('hands on one it sets on the request, empty', async () => {
    const answer = next({
      'x-middleware-override-headers': 'x-tenant',
      'x-middleware-request-x-tenant': '',
    });

    await answered(answer, { 'x-tenant': 'acme' });

    expect(handedOn().get('x-tenant')).toBe('');
  });

  it('is no rewrite, and no redirect', async () => {
    const response = await answered(next({ 'x-middleware-rewrite': '', location: '' }));

    expect(response.status).toBe(200);
    expect(response.headers.has('location')).toBe(false);
    await expect(response.text()).resolves.toBe('rendered');
  });

  it('leaves the header of a rule on an answer the middleware gives itself', async () => {
    const own = new Response('closed', { status: 503, headers: { 'x-robots-tag': '' } });

    const response = await answered(own);

    expect(response.status).toBe(503);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    await expect(response.text()).resolves.toBe('closed');
  });

  it('is not among those the edge is handed, but for one set on the request', async () => {
    const answer = next({
      'x-robots-tag': '',
      'x-seen': 'proxy',
      'x-middleware-override-headers': 'x-tenant',
      'x-middleware-request-x-tenant': '',
    });
    answer.headers.append('set-cookie', 'a=1');
    answer.headers.append('set-cookie', 'b=2');

    const response = await answered(answer, { [MIDDLEWARE_ONLY_HEADER]: '1' });

    expect(response.headers.has('x-robots-tag')).toBe(false);
    expect(response.headers.get('x-middleware-request-x-tenant')).toBe('');
    expect(response.headers.get('x-seen')).toBe('proxy');
    expect(response.headers.getSetCookie()).toStrictEqual(['a=1', 'b=2']);
  });
});
