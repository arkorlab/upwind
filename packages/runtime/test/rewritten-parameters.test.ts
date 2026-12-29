import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';

import { resolveRoutes } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { defaultConfig } from 'next/dist/server/config-shared.js';
import { stripInternalQueries } from 'next/dist/server/internal-utils.js';
import { setRequestMeta } from 'next/dist/server/request-meta.js';
import type { RouteKind } from 'next/dist/server/route-kind.js';
import { RouteModule } from 'next/dist/server/route-modules/route-module.js';
import { describe, expect, it, vi } from 'vitest';

import { routingI18n } from '../src/locale-paths.ts';
import { type Asked, resolvedOf } from '../src/resolved.ts';
import { withEveryValue } from '../src/rewritten-path.ts';
import { routingTables } from '../src/routing-tables.ts';
import { baseRequestMeta, entryRequestMeta, type RoutedInput } from '../src/serve.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * What a page a rewrite led to is handed of the request: the query the rewrite came to, and an App
 * Router page's parameters, beside the URL the client asked for.
 *
 * Next.js's handler finds the query a rule of `next.config` added by applying the rules again to the
 * URL it is handed (`handleRewrites`, in `RouteModule.prepare`), and does not find it under a
 * `basePath`, with a slash at the end, or for an App Router page of an application with `i18n`: the
 * page was rendered as though the rule had added nothing. The real preparation runs here, over what
 * the runtime hands it, so that a page is held to the same query in every application.
 */

vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const ORIGIN = 'https://app.test';
const I18N = { defaultLocale: 'en', locales: ['en', 'ja'] };

type Kind = 'app-page' | 'app-route' | 'pages' | 'pages-api';

interface App {
  readonly kind?: Kind;
  readonly basePath?: string;
  readonly trailingSlash?: boolean;
  readonly i18n?: typeof I18N;
  /** The rule's source and destination, as `next.config` spells them; none for an app without. */
  readonly rule?: { readonly source: string; readonly destination: string };
  /** The rule as the build compiles it for the router. */
  readonly compiled?: Pick<Route, 'added' | 'destination' | 'sourceRegex'>;
}

const NEXT_KINDS: Readonly<Record<Kind, string>> = {
  'app-page': 'APP_PAGE',
  'app-route': 'APP_ROUTE',
  pages: 'PAGES',
  'pages-api': 'PAGES_API',
};

/** Supply a build's manifests; Next.js's real prepare method handles params, rewrites and query. */
class PreparedRoute extends RouteModule {}

function routeModule(app: App, page: string): PreparedRoute {
  const route = new PreparedRoute({
    definition: {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- Next.js exposes this runtime value as an ambient const enum, unavailable under verbatimModuleSyntax.
      kind: NEXT_KINDS[app.kind ?? 'app-page'] as RouteKind,
      pathname: page,
      page,
      bundlePath: page,
      filename: 'page.js',
    },
    userland: {},
    distDir: '.next',
    relativeProjectDir: '.',
  });
  const basePath = app.basePath ?? '';
  const rule =
    app.rule === undefined
      ? []
      : [
          {
            source: `${basePath}${app.rule.source}`,
            destination: `${basePath}${app.rule.destination}`,
          },
        ];
  Object.defineProperties(route, {
    ensureInstrumentation: {
      value: () => Promise.resolve({ absoluteProjectDir: undefined, instrumentation: undefined }),
    },
    loadManifests: {
      value: () => {
        return {
          routesManifest: {
            basePath,
            ...(app.i18n !== undefined && { i18n: app.i18n }),
            rewrites: { beforeFiles: rule, afterFiles: [], fallback: [] },
          },
          previewProps: {
            previewModeId: 'probe',
            previewModeSigningKey: 'probe',
            previewModeEncryptionKey: 'probe',
          },
          serverFilesManifest: {
            config: {
              ...defaultConfig,
              basePath,
              trailingSlash: app.trailingSlash === true,
              ...(app.i18n !== undefined && { i18n: app.i18n }),
            },
          },
          prerenderManifest: { routes: {}, dynamicRoutes: {}, notFoundRoutes: [] },
          buildId: 'probe',
        };
      },
    },
  });
  return route;
}

