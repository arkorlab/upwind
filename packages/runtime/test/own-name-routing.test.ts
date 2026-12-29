import type { EntrypointKind } from '@stayingupwind/core/bundle';
import { describe, expect, it, vi } from 'vitest';

import { routingOf, untraced } from '../src/resolve-request.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * A dynamic route is asked for by the paths its pattern takes, and never by its own name. The router
 * is handed the name of each template for a pattern to land on, and looks a path up among those names
 * as well: the page of `/closed/[slug]` was rendered for a request that spells just that, with the
 * value `[slug]`, though the application builds no such page and closed the route to any other
 * (`dynamicParams = false`, `fallback: false`).
 */

// Nothing is rendered: only where the router sends each request is asked.
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const BYPASS = 'draft-token';

interface Page {
  readonly pathname: string;
  readonly kind?: EntrypointKind;
  /** Whether the route takes a value the build did not name. */
  readonly closed?: boolean;
}

interface Prerendered {
  readonly pathname: string;
  readonly route: string;
  readonly parentFallbackMode?: false;
}

interface Application {
  readonly pages: readonly Page[];
  readonly prerenders?: readonly Prerendered[];
  readonly locales?: readonly string[];
  /** A path rewritten to another (`afterFiles`). */
  readonly rewrite?: readonly [from: string, to: string];
}

/** The pattern `next build` writes of a route, its parameters named as it names them. */
function patternOf(route: string): string {
  return route
    .replaceAll('(.)', String.raw`\(\.\)`)
    .replaceAll(/\[(\w+)\]/gu, (_, name: string) => `(?<nxtP${name}>[^/]+?)`);
}

function parametersOf(route: string): string {
  const names = [...route.matchAll(/\[(\w+)\]/gu)].map(([, name = '']) => name);
  return names.map((name) => `nxtP${name}=$nxtP${name}`).join('&');
}

/** The routes `next build` writes of a page: of its document and its payload, and of its props. */
function routesOf({ pathname, kind, closed = false }: Page, localized: boolean) {
  const query = parametersOf(pathname);
  const isPages = kind === 'pages';
  // A closed route's holds for a draft alone, so that nothing else reaches the route.
  const conditions = closed
    ? { has: [{ type: 'cookie' as const, key: '__prerender_bypass', value: BYPASS }] }
    : {};
  const locale = localized ? '[/]?(?<nextLocale>[^/]{1,})' : '';
  const inLocale = localized ? '/$nextLocale' : '';
  const props = {
    source: `/_next/data/b${pathname}.json`,
    sourceRegex: String.raw`^/_next/data/b${localized ? '/(?<nextLocale>[^/]{1,})' : ''}${patternOf(pathname)}\.json$`,
    destination: `/_next/data/b${inLocale}${pathname}.json?${query}`,
    ...conditions,
  };
  const document = {
    source: pathname,
    sourceRegex: String.raw`^${locale}${patternOf(pathname)}(?<rscSuffix>\.rsc|)(?:/)?$`,
    destination: `${inLocale}${pathname}$rscSuffix?${query}`,
    ...conditions,
  };
  return isPages ? [props, document] : [document];
}

function deployed(application: Application): Store {
  const { pages, prerenders = [], locales, rewrite } = application;
  const dynamic = pages.filter(({ pathname }) => pathname.includes('/['));
  const manifest = {
    buildId: 'b',
    nextVersion: '16.5.3',
    config: {
      basePath: '',
      trailingSlash: false,
      i18n: locales === undefined ? null : { locales, defaultLocale: locales[0] },
    },
    routing: {
      beforeMiddleware: [
        { source: '/:path*', sourceRegex: '^/.*$', headers: { 'x-rule': 'of the configuration' } },
      ],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles:
        rewrite === undefined
          ? []
          : [{ source: rewrite[0], sourceRegex: `^${rewrite[0]}$`, destination: rewrite[1] }],
      dynamicRoutes: dynamic.flatMap((page) => routesOf(page, locales !== undefined)),
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: pages.flatMap(({ pathname, kind = 'app-page' }) => {
      const names =
        kind === 'pages' && locales !== undefined
          ? [pathname, ...locales.map((locale) => `/${locale}${pathname}`)]
          : [pathname];
      return names.map((name) => ({ id: name, kind, pathname: name }));
    }),
    prerenders: prerenders.map((prerender) => {
      return {
        ...prerender,
        id: prerender.pathname,
        parentOutputId: prerender.route,
        groupId: 1,
      };
    }),
    staticFiles: [],
  };
  return {
    manifest,
    prerendersByPathname: new Map(manifest.prerenders.map((one) => [one.pathname, one])),
    shellsByRoute: new Map(),
    staticFiles: new Map(),
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest),
    renderedPages: new Set(),
  } as unknown as Store;
}

