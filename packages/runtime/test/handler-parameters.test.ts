import { IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';

import type { Entrypoint, Prerender, Route } from '@stayingupwind/core/bundle';
import { modifyRouteRegex } from 'next/dist/lib/redirect-status.js';
import { defaultConfig } from 'next/dist/server/config-shared.js';
import { stripInternalQueries } from 'next/dist/server/internal-utils.js';
import { setRequestMeta } from 'next/dist/server/request-meta.js';
import type { RouteKind } from 'next/dist/server/route-kind.js';
import { RouteModule } from 'next/dist/server/route-modules/route-module.js';
import { getNamedRouteRegex } from 'next/dist/shared/lib/router/utils/route-regex.js';
import { describe, expect, it, vi } from 'vitest';

import { dropRouteParameterKeys } from '../src/incoming.ts';
import { hasParameterCollision } from '../src/render-query.ts';
import { routingOf, untraced } from '../src/resolve-request.ts';
import { resolvedOf } from '../src/routing.ts';
import { baseRequestMeta, type RoutedInput } from '../src/serve.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * The parameters and the query a route's handler reads, for a request as it is spelled on the wire:
 * routed as the Function routes it, handed over as the Function does, and read by the preparation of
 * Next.js's own that the handler runs (`RouteModule.prepare`).
 */

// The bridge is Cloudflare's alone, and nothing here renders through it.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const ORIGIN = 'https://app.test';
const BUILD_ID = 'build';

interface Rewrite {
  readonly source: string;
  readonly destination: string;
}

interface Built {
  readonly route: string;
  readonly kind: Entrypoint['kind'];
  readonly runtime?: Entrypoint['runtime'];
  readonly rewrites?: readonly Rewrite[];
}

// It comes with no declarations of its own.
const { convertRewrites } = createRequire(import.meta.url)(
  'next/dist/compiled/@vercel/routing-utils',
) as {
  convertRewrites: (
    rules: readonly Rewrite[],
    internal: readonly string[],
  ) => { readonly src: string; readonly dest: string }[];
};

/** A rewrite as the build's adapter hands it on (`buildRewriteItem`, in `build-complete.ts`). */
function builtRewrite(rule: Rewrite): Route {
  const [converted] = convertRewrites([rule], ['nextInternalLocale']);
  return {
    source: rule.source,
    sourceRegex: modifyRouteRegex(converted?.src ?? ''),
    destination: converted?.dest,
  };
}

/** A dynamic route the same way. */
function builtRoute(route: string): Route {
  const { namedRegex, routeKeys } = getNamedRouteRegex(route, { prefixRouteKeys: true });
  const query = Object.keys(routeKeys).map((key) => `${key}=$${key}`);
  return { source: route, sourceRegex: namedRegex, destination: `${route}?${query.join('&')}` };
}

function deployment({ route, kind, runtime, rewrites = [] }: Built): Store {
  const manifest = {
    buildId: BUILD_ID,
    config: { basePath: '', trailingSlash: false, skipTrailingSlashRedirect: false, i18n: null },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: rewrites.map((rule) => builtRewrite(rule)),
      dynamicRoutes: [builtRoute(route)],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: [{ id: route, kind, pathname: route, ...(runtime !== undefined && { runtime }) }],
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    prerendersByPathname: new Map(),
    shellsByRoute: new Map(),
    staticFiles: new Map(),
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest),
  } as unknown as Store;
}