/** An application of two pages of one kind, `/page` and `/dyn/[id]`, as the router reads it. */
function storeOf(app: App): Store {
  const { kind = 'app-page', basePath = '', i18n } = app;
  const localized = i18n !== undefined;
  const locale = localized ? '/(?<nextLocale>[^/]{1,})' : '';
  const prefix = localized ? '/$nextLocale' : '';
  const localeNames = localized && kind === 'pages' ? ['', '/en', '/ja'] : [''];
  const manifest = {
    buildId: 'probe',
    config: {
      basePath,
      trailingSlash: app.trailingSlash === true,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
      i18n: i18n ?? null,
    },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: app.compiled === undefined ? [] : [app.compiled],
      afterFiles: [],
      dynamicRoutes: [
        {
          source: '/dyn/[id]',
          sourceRegex: `^${basePath}${locale}/dyn/(?<nxtPid>[^/]+?)(?:/)?$`,
          destination: `${basePath}${prefix}/dyn/[id]?nxtPid=$nxtPid`,
        },
      ],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: ['/page', '/dyn/[id]'].flatMap((page) => {
      return localeNames.map((name) => {
        const pathname = `${basePath}${name}${page}`;
        return { id: pathname, kind, pathname };
      });
    }),
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    prerendersByPathname: new Map(),
    staticFiles: new Map(),
    ...routerPathnames(manifest),
    dynamicRoutes: routerDynamicRoutes(manifest),
  } as unknown as Store;
}

/** The request as a page's render is given it: routed, then prepared by Next.js. */
async function rendered(app: App, path: string, middlewareRewrite?: string) {
  const store = storeOf(app);
  const { config } = store.manifest;
  const url = new URL(path, ORIGIN);
  const rewrite = middlewareRewrite === undefined ? undefined : new URL(middlewareRewrite, ORIGIN);
  const answer = await resolveRoutes({
    url: rewrite ?? url,
    buildId: 'probe',
    basePath: config.basePath,
    headers: new Headers(),
    requestBody: new ReadableStream(),
    pathnames: store.pathnames,
    ...(app.i18n !== undefined && { i18n: routingI18n(app.i18n) }),
    routes: routingTables(store, url, { skipMiddleware: false, skipHeaderRules: false }),
    invokeMiddleware: () => Promise.resolve({}),
  });
  const routed = withEveryValue(answer);
  if (routed.resolvedPathname === undefined || routed.invocationTarget === undefined) {
    throw new Error('the request did not resolve');
  }
  const asked: Asked = { url, rewrite };
  const resolved = resolvedOf(store, routed.resolvedPathname, routed.invocationTarget, asked);
  const input: RoutedInput = {
    app: { entries: {} },
    edge: { entries: {} },
    request: new Request(url),
    initURL: url.href,
    parameters: resolved.parameters,
    run: (work) => work(),
    waitUntil: () => {
      /* No work is scheduled. */
    },
  };
  const page = resolved.route.replace(/^\/docs/u, '').replace(/^\/(?:en|ja)(?=\/)/u, '');
  const request = new IncomingMessage(new Socket());
  request.url = resolved.url;
  request.headers = { host: 'app.test' };
  setRequestMeta(request, baseRequestMeta(input));
  const prepared = await routeModule(app, page).prepare(request, null, { srcPage: page });
  request.destroy();
  if (prepared === undefined) {
    throw new Error('Next.js did not prepare the route');
  }
  const query = { ...prepared.query };
  stripInternalQueries(query);
  return {
    url: resolved.url,
    metadata: resolved.parameters,
    entry: entryRequestMeta(input),
    params: prepared.params ?? {},
    query,
  };
}

/** `/alias`, rewritten to `/page` with a query of the rule's own, in one application or another. */
function aliased(app: Pick<App, 'kind' | 'basePath' | 'trailingSlash' | 'i18n'>): App {
  const { basePath = '', i18n } = app;
  const locale = i18n === undefined ? '' : '(?:/(en|ja))?';
  return {
    ...app,
    rule: { source: '/alias', destination: '/page?x=rule&both=rule' },
    compiled: {
      sourceRegex: `^${basePath}${locale}/alias(?:/)?$`,
      destination: `${basePath}/page?x=rule&both=rule`,
    },
  };
}

