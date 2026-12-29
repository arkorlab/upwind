import {
  type EntrypointKind,
  pagesDataPathnameUnder,
  type Route,
} from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * A client's request for the props of a page that has none. In an application with a middleware the
 * Pages Router's client asks for those of every page it goes to or shows a link to, and Next.js
 * answers 200 and names the page (`server/base-server.ts`). Answered 404, the page was shown all the
 * same, and every link to one left an error in the browser's console.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// No page is rendered for its props: one without any is answered for by its name.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const BUILD = 'build';
const HOST = 'https://app.test';
const MIDDLEWARE = '/_middleware';
const HTML = 'text/html; charset=utf-8';
const LOCALES = ['en', 'ja'];
const I18N = { defaultLocale: 'en', locales: LOCALES };

/** The routes `next build` writes for the dynamic pages here. */
const PAGE_ROUTES: Route[] = ['/written/[id]', '/initial/[id]'].map((source) => {
  const sourceRegex = `^[/]?${source.replace('[id]', '(?<nxtPid>[^/]+?)')}(?:/)?$`;
  return { source, sourceRegex, destination: `${source}?nxtPid=$nxtPid` };
});
/** And in an application with a middleware, for the props of the pages it wrote out at build. */
const PROPS_ROUTES: Route[] = [
  {
    source: '/about',
    sourceRegex: String.raw`^/_next/data/build[/]?/about\.json(?:/)?$`,
    destination: '/about',
  },
  {
    source: '/written/[id]',
    sourceRegex: String.raw`^/_next/data/build[/]?/written/(?<nxtPid>[^/]+?)\.json(?:/)?$`,
    destination: '/written/[id]?nxtPid=$nxtPid',
  },
];
/** The one of `/about` in an application with `i18n`, whose routes each match behind a locale. */
const LOCALIZED_ROUTES: Route[] = [
  {
    source: '/about',
    sourceRegex: String.raw`^/_next/data/build[/]?(?<nextLocale>[^/]{1,})/about\.json(?:/)?$`,
    destination: '/$nextLocale/about',
  },
];
const COMPANY: Route = {
  source: '/company',
  sourceRegex: String.raw`^\/company(?:\/)?$`,
  destination: '/about',
};
const LOCALIZED_COMPANY: Route = {
  source: '/:nextInternalLocale(en|ja)/company',
  sourceRegex: String.raw`^(?:\/(en|ja))\/company(?:\/)?$`,
  destination: '/$1/about',
};

interface Application {
  readonly basePath?: string;
  readonly config?: Readonly<Record<string, unknown>>;
  readonly localized?: boolean;
  readonly hasMiddleware?: boolean;
  readonly rewrites?: readonly Route[];
}

/** An application with two pages written out at build, and one of each other kind that has no props. */
function deployment(application: Application): Store {
  const { basePath = '', config, hasMiddleware = true, localized = false, rewrites } = application;
  const under = (name: string): string => (name === '/' ? basePath || '/' : `${basePath}${name}`);
  const everyLocale = (name: string): string[] =>
    localized ? LOCALES.map((locale) => `/${locale}${name === '/' ? '' : name}`) : [name];
  const pages = ['/', '/about', '/written/[id]', '/404', '/500'].flatMap((name) =>
    everyLocale(name),
  );
  const kinds: (readonly [string, EntrypointKind])[] = [
    ...['/initial', '/initial/[id]', '/_error']
      .flatMap((name) => everyLocale(name))
      .map((name) => [name, 'pages'] as const),
    ['/app-page', 'app-page'],
    ['/api/hello', 'pages-api'],
  ];
  const files = [
    ...pages.map((name) => [name, HTML] as const),
    ['/hello.txt', 'text/plain'] as const,
  ].map(([name, contentType]) => {
    const blob = { sha256: 'a'.repeat(64), byteLength: 1, contentType };
    return { pathname: under(name), blob };
  });
  const manifest = {
    buildId: BUILD,
    config: {
      basePath,
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
      ...(localized && { i18n: I18N }),
      ...config,
    },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: hasMiddleware ? [{ sourceRegex: '^/.*$' }] : [],
      beforeFiles: [],
      afterFiles: rewrites ?? [],
      dynamicRoutes: localized
        ? LOCALIZED_ROUTES
        : [...(hasMiddleware ? PROPS_ROUTES : []), ...PAGE_ROUTES],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: hasMiddleware,
    },
    entrypoints: kinds.map(([name, kind]) => ({ id: under(name), kind, pathname: under(name) })),
    prerenders: [],
    staticFiles: files,
  };
  return {
    manifest,
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest),
    staticFiles: new Map(files.map((file) => [file.pathname, file])),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    renderedPages: new Set(),
    readBlob: () => new TextEncoder().encode('<!DOCTYPE html>'),
    tryReadBlob: () => new TextEncoder().encode('<!DOCTYPE html>'),
  } as unknown as Store;
}