/** What the Function hands the handler of the route a request for `path` lands on. */
async function handedOver(built: Built, path: string) {
  const store = deployment(built);
  const url = new URL(path, ORIGIN);
  // As the Function takes a request: a client's own `nxtP…` is not among what it asks.
  dropRouteParameterKeys(url);
  const request = new Request(url);
  const base = {
    app: { entries: {} },
    edge: { entries: {} },
    request,
    initURL: url.href,
    run: (work: () => unknown) => work(),
    waitUntil: () => {
      // No work is scheduled.
    },
  } as unknown as RoutedInput;
  const routed = await routingOf(base, store, {
    url,
    headers: new Headers(request.headers),
    body: undefined,
    skipMiddleware: true,
    skipHeaderRules: false,
    trace: untraced(),
  });
  if (routed.resolvedPathname === undefined || routed.invocationTarget === undefined) {
    throw new Error('the request did not resolve');
  }
  const resolved = resolvedOf(store, routed.resolvedPathname, routed.invocationTarget, {
    url,
    rewrite: undefined,
  });
  return { input: { ...base, parameters: resolved.parameters }, resolved };
}

const KINDS = {
  'app-page': 'APP_PAGE',
  'app-route': 'APP_ROUTE',
  pages: 'PAGES',
  'pages-api': 'PAGES_API',
} as const;

/** Next.js's own preparation of a route on the Node.js runtime, given what a build writes of it. */
class PreparedRoute extends RouteModule {
  constructor({ route, kind, rewrites = [] }: Built) {
    const page = kind === 'app-page' ? `${route}/page` : route;
    super({
      definition: {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- Next.js exposes this runtime value as an ambient const enum, unavailable under verbatimModuleSyntax.
        kind: KINDS[kind] as RouteKind,
        pathname: route,
        page,
        bundlePath: `app${page}`,
        filename: 'page.js',
      },
      userland: {},
      distDir: '.next',
      relativeProjectDir: '.',
    });
    Object.defineProperties(this, {
      ensureInstrumentation: {
        value: () => Promise.resolve({ absoluteProjectDir: undefined, instrumentation: undefined }),
      },
      loadManifests: {
        value: () => {
          return {
            routesManifest: {
              basePath: '',
              rewrites: { beforeFiles: [], afterFiles: rewrites, fallback: [] },
            },
            previewProps: {
              previewModeId: 'probe',
              previewModeSigningKey: 'probe',
              previewModeEncryptionKey: 'probe',
            },
            serverFilesManifest: { config: defaultConfig },
            prerenderManifest: { routes: {}, dynamicRoutes: {}, notFoundRoutes: [] },
            buildId: BUILD_ID,
          };
        },
      },
    });
  }
}

/** The URL and original query Next.js uses for asPath and resolvedUrl, beside the handler inputs. */
async function preparedFor(built: Built, path: string) {
  const { input, resolved } = await handedOver(built, path);
  const request = new IncomingMessage(new Socket());
  request.url = resolved.url;
  request.headers = { host: 'app.test' };
  // Parameters a resume alone takes are not in what any other render is handed (`baseRequestMeta`).
  setRequestMeta(request, baseRequestMeta(input));
  const srcPage = built.kind === 'app-page' ? `${built.route}/page` : built.route;
  const prepared = await new PreparedRoute(built).prepare(request, null, { srcPage });
  request.destroy();
  if (prepared === undefined) {
    throw new Error('Next.js did not prepare the route');
  }
  const query = { ...prepared.query };
  stripInternalQueries(query);
  return {
    params: prepared.params,
    query,
    originalQuery: prepared.originalQuery,
    url: request.url,
  };
}

async function readBy(built: Built, path: string) {
  const { params, query } = await preparedFor(built, path);
  return { params, query };
}

