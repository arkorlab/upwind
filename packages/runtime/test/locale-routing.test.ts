import type { ResolveRoutesResult } from '@next/routing';
import type { EntrypointKind, Route } from '@stayingupwind/core/bundle';
import { describe, expect, it, vi } from 'vitest';

import type { WebHandler } from '../src/app-module.ts';
import { routingOf, untraced } from '../src/resolve-request.ts';
import { landedRoute } from '../src/routing.ts';
import type { RoutedInput } from '../src/serve.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';
import { foundRoute } from '../src/unrouted.ts';

/**
 * What the router of an application with `i18n` lands a request on, with both routers' pages in it:
 * `next start` answers each of these requests so (16.5.3). Every path is routed behind a locale, and
 * the build names a file, an App Router page or handler and an API route without one, which left
 * every one of them 404 in the Function, and the rules of `next.config` and a middleware's matchers
 * holding of no API route.
 */

// Nothing is rendered: only where the router lands each request is asked.
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const MIDDLEWARE = '/_middleware';
/** The dynamic routes of each kind, in the order `next build` sorts them. */
const DYNAMIC = [
  '/api/items/[id]',
  '/api/old/[id]',
  '/dyn/[id]',
  '/legacy/[slug]',
  '/written/[id]',
  '/[lang]/about',
];

interface Built {
  readonly basePath?: string;
  readonly config?: Partial<Store['manifest']['config']>;
  readonly beforeMiddleware?: readonly Route[];
  readonly beforeFiles?: readonly Route[];
  readonly afterFiles?: readonly Route[];
}

/** A rule of `next.config`, as `next build` compiles one: behind each locale, carried on. */
function rewrite(source: string, destination: string): Route {
  return {
    source: `/:nextInternalLocale(en|ja)${source}`,
    sourceRegex: String.raw`^(?:\/(en|ja))${source}(?:\/)?$`,
    destination: `/$1${destination}`,
  };
}

/** One written with `locale: false`, compiled as it stands. */
function rewriteAsWritten(source: string, destination: string): Route {
  return { source, sourceRegex: String.raw`^${source}(?:\/)?$`, destination };
}

/** A dynamic route as `next build` writes one with `i18n`, collapsed with its payload's forms. */
function dynamicRoute(page: string, basePath: string): Route {
  const pattern = page.replace(/\[(?<name>\w+)\]/u, '(?<nxtP$<name>>[^/]+?)');
  const name = /\[(?<name>\w+)\]/u.exec(page)?.groups?.['name'] ?? '';
  return {
    source: page,
    sourceRegex: String.raw`^${basePath}[/]?(?<nextLocale>[^/]{1,})${pattern}(\.rsc|\.segments/.+\.segment\.rsc|)(?:/)?$`,
    destination: `${basePath}/$nextLocale${page}$3?nxtP${name}=$nxtP${name}`,
  };
}

function fileAt(pathname: string, contentType: string): Store['manifest']['staticFiles'][number] {
  const blob = { sha256: 'a'.repeat(64), byteLength: 1, contentType };
  return { pathname, blob, immutable: false };
}

