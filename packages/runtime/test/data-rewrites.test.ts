import {
  type EntrypointKind,
  pagesDataPathnameUnder,
  type Route,
  type RouteHas,
} from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * A Pages Router client's request for a page's props, in an application with a middleware. Next.js's
 * router reads the page's path off it, with the slash the application keeps its pages behind, and
 * routes that: the middleware, the rewrites, the page. `@next/routing` reads the path without the
 * slash, and names the page's data after whatever a rewrite made of it: `/legacy/ssr/` became
 * `/_next/data/build/legacy/ssr/.json`, and each navigation to a page a middleware rewrites, in an
 * application with `trailingSlash`, showed the 404 page.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

vi.mock(import('../src/node-bridge.ts'), () => {
  const answered = vi.fn(() => Promise.resolve(new Response('{"pageProps":{}}')));
  return { invokeNodeHandler: answered };
});

const BUILD = 'build';
const PAGES: EntrypointKind = 'pages';
const HOST = 'https://app.test';
const MIDDLEWARE = '/_middleware';
const LOCALES = ['en', 'ja'];

/** `matcher: '/((?!_next/).*)'`, as Next.js 16.5.3 compiles it, and in an application with `i18n`. */
const EVERY_PAGE = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/).*))(\.json)?[\/#\?]?$`;
const EVERY_PAGE_BEHIND_A_LOCALE = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))(?:\/((?!_next\/).*))(\.json)?[\/#\?]?$`;
/** `matcher: '/docs/(.*)'`. */
const BELOW_DOCS = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?\/docs(?:\/(.*))(\.json)?[\/#\?]?$`;

interface Application {
  readonly config?: Readonly<Record<string, unknown>> & { readonly basePath?: string };
  /** Its pages with props rendered for each request, by name. */
  readonly pages?: readonly string[];
  readonly matcher?: string;
  /** What the matcher asks of the request beside its path. */
  readonly has?: readonly RouteHas[];
  readonly rewrites?: readonly Route[];
}

function dataOf(page: string, basePath = ''): string {
  return pagesDataPathnameUnder(BUILD, basePath, page);
}

function deployment(application: Application): Store {
  const {
    config,
    has = [],
    matcher = EVERY_PAGE,
    pages = ['/legacy/ssr'],
    rewrites = [],
  } = application;
  const manifest = {
    buildId: BUILD,
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
      ...config,
    },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [{ sourceRegex: matcher, has }],
      beforeFiles: rewrites,
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: true,
    },
    entrypoints: pages
      .flatMap((page) => [page, dataOf(page, config?.basePath)])
      .map((pathname) => ({ id: pathname, kind: PAGES, pathname })),
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    ...routerPathnames(manifest),
    dynamicRoutes: routerDynamicRoutes(manifest),
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    renderedPages: new Set(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

const page: NodeHandler = () => Promise.resolve();

interface Answer {
  readonly status: number;
  /** What the client is told of the rewrite. */
  readonly rewrite: string | null;
  /** The URL the page's handler was asked for its props at. */
  readonly rendered: string | undefined;
  /** The page the middleware was asked for, where it was. */
  readonly asked: string | undefined;
}

/** The answer to a client's request for `path`'s props, which a middleware rewrites as `to` says. */
async function propsOf(
  path: string,
  application: Application,
  to?: (url: URL) => URL,
): Promise<Answer> {
  const store = deployment(application);
  vi.mocked(getStore).mockReturnValue(store);
  let asked: string | undefined;
  const middleware: WebHandler = (request) => {
    const url = new URL(request.url);
    asked = `${url.pathname}${url.search}`;
    const target = to?.(url);
    const headers: HeadersInit =
      target === undefined
        ? { 'x-middleware-next': '1' }
        : { 'x-middleware-rewrite': target.href, 'x-nextjs-rewrite': target.pathname };
    return Promise.resolve(new Response(null, { headers }));
  };
  const app: AppModule = {
    entries: {
      [MIDDLEWARE]: () => ({ handler: middleware }),
      ...Object.fromEntries(
        store.manifest.entrypoints.map(({ id }) => [id, () => ({ handler: page })]),
      ),
    },
  };
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${HOST}${path}`, { headers: { 'x-nextjs-data': '1' } }),
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
  return {
    status: response.status,
    rewrite: response.headers.get('x-nextjs-rewrite'),
    rendered: vi.mocked(invokeNodeHandler).mock.calls.at(-1)?.[0].url?.split('?', 1)[0],
    asked,
  };
}

/** What `request.nextUrl.clone()` makes of a path put before the page's: its slash stays. */
function behindLegacy(url: URL): URL {
  return new URL(`/legacy${url.pathname}${url.search}`, url);
}

describe('a request for a page’s props, in an application with a middleware', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    [{}, '/ssr', '/legacy/ssr'],
    [{ skipTrailingSlashRedirect: true }, '/ssr', '/legacy/ssr'],
    [{ trailingSlash: true }, '/ssr/', '/legacy/ssr/'],
  ])(
    'is answered with those of the page it is rewritten to, under %j',
    async (config, asked, rewrite) => {
      await expect(propsOf(dataOf('/ssr'), { config }, behindLegacy)).resolves.toStrictEqual({
        status: 200,
        rewrite,
        rendered: dataOf('/legacy/ssr'),
        asked,
      });
    },
  );

  it('is answered with those of the root it is rewritten to, a slash after its base path', async () => {
    const answer = await propsOf(
      dataOf('/docs/ssr', '/docs'),
      { config: { basePath: '/docs', trailingSlash: true }, pages: ['/docs', '/docs/ssr'] },
      (url) => new URL('/docs/', url),
    );

    expect(answer).toStrictEqual({
      status: 200,
      rewrite: '/docs/',
      rendered: '/docs/_next/data/build/index.json',
      asked: '/docs/ssr/',
    });
  });

  /** A rewrite of `next.config` may lead to a path as the application writes its links, slash and all. */
  it.each([
    ['/legacy/ssr/', '/ssr'],
    ['/legacy/ssr/?from=rule', '/ssr'],
    ['/legacy/$1/', '/ssr'],
    ['/legacy/ssr', '/ssr'],
  ])('is answered with those of the page the destination %s names', async (destination, path) => {
    const rewrites = [{ sourceRegex: String.raw`^(?:\/([^\/]+?))(?:\/)?$`, destination }];
    const answer = await propsOf(dataOf(path), { config: { trailingSlash: true }, rewrites });

    expect(answer).toMatchObject({ status: 200, rendered: dataOf('/legacy/ssr') });
  });
});

/**
 * A middleware runs for a page's props wherever it runs for the page: its matchers are tried on the
 * page's path, with the slash the application keeps its pages behind, of which `/docs/(.*)` holds
 * where it does not hold of `/docs`.
 */
describe('the middleware, for a request for a page’s props', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const i18n = { locales: LOCALES, defaultLocale: 'en' };

  it.each([
    // The page's path as the middleware is handed it, where its matcher holds of it.
    { path: '/docs', matcher: BELOW_DOCS, config: { trailingSlash: true }, asked: '/docs/' },
    { path: '/docs', matcher: BELOW_DOCS, config: {}, asked: undefined },
    {
      path: '/docs',
      matcher: BELOW_DOCS,
      config: { trailingSlash: true, skipProxyUrlNormalize: true },
      asked: undefined,
    },
    { path: '/docs/a', matcher: BELOW_DOCS, config: {}, asked: '/docs/a' },
    { path: '/other', matcher: BELOW_DOCS, config: { trailingSlash: true }, asked: undefined },
    {
      path: '/ja',
      matcher: EVERY_PAGE_BEHIND_A_LOCALE,
      config: { trailingSlash: true, i18n },
      asked: '/ja/',
    },
    { path: '/ja', matcher: EVERY_PAGE_BEHIND_A_LOCALE, config: { i18n }, asked: undefined },
    {
      path: '/ja/ssr',
      matcher: EVERY_PAGE_BEHIND_A_LOCALE,
      config: { i18n },
      asked: '/ja/ssr',
    },
  ])('runs for $path under $config: $asked', async ({ asked, config, matcher, path }) => {
    const answer = await propsOf(dataOf(path), { config, matcher, pages: [path] });

    expect(answer.asked).toBe(asked);
    expect(answer.status).toBe(200);
  });

  it('runs for a path its matcher names, asked for escaped', async () => {
    const matcher = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?\/日本(\.json)?[\/#\?]?$`;
    const answer = await propsOf('/_next/data/build/%E6%97%A5%E6%9C%AC.json', { matcher });

    expect(answer.asked).toBe('/%E6%97%A5%E6%9C%AC');
  });

  /** The conditions of a matcher stay the router's to judge, on the request's own headers. */
  it('runs only where the conditions of its matcher hold as well', async () => {
    let ran = 0;
    const middleware: WebHandler = () => {
      ran += 1;
      return Promise.resolve(new Response(null, { headers: { 'x-middleware-next': '1' } }));
    };
    const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } };
    for (const value of ['1', '2']) {
      const has: RouteHas[] = [{ type: 'header', key: 'x-nextjs-data', value }];
      vi.mocked(getStore).mockReturnValue(
        deployment({ config: { trailingSlash: true }, pages: ['/docs'], matcher: BELOW_DOCS, has }),
      );
      await handleRequest({
        app,
        edge: { entries: {} },
        request: new Request(`${HOST}${dataOf('/docs')}`, { headers: { 'x-nextjs-data': '1' } }),
        waitUntil: () => {
          // Nothing is scheduled for these renders.
        },
      });
    }

    expect(ran).toBe(1);
  });
});