describe('search keys that also name dynamic segments', () => {
  it('considers only the keys of the query itself', () => {
    const query = Object.create({ nxtPid: 'sale' }) as Record<string, string>;
    query['id'] = '';
    expect(hasParameterCollision(query)).toBe(false);
    query['nxtPid'] = 'sale';
    expect(hasParameterCollision(query)).toBe(true);
  });

  it('recovers the template of a prerendered member before checking for a collision', () => {
    const route = '/shop/[category]';
    const pathname = '/shop/sale';
    const member: Prerender = { route, pathname, id: pathname, parentOutputId: route, groupId: 1 };
    const store = {
      ...deployment({ route, kind: 'app-page' }),
      prerendersByPathname: new Map([[pathname, member]]),
    };
    const target = { pathname, query: { category: '', nxtPcategory: 'sale' } };
    const asked = { url: new URL('/shop/sale?category=', ORIGIN), rewrite: undefined };
    expect(resolvedOf(store, pathname, target, asked).parameters).toStrictEqual({
      params: { category: 'sale' },
      query: { category: '' },
    });
  });

  it('uses the page parameters for a Pages data request', () => {
    const route = '/report/[category]';
    const store = deployment({ route, kind: 'pages' });
    const pathname = `/_next/data/${BUILD_ID}/report/sale.json`;
    const query = { category: 'books', nxtPcategory: 'sale', sort: 'new' };
    const asked = { url: new URL(pathname, ORIGIN), rewrite: undefined };
    expect(resolvedOf(store, route, { pathname, query }, asked).parameters).toStrictEqual({
      params: { category: 'sale' },
      query: { category: 'sale', sort: 'new' },
    });
  });

  it.each([
    {
      path: '/search?category=books&sort=new',
      params: {},
      query: { category: 'books', sort: 'new' },
    },
    {
      path: '/search?category=books&category=music',
      params: {},
      query: { category: ['books', 'music'] },
    },
    {
      path: '/search/sale?category=books',
      params: { category: ['sale'] },
      query: { category: 'books' },
    },
    { path: '/search/sale?category=index', params: { category: ['sale'] }, query: {} },
  ])(
    'prepares optional catch-all $path independently of its query',
    async ({ path, params, query }) => {
      const route = '/search/[[...category]]';
      await expect(readBy({ route, kind: 'app-page' }, path)).resolves.toStrictEqual({
        params,
        query,
      });
    },
  );

  it('keeps an empty search value beside a required segment', async () => {
    const built: Built = { route: '/shop/[category]', kind: 'app-page' };
    await expect(readBy(built, '/shop/sale?category=&sort=new')).resolves.toStrictEqual({
      params: { category: 'sale' },
      query: { category: '', sort: 'new' },
    });
  });

  it.each([
    { path: '/search?category=books', categories: ['books'], params: {} },
    {
      path: '/discover?category=books&category=music',
      categories: ['books', 'music'],
      params: {},
      feature: 'test',
    },
    {
      path: '/search/paper?category=books',
      categories: ['paper'],
      params: { category: ['paper'] },
    },
    {
      path: '/search/paper/pen',
      categories: ['paper', 'pen'],
      params: { category: ['paper', 'pen'] },
    },
    {
      path: '/search/a%2Fb/pen?category=books',
      categories: ['a/b', 'pen'],
      params: { category: ['a/b', 'pen'] },
    },
  ])(
    'hands the edge App Router the query of runEdgeFunction for $path',
    async ({ path, categories, feature, params }) => {
      const built: Built = {
        route: '/search/[[...category]]',
        kind: 'app-page',
        runtime: 'edge',
        rewrites: [{ source: '/discover', destination: '/search?feature=test' }],
      };
      const { input, resolved } = await handedOver(built, path);
      expect(baseRequestMeta(input)['params']).toStrictEqual(params);
      const url = new URL(resolved.url, ORIGIN);
      expect(url.pathname).toBe(new URL(path, ORIGIN).pathname);
      expect(url.searchParams.has('nxtPcategory')).toBe(false);
      expect(url.searchParams.getAll('category')).toStrictEqual(categories);
      expect(url.searchParams.get('feature')).toBe(feature ?? null);
    },
  );

  it('leaves the Pages API URL normalization to its own handler', async () => {
    const built: Built = { route: '/api/report/[category]', kind: 'pages-api' };
    const result = await preparedFor(built, '/api/report/sale?category=books&sort=new');
    expect(result.params).toStrictEqual({ category: 'sale' });
    expect(result.url).toBe('/api/report/sale?sort=new');
  });

  it('preserves an empty search key and the query supplied by a configured rewrite', async () => {
    const built: Built = {
      route: '/shop/[category]',
      kind: 'app-page',
      rewrites: [{ source: '/visit/:category', destination: '/shop/:category?feature=test' }],
    };
    await expect(readBy(built, '/visit/sale?category=&sort=new')).resolves.toStrictEqual({
      params: { category: 'sale' },
      query: { category: '', sort: 'new', feature: 'test' },
    });
  });

  it.each([
    { search: '?category=books&sort=new', category: 'books' },
    { search: '?category=&sort=new', category: '' },
    { search: '?category=books&category=music', category: ['books', 'music'] },
    { search: '?category=sale', category: undefined },
  ])(
    'keeps only distinct client values in the Pages URL for $search',
    async ({ search, category }) => {
      const path = '/report/sale';
      const built: Built = { route: '/report/[category]', kind: 'pages' };
      const result = await preparedFor(built, path + search);

      expect(result.params).toStrictEqual({ category: 'sale' });
      expect(result.originalQuery['category']).toStrictEqual(category);
      expect(result.url).toBe(category === undefined ? path : path + search);
    },
  );
});