const APPS: readonly { readonly label: string; readonly app: App; readonly path: string }[] = [
  { label: 'an application with no such setting', app: {}, path: '/alias' },
  { label: 'a base path', app: { basePath: '/docs' }, path: '/docs/alias' },
  { label: 'a trailing slash', app: { trailingSlash: true }, path: '/alias/' },
  {
    label: 'a base path and a trailing slash',
    app: { basePath: '/docs', trailingSlash: true },
    path: '/docs/alias/',
  },
];

/**
 * `/list/:path*`, rewritten to `/page` with a query of the rule's own, to which `next build` adds the
 * parameter as one text (`Route.added`).
 */
function listed(app: Pick<App, 'kind' | 'basePath' | 'trailingSlash' | 'i18n'>): App {
  const { basePath = '', i18n } = app;
  const [locale, place] = i18n === undefined ? ['', 1] : ['(?:/(en|ja))?', 2];
  return {
    ...app,
    rule: { source: '/list/:path*', destination: '/page?by=rule' },
    compiled: {
      sourceRegex: `^${basePath}${locale}/list(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$`,
      destination: `${basePath}/page?by=rule&path=$${String(place)}`,
      added: { path: '/' },
    },
  };
}

/** What `/list/:path*` gives a page's query, for the rest of a path and a query of the client's own. */
const LISTS = [
  { rest: '/a/b', search: '', held: { path: ['a', 'b'] } },
  { rest: '/a', search: '', held: { path: ['a'] } },
  { rest: '/a%2Fb/c', search: '', held: { path: ['a%2Fb', 'c'] } },
  { rest: '/a', search: '?path=own', held: { path: ['a'] } },
  { rest: '', search: '', held: {} },
  { rest: '', search: '?path=own', held: { path: 'own' } },
] as const;

describe('the query of a page a rule of next.config rewrote the request to', () => {
  it.each(APPS)('holds what the rule added, in $label', async ({ app, path }) => {
    const { url, query } = await rendered(aliased(app), `${path}?y=client&both=client`);

    expect(query).toStrictEqual({ y: 'client', x: 'rule', both: 'rule' });
    // What the page takes for its own address stays the client's.
    expect(url).toBe(`${path}?y=client&both=client`);
  });

  it.each(APPS)('holds it for a page of the Pages Router, in $label', async ({ app, path }) => {
    const { query } = await rendered(aliased({ ...app, kind: 'pages' }), `${path}?y=client`);

    expect(query).toStrictEqual({ y: 'client', x: 'rule', both: 'rule' });
  });

  /** The value reached the page as one text, `a/b`, and as an empty one where the path has none. */
  it.each(
    APPS.flatMap((row) => {
      return LISTS.map(({ rest, search, held }) => {
        const { basePath = '', trailingSlash = false } = row.app;
        return {
          ...row,
          held,
          path: `${basePath}/list${rest}${trailingSlash ? '/' : ''}${search}`,
        };
      });
    }),
  )(
    'holds a parameter that repeats as a list for $path, in $label',
    async ({ app, path, held }) => {
      const ofApp = await rendered(listed(app), path);
      const ofPages = await rendered(listed({ ...app, kind: 'pages' }), path);

      expect(ofApp.query).toStrictEqual({ by: 'rule', ...held });
      expect(ofPages.query).toStrictEqual({ by: 'rule', ...held });
    },
  );

  it('is handed to a page asked for with a slash, which the rules are not matched with', async () => {
    const { metadata, query } = await rendered(listed({}), '/list/a/b/');

    expect(metadata).toMatchObject({ rewritten: true });
    expect(query).toStrictEqual({ by: 'rule', path: ['a', 'b'] });
  });

  it('holds each value of a key named twice', async () => {
    const { query } = await rendered(aliased({ basePath: '/docs' }), '/docs/alias?y=1&y=2');

    expect(query).toStrictEqual({ y: ['1', '2'], x: 'rule', both: 'rule' });
  });

  it('does not hold the key the client’s router marks a payload’s request with', async () => {
    const { query } = await rendered(aliased({ basePath: '/docs' }), '/docs/alias?_rsc=1a2b3');

    expect(query).toStrictEqual({ x: 'rule', both: 'rule' });
  });
});

