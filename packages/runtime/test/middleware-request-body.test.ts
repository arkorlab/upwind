import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { deploymentConfig, getStore, type Store } from '../src/store.ts';

/**
 * The body of a request that has none, or as good as none: what a middleware reads of it, and what
 * the page behind the middleware is asked with.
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
        beforeMiddleware: [],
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

/** A middleware that lets the request on, and reads nothing of it. */
const passing: WebHandler = () =>
  Promise.resolve(new Response(null, { headers: { 'x-middleware-next': '1' } }));

function answered(middleware: WebHandler, request: Request): Promise<Response> {
  const app: AppModule = {
    entries: { [MIDDLEWARE]: () => ({ handler: middleware }), [PAGE]: () => ({ handler: page }) },
  };
  return handleRequest({
    app,
    edge: { entries: {} },
    request,
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
}

/** A `GET` as workerd hands one over that declares `Content-Length: 0`: with a body, of no bytes. */
function getOfNoBytes(): Request {
  const request = new Request(`https://app.test${PAGE}`, { headers: { 'content-length': '0' } });
  const body = new Response('').body;
  Object.defineProperty(request, 'body', { value: body });
  return request;
}

describe('a request without a body behind a middleware', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
    vi.mocked(deploymentConfig).mockReturnValue({ ...CONFIG, i18n: undefined });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('comes to an end where the middleware reads it', async () => {
    const read: string[] = [];
    const middleware: WebHandler = async (request) => {
      read.push(await request.text());
      return new Response(null, { headers: { 'x-middleware-next': '1' } });
    };

    const response = await answered(
      middleware,
      new Request(`https://app.test${PAGE}`, { method: 'POST' }),
    );

    await expect(response.text()).resolves.toBe('rendered');
    expect(read).toStrictEqual(['']);
  });

  it('is answered by the page where a GET declares one of no bytes', async () => {
    const response = await answered(passing, getOfNoBytes());

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('rendered');
    expect(vi.mocked(invokeNodeHandler)).toHaveBeenCalledTimes(1);
  });
});