/** One segment of a path on the wire, and what it holds: itself, decoded once. */
const SEGMENTS: readonly (readonly [spelled: string, value: string])[] = [
  ['acme', 'acme'],
  ['a%20b', 'a b'],
  ['a+b', 'a+b'],
  ['a%2Bb', 'a+b'],
  ['a%2Fb', 'a/b'],
  ['a%26b', 'a&b'],
  ['a&b=c', 'a&b=c'],
  ['100%25', '100%'],
  ['100%2525', '100%25'],
  ['%2541', '%41'],
  ['%252541', '%2541'],
  ['%252F', '%2F'],
  ['%25252F', '%252F'],
  ['%C3%A9', 'é'],
  ['a%3Fb%23c', 'a?b#c'],
  ['$1', '$1'],
  ['[id]', '[id]'],
  ['%5Bid%5D', '[id]'],
  ['[[...id]]', '[[...id]]'],
];

const NODE_KINDS = ['app-page', 'app-route', 'pages', 'pages-api'] as const;

describe.each(NODE_KINDS)('the parameters a handler on the Node.js runtime reads: %s', (kind) => {
  const built: Built = {
    route: '/users/[id]',
    kind,
    rewrites: [
      { source: '/profile/:who', destination: '/users/:who?role=viewer' },
      { source: '/team/:team/:who', destination: '/users/:who?team=:team' },
    ],
  };

  it.each(SEGMENTS)('are decoded once: %s', async (spelled, value) => {
    await expect(readBy(built, `/users/${spelled}`)).resolves.toHaveProperty('params', {
      id: value,
    });
  });

  it.each(SEGMENTS)('are decoded once behind a rewrite: %s', async (spelled, value) => {
    await expect(readBy(built, `/profile/${spelled}`)).resolves.toHaveProperty('params', {
      id: value,
    });
  });

  it.each(['C++', 'C%2B%2B'])(
    'keeps the pluses in %s while decoding the search as a query',
    async (slug) => {
      const { params, query } = await readBy(built, `/users/${slug}?term=C++&language=C%2B%2B`);

      expect(params).toStrictEqual({ id: 'C++' });
      expect(query).toMatchObject({ term: 'C  ', language: 'C++' });
    },
  );

  /** Each is a name Next.js hands a route's parameters over by. */
  it.each([
    '/users/visitor&nxtPid=admin',
    '/users/visitor&nxtPid=admin?nxtPid=admin',
    '/users/visitor&nxtPid=admin?nxtPid=admin&nxtIid=admin',
    '/profile/visitor&nxtPid=admin',
    '/profile/visitor&nxtPid=admin?nxtPid=admin',
    '/team/x&nxtPid=admin/visitor&nxtPid=admin',
  ])('are the ones of the path, whatever is written in it: %s', async (path) => {
    await expect(readBy(built, path)).resolves.toHaveProperty('params', {
      id: 'visitor&nxtPid=admin',
    });
  });

  it('leave what a rewrite asks for as the rewrite says', async () => {
    await expect(readBy(built, '/profile/visitor&role=admin')).resolves.toStrictEqual({
      params: { id: 'visitor&role=admin' },
      query: expect.objectContaining({ role: 'viewer' }) as unknown,
    });
    await expect(
      readBy(built, '/profile/visitor&role=admin?role=admin&page=2'),
    ).resolves.toStrictEqual({
      params: { id: 'visitor&role=admin' },
      query: expect.objectContaining({ role: 'viewer', page: '2' }) as unknown,
    });
  });
});