/** An application with `i18n`, and in it pages and handlers of both routers and files. */
function deployment(built: Built = {}): Store {
  const { basePath = '' } = built;
  const kinds: Readonly<Record<string, EntrypointKind>> = {
    '/[lang]/about': 'app-page',
    '/dyn/[id]': 'app-page',
    '/': 'app-page',
    '/page': 'app-page',
    '/api/items/[id]': 'app-route',
    '/api/say': 'app-route',
    '/api/health': 'pages-api',
    '/api/old/[id]': 'pages-api',
    '/gssp': 'pages',
    '/en/gssp': 'pages',
    '/ja/gssp': 'pages',
    '/legacy/[slug]': 'pages',
    '/en/legacy/[slug]': 'pages',
    '/ja/legacy/[slug]': 'pages',
  };
  const named = (page: string): string => (page === '/' ? basePath || '/' : `${basePath}${page}`);
  const files = [
    ...['/hello.txt', '/foo%20bar.txt', '/_next/static/chunks/a.js'].map((path) =>
      fileAt(named(path), 'text/plain'),
    ),
    // A page of the Pages Router written out at build, once for every path it answers in a locale.
    ...['/en/written/[id]', '/ja/written/[id]'].map((path) => fileAt(named(path), 'text/html')),
  ];
  const prerenders = [
    { pathname: named('/dyn/日本'), route: named('/dyn/[id]') },
    { pathname: named('/en/about'), route: named('/[lang]/about') },
  ];
  const manifest = {
    buildId: 'b',
    config: {
      basePath,
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
      i18n: { defaultLocale: 'en', locales: ['en', 'ja'], localeDetection: false },
      ...built.config,
    },
    routing: {
      beforeMiddleware: built.beforeMiddleware ?? [],
      middlewareMatchers: [
        {
          source: '/:path*',
          sourceRegex: String.raw`^${basePath}(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?(\.json|\.rsc|\.segments\/.+\.segment\.rsc)?[\/#\?]?$`,
        },
      ],
      beforeFiles: built.beforeFiles ?? [],
      afterFiles: built.afterFiles ?? [],
      dynamicRoutes: DYNAMIC.map((page) => dynamicRoute(page, basePath)),
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: true,
    },
    entrypoints: Object.entries(kinds).map(([page, kind]) => {
      const pathname = named(page);
      return { id: pathname, kind, pathname };
    }),
    prerenders,
    staticFiles: files,
  };
  return {
    manifest,
    prerendersById: new Map(),
    prerendersByPathname: new Map(prerenders.map((prerender) => [prerender.pathname, prerender])),
    shellsByRoute: new Map(),
    staticFiles: new Map(files.map((file) => [file.pathname, file])),
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest),
    renderedPages: new Set(),
  } as unknown as Store;
}

interface Asking {
  readonly store?: Store;
  readonly headers?: Readonly<Record<string, string>>;
  /** The deployment's middleware; none runs without one. */
  readonly middleware?: (request: Request) => Response;
}

/** A middleware's answer that lets a request on, to another path where it names one. */
function onTo(path?: string): (request: Request) => Response {
  return ({ url }) => {
    const headers: Record<string, string> =
      path === undefined
        ? { 'x-middleware-next': '1' }
        : { 'x-middleware-rewrite': new URL(path, url).href };
    return new Response(null, { headers });
  };
}

async function routedFor(path: string, asking: Asking = {}): Promise<ResolveRoutesResult> {
  const { store = deployment(), middleware, headers = {} } = asking;
  const url = new URL(path, 'https://app.test');
  const request = new Request(url, { headers });
  const handler: WebHandler = (asked) => Promise.resolve(middleware?.(asked) ?? onTo()(request));
  const app = { entries: { [MIDDLEWARE]: () => ({ handler }) } };
  const waitUntil = vi.fn();
  const input = { app, edge: { entries: {} }, request, initURL: url.href, waitUntil };
  return routingOf(input as unknown as RoutedInput, store, {
    url,
    headers: new Headers(headers),
    body: undefined,
    skipMiddleware: middleware === undefined,
    skipHeaderRules: false,
    trace: untraced(),
  });
}

/** The route a request lands on and the path it is routed at, or that it lands on none. */
async function landing(path: string, asking: Asking = {}): Promise<string> {
  const { store = deployment() } = asking;
  const routed = await routedFor(path, { ...asking, store });
  if (!foundRoute(store, routed)) {
    return 'none';
  }
  const { route, target } = landedRoute(store, routed.resolvedPathname, routed.invocationTarget);
  return `${route} at ${target.pathname}`;
}

describe('an App Router page of an application with i18n', () => {
  it.each([
    ['/', '/ at /'],
    ['/page', '/page at /page'],
    ['/dyn/5', '/dyn/[id] at /dyn/5'],
    // A member the build prerendered, which it names by its own characters.
    ['/dyn/%E6%97%A5%E6%9C%AC', '/dyn/[id] at /dyn/%E6%97%A5%E6%9C%AC'],
    ['/api/say', '/api/say at /api/say'],
    ['/api/items/5', '/api/items/[id] at /api/items/5'],
  ])('is found without a locale: %s', async (path, at) => {
    await expect(landing(path)).resolves.toBe(at);
  });

  it.each(['/en', '/en/page', '/ja/page', '/JA/page', '/en/dyn/5', '/ja/dyn/5', '/ja/api/items/5'])(
    'is not found behind one: %s',
    async (path) => {
      await expect(landing(path)).resolves.toBe('none');
    },
  );

  it('is found with the locale where that is a segment of its own path', async () => {
    await expect(landing('/ja/about')).resolves.toBe('/[lang]/about at /ja/about');
    await expect(landing('/en/about')).resolves.toBe('/[lang]/about at /en/about');
    // The router's own locale is no segment of the page's path.
    await expect(landing('/about')).resolves.toBe('none');
    await expect(landing('/ja/en/about')).resolves.toBe('none');
  });

  it('is found under the base path', async () => {
    const store = deployment({ basePath: '/my-app' });

    await expect(landing('/my-app', { store })).resolves.toBe('/my-app at /my-app');
    await expect(landing('/my-app/page', { store })).resolves.toBe('/my-app/page at /my-app/page');
    await expect(landing('/my-app/dyn/5', { store })).resolves.toBe(
      '/my-app/dyn/[id] at /my-app/dyn/5',
    );
    await expect(landing('/my-app/ja/page', { store })).resolves.toBe('none');
    await expect(landing('/page', { store })).resolves.toBe('none');
  });
});

