import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A middleware's rewrite to a page's path with a slash after it. `next start` looks the page up
 * without the slash, and answers it; the router the Function runs compares paths as they are, and
 * found no page there.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// The render's own answer is the test's to choose.
vi.mock(import('../src/node-bridge.ts'), () => {
  const render = vi.fn(() => Promise.resolve(new Response('rendered')));
  return { invokeNodeHandler: render };
});

const PAGE = '/news';
/** A page whose name reads as a file's, which no spelling with a slash after it stands for. */
const VERSION = '/notes/v1.2';
const NOT_FOUND = '/_not-found';
const MIDDLEWARE = '/_middleware';

/** The router runs for real; only its immutable deployment bundle is supplied by this test. */
function deployment(config: Record<string, unknown> = {}): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '', ...config },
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
      entrypoints: [
        { id: PAGE, kind: 'app-page', pathname: PAGE },
        { id: VERSION, kind: 'app-page', pathname: VERSION },
        { id: NOT_FOUND, kind: 'app-page', pathname: NOT_FOUND },
      ],
    },
    pathnames: [PAGE, VERSION, NOT_FOUND],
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

/** The answer to a request a middleware rewrites to `to`. */
function rewrittenTo(to: string, config?: Record<string, unknown>): Promise<Response> {
  vi.mocked(getStore).mockReturnValue(deployment(config));
  const headers = { 'x-middleware-rewrite': to };
  const middleware: WebHandler = () => Promise.resolve(new Response(null, { headers }));
  const app: AppModule = {
    entries: {
      [MIDDLEWARE]: () => ({ handler: middleware }),
      [PAGE]: () => ({ handler: page }),
      [VERSION]: () => ({ handler: page }),
      [NOT_FOUND]: () => ({ handler: page }),
    },
  };
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request('https://app.test/a'),
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
}

describe('a middleware rewrite to a path with a slash after it', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders the page the path names without it, and says the rewrite as it was given', async () => {
    const response = await rewrittenTo('https://app.test/news/?from=a');

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-rewrite')).toBe('/news/?from=a');
    await expect(response.text()).resolves.toBe('rendered');
  });

  /**
   * An application that keeps the slash, or asks Next.js to redirect neither spelling, has its pages
   * looked up under both by another way (`slashSpellings`), which this build names none of.
   */
  it.each([{ trailingSlash: true }, { skipTrailingSlashRedirect: true }])(
    'leaves the path as it is under %j',
    async (config) => {
      const response = await rewrittenTo('https://app.test/news/', config);

      expect(response.status).toBe(404);
    },
  );

  /**
   * But not one after a name with an extension, which is under that name alone in every application:
   * `request.nextUrl.clone()` keeps the slash the request's own path had, whatever is put before it.
   */
  it.each([{}, { trailingSlash: true }, { skipTrailingSlashRedirect: true }])(
    'renders a page named as a file is, without the slash, under %j',
    async (config) => {
      const response = await rewrittenTo(`https://app.test${VERSION}/`, config);

      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toBe('rendered');
    },
  );

  it('leaves a path of another origin as it is', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (input: Request | URL | string) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return Promise.resolve(new Response('from elsewhere'));
    });

    const response = await rewrittenTo('https://elsewhere.test/news/');

    await expect(response.text()).resolves.toBe('from elsewhere');
    expect(asked).toStrictEqual(['https://elsewhere.test/news/']);
  });
});