/** The route a request for `path` is sent to, by its name; `undefined` where it is sent to none. */
async function routed(
  store: Store,
  path: string,
  init: RequestInit = {},
): Promise<string | undefined> {
  const request = new Request(new URL(path, 'https://app.test'), init);
  const { resolvedHeaders, resolvedPathname, invocationTarget } = await routingOf(
    { request } as never,
    store,
    {
      url: new URL(request.url),
      headers: new Headers(request.headers),
      body: undefined,
      skipMiddleware: true,
      skipHeaderRules: false,
      trace: untraced(),
    },
  );

  // What the rules of the configuration say of the path is said of it either way.
  expect(resolvedHeaders?.get('x-rule')).toBe('of the configuration');
  expect(invocationTarget === undefined).toBe(resolvedPathname === undefined);

  return resolvedPathname;
}

const OPEN = '/blog/[slug]';
const CLOSED = '/closed/[slug]';
const MEMBER = { pathname: '/closed/one', route: CLOSED, parentFallbackMode: false } as const;
const APP: Application = {
  pages: [{ pathname: CLOSED, closed: true }],
  prerenders: [
    MEMBER,
    { ...MEMBER, pathname: '/closed/one.rsc' },
    // The route's own, which carry nothing: that a value is not among those built.
    { pathname: CLOSED, route: CLOSED },
    { pathname: `${CLOSED}.rsc`, route: CLOSED },
  ],
};
const PAGES: Application = {
  pages: [{ pathname: CLOSED, kind: 'pages', closed: true }],
  prerenders: [
    MEMBER,
    { pathname: '/_next/data/b/closed/one.json', route: CLOSED },
    { pathname: `/_next/data/b${CLOSED}.json`, route: CLOSED },
  ],
};