describe('a file of an application with i18n', () => {
  it.each([
    ['/hello.txt', '/hello.txt at /hello.txt'],
    ['/en/hello.txt', '/hello.txt at /hello.txt'],
    ['/foo%20bar.txt', '/foo%20bar.txt at /foo%20bar.txt'],
    ['/_next/static/chunks/a.js', '/_next/static/chunks/a.js at /_next/static/chunks/a.js'],
  ])('is found without a locale, and behind the default one: %s', async (path, at) => {
    await expect(landing(path)).resolves.toBe(at);
  });

  it('is not found behind another', async () => {
    await expect(landing('/ja/hello.txt')).resolves.toBe('none');
  });

  it('is found behind the default locale of a domain', async () => {
    const i18n = {
      defaultLocale: 'en',
      locales: ['en', 'ja'],
      domains: [{ domain: 'app.test', defaultLocale: 'ja' }],
    };
    const store = deployment({ config: { i18n } });

    await expect(landing('/hello.txt', { store })).resolves.toBe('/hello.txt at /hello.txt');
    await expect(landing('/ja/hello.txt', { store })).resolves.toBe('/hello.txt at /hello.txt');
  });

  it('is found under the asset prefix, which no locale goes in front of', async () => {
    const store = deployment({
      config: { assetPrefix: '/cdn' },
      beforeFiles: [
        {
          source: '/cdn/_next/:path+',
          sourceRegex: String.raw`^\/cdn\/_next(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))(?:\/)?$`,
          destination: '/_next/$1',
        },
      ],
    });

    await expect(landing('/cdn/_next/static/chunks/a.js', { store })).resolves.toBe(
      '/_next/static/chunks/a.js at /_next/static/chunks/a.js',
    );
  });
});

describe('a Pages Router page of an application with i18n', () => {
  it.each([
    ['/gssp', '/en/gssp at /en/gssp'],
    ['/ja/gssp', '/ja/gssp at /ja/gssp'],
    // Next.js reads a locale in any case.
    ['/JA/gssp', '/ja/gssp at /ja/gssp'],
    ['/legacy/a', '/en/legacy/[slug] at /en/legacy/a'],
    ['/JA/legacy/a', '/ja/legacy/[slug] at /ja/legacy/a'],
    ['/written/5', '/en/written/[id] at /en/written/5'],
    ['/en/written/5', '/en/written/[id] at /en/written/5'],
    ['/ja/written/5', '/ja/written/[id] at /ja/written/5'],
    ['/_next/data/b/gssp.json', 'none'],
  ])('is found behind each: %s', async (path, at) => {
    await expect(landing(path)).resolves.toBe(at);
  });
});

/**
 * The root is the locale alone to Next.js's router, with a slash after it only where the application
 * keeps its pages behind one, and `@next/routing` reads it as `/en/`: a rule or a matcher of `/(.*)`,
 * which asks for a slash after the locale, held of a root it does not hold of there.
 */