describe('every parameter of a route', () => {
  it.each([
    ['/shop/[category]/[item]', '/shop/a%2Fb/c%2541', { category: 'a/b', item: 'c%41' }],
    ['/shop/[category]/[item]', '/shop/x&nxtPitem=y/z', { category: 'x&nxtPitem=y', item: 'z' }],
    ['/docs/[...slug]', '/docs/a&nxtPslug=x/b', { slug: ['a&nxtPslug=x', 'b'] }],
    ['/docs/[...slug]', '/docs/100%25/50%2525', { slug: ['100%', '50%25'] }],
    ['/docs/[[...slug]]', '/docs/a%2541', { slug: ['a%41'] }],
    ['/pages/[my-page]/[user.id]', '/pages/a&b/c%2541', { 'my-page': 'a&b', 'user.id': 'c%41' }],
  ])('is read whole: %s from %s', async (route, path, params) => {
    for (const kind of NODE_KINDS) {
      await expect(readBy({ route, kind }, path)).resolves.toHaveProperty('params', params);
    }
  });

  /** The query a handler takes them from splits a catch-all at every slash, one of a value's too. */
  it.each([
    ['app-page', ['a%41', 'b/c']],
    ['app-route', ['a%41', 'b/c']],
    ['pages', ['a%41', 'b', 'c']],
    ['pages-api', ['a%41', 'b', 'c']],
  ] as const)('is read with a slash in one of its segments: %s', async (kind, slug) => {
    await expect(
      readBy({ route: '/docs/[...slug]', kind }, '/docs/a%2541/b%2Fc'),
    ).resolves.toHaveProperty('params', { slug });
  });
});

/**
 * On the edge runtime Next.js takes a parameter as the query of the URL it is handed holds it
 * (`server/web/adapter.ts`), and applies no rewrite of its own.
 */
describe.each(['app-route', 'pages-api'] as const)(
  'what a handler on the edge runtime is asked: %s',
  (kind) => {
    const built: Built = {
      route: '/users/[id]',
      kind,
      runtime: 'edge',
      rewrites: [{ source: '/profile/:who', destination: '/users/:who?role=viewer' }],
    };

    async function asked(path: string) {
      const { resolved } = await handedOver(built, path);
      const { pathname, searchParams } = new URL(resolved.url, ORIGIN);
      return { pathname, query: [...searchParams].toSorted(([a], [b]) => (a < b ? -1 : 1)) };
    }

    it.each(SEGMENTS)('is its parameters, decoded once: %s', async (spelled, value) => {
      await expect(asked(`/profile/${spelled}`)).resolves.toHaveProperty('query', [
        ['nxtPid', value],
        ['role', 'viewer'],
      ]);
    });

    it('is the query a rewrite sets, over the one the client asked with', async () => {
      await expect(asked('/profile/acme?role=admin&page=2')).resolves.toStrictEqual({
        pathname: '/profile/acme',
        query: [
          ['nxtPid', 'acme'],
          ['page', '2'],
          ['role', 'viewer'],
        ],
      });
      await expect(asked('/profile/x&role=admin&nxtPid=y')).resolves.toHaveProperty('query', [
        ['nxtPid', 'x&role=admin&nxtPid=y'],
        ['role', 'viewer'],
      ]);
    });
  },
);