describe('a path that spells the name of a dynamic route', () => {
  it.each(['/closed/[slug]', '/closed/%5Bslug%5D', '/closed/%5bslug%5d', '/closed/[slug].rsc'])(
    'finds nothing at %s of a closed route of the App Router',
    async (path) => {
      const store = deployed(APP);

      await expect(routed(store, path)).resolves.toBeUndefined();
      await expect(routed(store, '/closed/one')).resolves.toBe('/closed/one');
      await expect(routed(store, '/closed/one.rsc')).resolves.toBe('/closed/one.rsc');
      await expect(routed(store, '/closed/other')).resolves.toBeUndefined();
    },
  );

  it.each(['/closed/[slug]', '/closed/%5Bslug%5D', '/_next/data/b/closed/[slug].json'])(
    'finds nothing at %s of a closed route of the Pages Router',
    async (path) => {
      const store = deployed(PAGES);
      const props = '/_next/data/b/closed/one.json';

      await expect(routed(store, path)).resolves.toBeUndefined();
      await expect(routed(store, '/closed/one')).resolves.toBe('/closed/one');
      await expect(routed(store, props)).resolves.toBe(props);
    },
  );

  it('sends a draft of any page of a closed route to the route, by its pattern', async () => {
    const store = deployed(APP);
    const draft = { headers: { cookie: `__prerender_bypass=${BYPASS}` } };

    await expect(routed(store, '/closed/other', draft)).resolves.toBe(CLOSED);
    await expect(routed(store, '/closed/[slug]', draft)).resolves.toBe(CLOSED);
  });

  /**
   * Next.js sends a Server Action whose page the client has left to that page, by the name of its
   * route (`createForwardedActionResponse`), and the page runs one whatever values the route is closed
   * to. Answered 404 here, the action never ran, and the client was told nothing of it.
   */
  describe('sent a Server Action', () => {
    const ACTION = { method: 'POST', headers: { 'next-action': 'id' } };
    const LOCALES = ['en', 'fr'];

    it.each<readonly [string, Record<string, string>]>([
      ['a client', ACTION.headers],
      ['a form', { 'content-type': 'multipart/form-data; boundary=b' }],
      ['a form that encodes it as a URL', { 'content-type': 'application/x-www-form-urlencoded' }],
    ])('is the closed page of the App Router that holds it, sent by %s', async (_, headers) => {
      const action = { method: 'POST', headers };

      await expect(routed(deployed(APP), CLOSED, action)).resolves.toBe(CLOSED);
      await expect(routed(deployed({ ...APP, locales: LOCALES }), CLOSED, action)).resolves.toBe(
        CLOSED,
      );
    });

    it('is no page for a request that can be none', async () => {
      const { headers } = ACTION;

      await expect(routed(deployed(APP), CLOSED, { headers })).resolves.toBeUndefined();
      await expect(routed(deployed(APP), CLOSED, { method: 'POST' })).resolves.toBeUndefined();
    });

    it('is no page where the route can hold none', async () => {
      const handler = { ...APP, pages: [{ pathname: CLOSED, kind: 'app-route', closed: true }] };

      await expect(
        routed(deployed(handler as Application), CLOSED, ACTION),
      ).resolves.toBeUndefined();
      await expect(routed(deployed(PAGES), CLOSED, ACTION)).resolves.toBeUndefined();
    });
  });

  it('finds the page of an open route whose value is spelled so', async () => {
    const store = deployed({ pages: [{ pathname: '/blog/[slug]' }] });

    await expect(routed(store, '/blog/[slug]')).resolves.toBe('/blog/[slug]');
    await expect(routed(store, '/blog/%5Bslug%5D')).resolves.toBe('/blog/[slug]');
  });

  // The router finds a path by name first, and takes no value off a path it finds so: offered the
  // class's name for the spelling, it named no page, and the page was answered 404.
  it.each([
    ['/blog/%5Bslug%5D', 'app-page', OPEN],
    ['/blog/%5bslug%5d', 'app-page', OPEN],
    ['/blog/%5Bslug%5D', 'pages', OPEN],
    ['/_next/data/b/blog/%5Bslug%5D.json', 'pages', `/_next/data/b${OPEN}.json`],
  ] as const)(
    'finds %s by its pattern where the build has the class of it, of kind %s',
    async (path, kind, name) => {
      const names = [OPEN, `${OPEN}.rsc`, `/_next/data/b${OPEN}.json`];
      const store = deployed({
        pages: [{ pathname: OPEN, kind }],
        prerenders: names.map((pathname) => ({ pathname, route: OPEN })),
      });

      await expect(routed(store, path)).resolves.toBe(name);
    },
  );

  it('finds a page the build made whose value is spelled so', async () => {
    const pages = [{ pathname: CLOSED, closed: true }];
    const named = { ...MEMBER, pathname: CLOSED };

    await expect(routed(deployed({ pages, prerenders: [named] }), CLOSED)).resolves.toBe(CLOSED);
    await expect(
      routed(deployed({ pages, prerenders: [named], locales: ['en', 'fr'] }), CLOSED),
    ).resolves.toBe(CLOSED);
  });

  it('finds a page of a folder whose name only holds a bracket', async () => {
    const store = deployed({ pages: [{ pathname: '/list[a]' }, { pathname: '/[b]list' }] });

    await expect(routed(store, '/list[a]')).resolves.toBe('/list[a]');
    await expect(routed(store, '/[b]list')).resolves.toBe('/[b]list');
  });

  it('finds nothing at the name of a closed route that intercepts another', async () => {
    const pathname = '/feed/(.)[id]';
    const store = deployed({
      pages: [{ pathname, closed: true }],
      prerenders: [
        { pathname, route: pathname },
        { pathname: '/feed/(.)1', route: pathname, parentFallbackMode: false },
      ],
    });

    await expect(routed(store, pathname)).resolves.toBeUndefined();
    await expect(routed(store, '/feed/(.)1')).resolves.toBe('/feed/(.)1');
  });

  it('finds nothing by a rewrite to the name of a closed route', async () => {
    const store = deployed({ ...APP, rewrite: ['/alias', CLOSED] });

    await expect(routed(store, '/alias')).resolves.toBeUndefined();
  });

  it.each([
    ['the App Router', APP, '/closed/one'],
    [
      'the Pages Router',
      {
        ...PAGES,
        prerenders: ['/en/closed/one', '/fr/closed/one'].map((pathname) => {
          return {
            ...MEMBER,
            pathname,
          };
        }),
      },
      '/en/closed/one',
    ],
  ])('finds nothing so in an application with i18n, of %s', async (_, application, member) => {
    const store = deployed({ ...application, locales: ['en', 'fr'] });

    await expect(routed(store, '/closed/one')).resolves.toBe(member);

    for (const path of ['/closed/[slug]', '/en/closed/[slug]', '/fr/closed/[slug]']) {
      await expect(routed(store, path)).resolves.toBeUndefined();
    }
  });
});