describe('the root of an application with i18n, for the rules of next.config', () => {
  const EVERYTHING_BEHIND_A_SLASH: Route = {
    source: '/:nextInternalLocale(en|ja)/(.*)',
    sourceRegex: String.raw`^(?:\/(en|ja))(?:\/(.*))(?:\/)?$`,
    headers: { 'x-behind-a-slash': 'yes' },
  };
  const EVERYTHING: Route = {
    source: '/:nextInternalLocale(en|ja)/:path*',
    sourceRegex: String.raw`^(?:\/(en|ja))(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
    headers: { 'x-everything': 'yes' },
  };

  it.each([
    ['/', false, false],
    ['/ja', false, false],
    ['/page', false, true],
    ['/', true, true],
    ['/ja/', true, true],
  ])('is read as %s, under trailingSlash %j', async (path, trailingSlash, behindASlash) => {
    const store = deployment({
      config: { trailingSlash },
      beforeMiddleware: [EVERYTHING_BEHIND_A_SLASH, EVERYTHING],
    });
    const { resolvedHeaders } = await routedFor(path, { store });

    expect(resolvedHeaders?.has('x-everything')).toBe(true);
    expect(resolvedHeaders?.has('x-behind-a-slash')).toBe(behindASlash);
  });
});

describe('an API route of an application with i18n', () => {
  it.each([
    ['/api/health', '/api/health at /api/health'],
    ['/api/old/5', '/api/old/[id] at /api/old/5'],
  ])('is found without a locale: %s', async (path, at) => {
    await expect(landing(path)).resolves.toBe(at);
  });

  it.each(['/en/api/health', '/ja/api/health', '/en/api/old/5', '/ja/api/old/5'])(
    'is not found behind one: %s',
    async (path) => {
      await expect(landing(path)).resolves.toBe('none');
    },
  );

  it('has the rules of next.config hold of it, as they are compiled to match behind a locale', async () => {
    const store = deployment({
      beforeMiddleware: [
        {
          sourceRegex: String.raw`^(?:\/(en|ja))\/api\/moved(?:\/)?$`,
          headers: { Location: '/$1/api/health' },
          status: 307,
        },
        {
          sourceRegex: String.raw`^(?:\/(en|ja))\/api(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
          headers: { 'x-api-rule': 'yes' },
        },
      ],
    });

    const moved = await routedFor('/api/moved', { store });
    const health = await routedFor('/api/health', { store });

    expect(moved.redirect?.status ?? moved.status).toBe(307);
    expect(health.resolvedPathname).toBe('/api/health');
    expect(health.resolvedHeaders?.get('x-api-rule')).toBe('yes');
  });

  it('has the middleware run for it, asked by the URL the client asked for', async () => {
    const asked: string[] = [];
    const routed = await routedFor('/api/closed?a=1', {
      middleware: ({ url }) => {
        asked.push(url);
        return new Response('no', { status: 401 });
      },
    });

    expect(asked).toStrictEqual(['https://app.test/api/closed?a=1']);
    expect(routed.middlewareResponded).toBe(true);
  });
});

describe('a rewrite of an application with i18n', () => {
  const store = deployment({
    beforeFiles: [rewrite('/b-file', '/hello.txt'), rewrite('/b-health', '/api/health')],
    afterFiles: [
      rewrite('/r-page', '/page'),
      rewrite('/r-root', ''),
      rewrite('/r-dyn/([^/]+?)', '/dyn/$2'),
      rewrite('/r-old/([^/]+?)', '/api/old/$2'),
      rewrite('/r-about', '/about'),
      rewrite('/r-gssp', '/gssp'),
      rewrite('/r-written/([^/]+?)', '/written/$2'),
      rewriteAsWritten('/en/lit', '/en/about'),
      rewriteAsWritten('/ja/lit', '/ja/about'),
      rewriteAsWritten('/en/bare', '/page'),
    ],
  });

  it.each([
    ['/b-file', '/hello.txt at /hello.txt'],
    ['/b-health', '/api/health at /api/health'],
    ['/ja/b-health', '/api/health at /api/health'],
    ['/r-page', '/page at /page'],
    ['/r-root', '/ at /'],
    ['/r-dyn/5', '/dyn/[id] at /dyn/5'],
    ['/r-old/5', '/api/old/[id] at /api/old/5'],
    ['/ja/r-old/5', '/api/old/[id] at /api/old/5'],
    ['/ja/r-about', '/[lang]/about at /ja/about'],
    ['/r-gssp', '/en/gssp at /en/gssp'],
    ['/ja/r-gssp', '/ja/gssp at /ja/gssp'],
    ['/r-written/5', '/en/written/[id] at /en/written/5'],
    ['/ja/r-written/5', '/ja/written/[id] at /ja/written/5'],
    ['/lit', '/[lang]/about at /en/about'],
    ['/ja/lit', '/[lang]/about at /ja/about'],
    ['/bare', '/page at /page'],
  ])('finds what it leads to: %s', async (path, at) => {
    await expect(landing(path, { store })).resolves.toBe(at);
  });

  it.each(['/ja/b-file', '/ja/r-page', '/ja/r-dyn/5', '/r-about'])(
    'finds nothing where Next.js has nothing behind the locale it carries on: %s',
    async (path) => {
      await expect(landing(path, { store })).resolves.toBe('none');
    },
  );

  it.each([
    ['/r-dyn/5', '/dyn/5'],
    ['/r-root', '/'],
    ['/ja/r-about', '/ja/about'],
    ['/page', null],
  ])('is said to the client’s router as the path of the page itself: %s', async (path, said) => {
    const { resolvedHeaders } = await routedFor(path, { store, headers: { rsc: '1' } });

    expect(resolvedHeaders?.get('x-nextjs-rewritten-path') ?? null).toBe(said);
  });
});