/** `/pick/:id`, rewritten to `destination`, in which `$1` is the segment the rule read. */
function chosen(basePath: string, destination: string): App {
  return {
    basePath,
    rule: { source: '/pick/:id', destination: destination.replace('$1', ':id') },
    compiled: {
      sourceRegex: `^${basePath}/pick/([^/]+?)(?:/)?$`,
      destination: `${basePath}${destination}`,
    },
  };
}

describe('the parameters of a page a rule of next.config rewrote the request to', () => {
  it.each(['', '/docs'])('are the ones of the path it came to (base path %j)', async (basePath) => {
    const app = chosen(basePath, '/dyn/$1?from=rule');
    const { params, query } = await rendered(app, `${basePath}/pick/five?y=client`);

    expect(params).toStrictEqual({ id: 'five' });
    expect(query).toStrictEqual({ y: 'client', from: 'rule' });
  });

  it.each(['', '/docs'])(
    'are not taken from a query of the rule by a parameter’s name, which stays a query (base path %j)',
    async (basePath) => {
      const app = chosen(basePath, '/dyn/$1?id=named');
      const { params, query } = await rendered(app, `${basePath}/pick/five`);

      expect(params).toStrictEqual({ id: 'five' });
      expect(query).toStrictEqual({ id: 'named' });
    },
  );
});

describe('a page a middleware rewrote the request to', () => {
  it('is handed the client’s own address, with the middleware’s query beside it', async () => {
    const { url, params, query } = await rendered({}, '/anything?y=client', '/dyn/five?m=chosen');

    expect(url).toBe('/anything?y=client');
    expect(params).toStrictEqual({ id: 'five' });
    expect(query).toStrictEqual({ m: 'chosen' });
  });

  it('names the middleware’s query in the address of a route handler, as a proxy does', async () => {
    const { url, metadata } = await rendered(
      { kind: 'app-route' },
      '/anything?y=client',
      '/page?m=chosen',
    );

    expect(url).toBe('/anything?m=chosen');
    expect(metadata).toBeUndefined();
  });

  it('names it in the address of a page of the Pages Router too', async () => {
    const { url, metadata, query } = await rendered(
      { kind: 'pages' },
      '/anything?y=client',
      '/page?m=chosen',
    );

    expect(url).toBe('/anything?m=chosen');
    expect(metadata).toBeUndefined();
    expect(query).toStrictEqual({ m: 'chosen' });
  });
});

describe('what a request says of a rewrite', () => {
  it.each([
    { label: 'a page asked for by its own address', app: {}, path: '/page?y=client' },
    { label: 'a member of a dynamic route', app: {}, path: '/dyn/five?y=client' },
    // Next.js's handler reads the rule itself there, as its own server reads it to the letter.
    {
      label: 'a page a rule of next.config leads to in an application with no such setting',
      app: listed({}),
      path: '/list/a/b?y=client',
    },
    {
      label: 'an API route one leads to',
      app: listed({ kind: 'pages-api' }),
      path: '/list/a/b?y=client',
    },
    {
      label: 'a page of the Pages Router one leads to, with locales',
      app: listed({ kind: 'pages', i18n: I18N }),
      path: '/ja/list/a/b?y=client',
    },
    {
      label: 'a page asked for without the default locale',
      app: { kind: 'pages', i18n: I18N },
      path: '/page?y=client',
    },
  ] as const)('is nothing for $label', async ({ app, path }) => {
    const { metadata, query } = await rendered(app, path);

    expect(metadata).toBeUndefined();
    expect(query).toHaveProperty('y', 'client');
  });

  it('is no part of a render of the route’s entry, which every visitor is answered with', async () => {
    const app = aliased({ basePath: '/docs' });
    const { entry, metadata } = await rendered(app, '/docs/alias?y=client');

    expect(metadata).toMatchObject({ rewritten: true, query: { y: 'client', x: 'rule' } });
    expect(entry).not.toHaveProperty('query');
    expect(entry).not.toHaveProperty('params');
  });
});