interface Asking extends Application {
  /** Where the middleware rewrites the request to; let on as it came without one. */
  readonly to?: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** What a client is answered that asks for the props of `page`. */
async function asked(page: string, { headers = {}, method = 'GET', to, ...built }: Asking = {}) {
  vi.mocked(getStore).mockReturnValue(deployment(built));
  const middleware: WebHandler = ({ url }) => {
    const answer: HeadersInit =
      to === undefined
        ? { 'x-middleware-next': '1' }
        : { 'x-middleware-rewrite': new URL(to, url).href, 'x-nextjs-rewrite': to };
    return Promise.resolve(new Response(null, { headers: answer }));
  };
  const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } };
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${HOST}${pagesDataPathnameUnder(BUILD, built.basePath ?? '', page)}`, {
      method,
      headers: { ...headers },
    }),
    waitUntil: () => {
      // Nothing here schedules background work.
    },
  });
  return {
    status: response.status,
    body: await response.text(),
    matched: response.headers.get('x-nextjs-matched-path'),
    skipped: response.headers.has('x-middleware-skip'),
  };
}

const TOLD = { status: 200, body: '{}', skipped: false };

describe('a request for the props of a page that has none', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    ['/about', {}, '/about'],
    ['/', {}, '/'],
    // One with `getInitialProps`, which runs in the browser, and one of the App Router.
    ['/initial', {}, '/initial'],
    ['/app-page', {}, '/app-page'],
    ['/about', { config: { trailingSlash: true } }, '/about'],
    ['/docs/about', { basePath: '/docs' }, '/about'],
    ['/docs', { basePath: '/docs' }, '/'],
    ['/ja/about', { localized: true }, '/ja/about'],
    ['/about', { localized: true }, '/en/about'],
    ['/ja', { localized: true }, '/ja'],
    // Named by its pattern, whose parameters the client reads off the path.
    ['/written/1', {}, '/written/[id]'],
    ['/initial/1', {}, '/initial/[id]'],
  ])('is told that it is the one: %s of %o', async (page, application, matched) => {
    await expect(asked(page, application)).resolves.toStrictEqual({ ...TOLD, matched });
  });

  it.each([
    ['/open', { to: '/about' }, '/about'],
    ['/open', { to: '/about/', config: { trailingSlash: true } }, '/about'],
    ['/ja/open', { to: '/ja/about', localized: true }, '/ja/about'],
    ['/company', { rewrites: [COMPANY] }, '/about'],
    ['/company', { rewrites: [LOCALIZED_COMPANY], localized: true }, '/en/about'],
    ['/ja/company', { rewrites: [LOCALIZED_COMPANY], localized: true }, '/ja/about'],
  ])('is told the one it is rewritten to: %s by %o', async (page, application, matched) => {
    await expect(asked(page, application)).resolves.toStrictEqual({ ...TOLD, matched });
  });

  /** Next.js marks a prefetch it sent no props for, which the navigation that follows asks again. */
  it('is marked where it is a prefetch', async () => {
    const headers = { 'x-middleware-prefetch': '1' };

    await expect(asked('/about', { headers })).resolves.toStrictEqual({
      ...TOLD,
      matched: '/about',
      skipped: true,
    });
  });

  it.each([
    ['/missing', {}],
    ['/404', {}],
    ['/500', {}],
    ['/_error', {}],
    ['/ja/404', { localized: true }],
    ['/hello.txt', {}],
    ['/api/hello', {}],
    ['/open', { to: '/missing' }],
    ['/about', { method: 'POST' }],
    // Its client asks for the props of no such page, and Next.js's router finds none under the name.
    ['/about', { hasMiddleware: false }],
  ])('is not found of what is no such page: %s of %o', async (page, application) => {
    const answer = await asked(page, application);

    expect(answer).toStrictEqual({
      status: 404,
      body: '{"notFound":true}',
      matched: null,
      skipped: false,
    });
  });
});