describe('a middleware’s rewrite in an application with i18n', () => {
  /** What Next.js’s adapter makes of a rewrite: a locale in front of a path that names none. */
  it.each([
    ['/mw', '/en/page', '/page at /page'],
    ['/mw', '/en', '/ at /'],
    ['/mw', '/en/dyn/7', '/dyn/[id] at /dyn/7'],
    ['/mw', '/en/hello.txt', '/hello.txt at /hello.txt'],
    ['/mw', '/en/about', '/[lang]/about at /en/about'],
    ['/mw', '/ja/about', '/[lang]/about at /ja/about'],
    ['/mw', '/en/gssp', '/en/gssp at /en/gssp'],
    ['/ja/mw', '/ja/gssp', '/ja/gssp at /ja/gssp'],
    ['/mw', '/en/api/health', '/api/health at /api/health'],
    ['/ja/mw', '/ja/api/old/5', '/api/old/[id] at /api/old/5'],
    ['/ja/mw', '/ja/page', 'none'],
    ['/ja/mw', '/ja/dyn/7', 'none'],
    // As it is written, where the application skips Next.js’s own spelling of a proxy’s URL, or the
    // proxy is written in Go: what has a locale is found in the request’s.
    ['/mw', '/page', '/page at /page'],
    ['/ja/mw', '/page', '/page at /page'],
    ['/ja/mw', '/dyn/7', '/dyn/[id] at /dyn/7'],
    ['/ja/mw', '/hello.txt', '/hello.txt at /hello.txt'],
    ['/ja/mw', '/about', 'none'],
    ['/mw', '/', '/ at /'],
    ['/mw', '/gssp', '/en/gssp at /en/gssp'],
    ['/ja/mw', '/gssp', '/ja/gssp at /ja/gssp'],
    ['/ja/mw', '/legacy/a', '/ja/legacy/[slug] at /ja/legacy/a'],
  ])('of %s to %s lands on %s', async (path, to, at) => {
    await expect(landing(path, { middleware: onTo(to) })).resolves.toBe(at);
  });

  it('is followed by the rules it meets there', async () => {
    const store = deployment({ afterFiles: [rewrite('/r-page', '/page')] });

    await expect(landing('/mw', { store, middleware: onTo('/en/r-page') })).resolves.toBe(
      '/page at /page',
    );
    await expect(landing('/mw', { store, middleware: onTo('/r-page') })).resolves.toBe(
      '/page at /page',
    );
  });

  it('has the middleware handed the URL as the client asked for it', async () => {
    const asked: string[] = [];
    const middleware = (request: Request): Response => {
      asked.push(new URL(request.url).pathname);
      return onTo()(request);
    };
    for (const path of ['/', '/page', '/en/page', '/JA/gssp', '/api/health', '/hello.txt']) {
      await routedFor(path, { middleware });
    }

    expect(asked).toStrictEqual([
      '/',
      '/page',
      '/en/page',
      '/JA/gssp',
      '/api/health',
      '/hello.txt',
    ]);
  });

  it('leaves the names the next request is routed by as they were', async () => {
    const store = deployment();

    await expect(landing('/mw', { store, middleware: onTo('/ja/about') })).resolves.toBe(
      '/[lang]/about at /ja/about',
    );
    await expect(landing('/page', { store, middleware: onTo() })).resolves.toBe('/page at /page');
    await expect(landing('/ja/page', { store, middleware: onTo() })).resolves.toBe('none');
  });
});
