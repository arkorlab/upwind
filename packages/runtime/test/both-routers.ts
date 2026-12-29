/* eslint-disable security/detect-non-literal-fs-filename -- Every path is under a directory made here for the build. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { format, type UrlObject } from 'node:url';

import type { Entrypoint, Route } from '@stayingupwind/core/bundle';
import { ORIGINAL_URL_HEADER } from '@stayingupwind/core/paas';
import type * as customRoutes from 'next/dist/lib/load-custom-routes.js';
import type * as redirectStatus from 'next/dist/lib/redirect-status.js';
import type * as filesystem from 'next/dist/server/lib/router-utils/filesystem.js';
import type * as nextRouter from 'next/dist/server/lib/router-utils/resolve-routes.js';
import type * as nextAdapter from 'next/dist/server/web/adapter.js';
import type { NextRequest } from 'next/dist/server/web/spec-extension/request.js';
import type * as routeRegex from 'next/dist/shared/lib/router/utils/route-regex.js';
import type * as sortableRoutes from 'next/dist/shared/lib/router/utils/sortable-routes.js';

import { rulesAsMatched, rulesAsRead } from '../../adapter/src/routing-rules.ts';
import { MIDDLEWARE_ENTRY_ID } from '../src/middleware-invoke.ts';
import { routingOf, untraced } from '../src/resolve-request.ts';
import { redirectedBeforeRouting } from '../src/routing.ts';
import type { RoutedInput } from '../src/serve.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * An application with `i18n` and pages of both routers, asked for a path twice: of Next.js's own
 * server, whose router is asked rather than copied, over the files of a build it reads
 * (`setupFsCheck`); and of the application's Function, over what the same build hands an adapter
 * (`build/adapter/build-complete.ts`).
 */

export const HOST = 'acme.test';
/** A domain of the application's with a default locale of its own. */
export const FRENCH = 'example.fr';
export const I18N: I18n = { locales: ['en', 'fr'], defaultLocale: 'en' };

const BUILD_ID = 'build';
const TEMPORARY = 307;
/** This package, whose Next.js the adapter reads the rules by. */
const PACKAGE = path.join(import.meta.dirname, '..');

/** The releases asked: the one the package is built against, and one before it kept a spelled locale. */
export type NextPackage = 'next' | 'next-16-4-3';

interface I18n {
  readonly locales: string[];
  readonly defaultLocale: string;
  readonly domains?: { readonly domain: string; readonly defaultLocale: string }[];
}

type CustomRoutes = customRoutes.CustomRoutes;

export interface Application {
  readonly i18n: I18n;
  readonly basePath?: string;
  readonly trailingSlash?: boolean;
  readonly skipProxyUrlNormalize?: boolean;
  /** Pages of the App Router beside `APP`. */
  readonly app?: readonly string[];
  readonly headers?: CustomRoutes['headers'];
  readonly redirects?: CustomRoutes['redirects'];
  readonly rewrites?: Partial<CustomRoutes['rewrites']>;
  /** The middleware, which every request goes to. */
  readonly middleware?: (request: NextRequest) => Response;
  readonly next?: NextPackage;
}

/** The routes of the App Router: a handler under `/api`, and a page anywhere else. */
const APP = ['/', '/dash', '/lid/[id]', '/blog/[slug]', '/[locale]/inner', '/api/x', '/api/y/[id]'];
/** The one the build has prerendered. */
const PRERENDERED = { pathname: '/blog/one', route: '/blog/[slug]', params: { slug: 'one' } };
/** The routes of the Pages Router the build has code for. */
const PAGES = ['/about', '/pr/[id]', '/api/hello', '/api/items/[id]'];
/**
 * And those it has none for: pages with neither `getStaticProps` nor `getServerSideProps`, which it
 * writes out as a document for each locale, and by no name without one.
 */
const DOCUMENTS = ['/plain', '/written/[id]', '/guide/[...path]'];
const DOCUMENT_TYPE = 'text/html; charset=utf-8';
const FILES = ['/hello.txt', '/static-docs/a.txt'];

/** Where a request went, as either router says it. */
export type Found =
  | 'not found'
  | {
      readonly page: string;
      /** Of a page of the Pages Router, which has one for each. */
      readonly locale?: string | undefined;
      readonly params: Readonly<Record<string, string>>;
      readonly query: Readonly<Record<string, string>>;
      /** Those a rule of the configuration sets, and the path a client's router is told of. */
      readonly headers: Readonly<Record<string, string>>;
    }
  | { readonly file: string }
  | { readonly location: string; readonly status: number };

function isApi(route: string): boolean {
  return route.startsWith('/api/');
}

function isDynamic(route: string): boolean {
  return route.includes('[');
}

const load = createRequire(import.meta.url);

/** What the build's adapter compiles a rule with, beside its types. */
interface Converted {
  readonly src: string;
  readonly dest?: string;
  readonly status?: number;
  readonly headers?: Record<string, string>;
}

interface RoutingUtils {
  readonly convertHeaders: (rules: readonly unknown[]) => Converted[];
  readonly convertRedirects: (rules: readonly unknown[], status: number) => Converted[];
  readonly convertRewrites: (rules: readonly unknown[], internal: readonly string[]) => Converted[];
}

/** The modules of a release of Next.js's that route a request, and that write what it is routed by. */
function modulesOf(name: NextPackage) {
  // Its middleware's adapter takes the same global as its server does.
  load(`${name}/dist/server/node-environment-baseline.js`);
  const utils = `${name}/dist/shared/lib/router/utils`;
  const router = `${name}/dist/server/lib/router-utils`;
  return {
    ...(load(`${name}/package.json`) as { readonly version: string }),
    ...(load(`${name}/dist/compiled/@vercel/routing-utils`) as RoutingUtils),
    ...(load(`${name}/dist/lib/load-custom-routes.js`) as typeof customRoutes),
    ...(load(`${name}/dist/lib/redirect-status.js`) as typeof redirectStatus),
    ...(load(`${router}/filesystem.js`) as typeof filesystem),
    ...(load(`${router}/resolve-routes.js`) as typeof nextRouter),
    ...(load(`${name}/dist/server/web/adapter.js`) as typeof nextAdapter),
    ...(load(`${utils}/route-regex.js`) as typeof routeRegex),
    ...(load(`${utils}/sortable-routes.js`) as typeof sortableRoutes),
  };
}

type Next = ReturnType<typeof modulesOf>;

/** The rules of the configuration as `next build` loads them, its own redirects among them. */
function rulesOf(application: Application, next: Next): Promise<CustomRoutes> {
  const { basePath = '', trailingSlash = false, i18n } = application;
  const { headers = [], redirects = [], rewrites = {} } = application;
  // It writes the locale and the base path into the rules it is given.
  const copied = structuredClone({ headers, redirects, rewrites });
  return next.default({
    basePath,
    trailingSlash,
    i18n,
    headers: () => Promise.resolve(copied.headers),
    redirects: () => Promise.resolve(copied.redirects),
    rewrites: () => Promise.resolve({ beforeFiles: [], ...copied.rewrites }),
  });
}

type Rule = customRoutes.Header | customRoutes.Redirect | customRoutes.Rewrite;

/** A rule as the adapter is handed it; one `next build` wrote itself is matched as it is. */
function builtRule(next: Next, rule: Rule, converted: Converted | undefined): Route {
  const { source, internal, has, missing } = rule as Route & { readonly internal?: boolean };
  const { src = '', dest, headers, status } = converted ?? {};
  return {
    source,
    sourceRegex: internal === true ? src : next.modifyRouteRegex(src),
    destination: dest,
    headers,
    status,
    has,
    missing,
    priority: internal,
  };
}

/** The dynamic routes as the adapter is handed them, both routers' in one order. */
function builtDynamicRoutes(next: Next, { basePath = '', app = [] }: Application): Route[] {
  const dynamic = [...APP, ...app, ...PAGES, ...DOCUMENTS].filter((route) => isDynamic(route));
  const suffix = String.raw`(\.rsc|\.segments/.+\.segment\.rsc|)(?:/)?$`;
  return next.sortPages(dynamic).map((route) => {
    const { namedRegex, routeKeys } = next.getNamedRouteRegex(route, { prefixRouteKeys: true });
    const query = Object.entries(routeKeys).map(([key, name]) => `${name}=$${key}`);
    // Behind the locale's group and those of the parameters.
    const place = String(query.length + 2);
    return {
      source: route,
      sourceRegex: namedRegex
        .replace('^', () => `^${basePath}[/]?(?<nextLocale>[^/]{1,})`)
        .replace('(?:/)?$', () => suffix),
      destination: `${basePath}/$nextLocale${route}$${place}?${query.join('&')}`,
    };
  });
}

/** The Function's store of the application, off what the build at `distDir` hands an adapter. */
async function storeOf(application: Application, next: Next, distDir: string): Promise<Store> {
  const { basePath = '', trailingSlash = false, skipProxyUrlNormalize = false } = application;
  const { i18n, app = [], middleware } = application;
  const rules = await rulesOf(application, next);
  const named = (route: string): string =>
    basePath !== '' && route === '/' ? basePath : `${basePath}${route}`;
  const entrypoint = (route: string, kind: Entrypoint['kind']) => {
    return {
      id: named(route),
      kind,
      pathname: named(route),
    };
  };
  const rewrites = (table: readonly Rule[]): Route[] => {
    return table.map((rule) =>
      builtRule(next, rule, next.convertRewrites([rule], ['nextInternalLocale'])[0]),
    );
  };
  const config = {
    basePath,
    trailingSlash,
    skipTrailingSlashRedirect: false,
    skipProxyUrlNormalize,
    i18n,
  };
  const built = {
    beforeMiddleware: [
      ...rules.headers.map((rule) => builtRule(next, rule, next.convertHeaders([rule])[0])),
      ...rules.redirects.map((rule) =>
        builtRule(next, rule, next.convertRedirects([rule], TEMPORARY)[0]),
      ),
    ],
    middlewareMatchers: middleware === undefined ? [] : [{ sourceRegex: '^.*$' }],
    beforeFiles: rewrites(rules.rewrites.beforeFiles),
    afterFiles: rewrites(rules.rewrites.afterFiles),
    dynamicRoutes: builtDynamicRoutes(next, application),
    onMatch: [],
    fallback: rewrites(rules.rewrites.fallback),
    shouldNormalizeNextData: false,
  } as unknown as Parameters<typeof rulesAsMatched>[0];
  // As the adapter writes them into a bundle.
  const ctx = {
    config: config as unknown as Parameters<typeof rulesAsRead>[1]['config'],
    distDir,
    projectDir: PACKAGE,
  };
  const manifest = {
    buildId: BUILD_ID,
    nextVersion: next.version,
    config,
    routing: rulesAsMatched(await rulesAsRead(built, ctx), ctx),
    entrypoints: [
      ...[...APP, ...app].map((route) =>
        entrypoint(route, isApi(route) ? 'app-route' : 'app-page'),
      ),
      ...PAGES.filter((route) => isApi(route)).map((route) => entrypoint(route, 'pages-api')),
      ...localizedPages(i18n).map((route) => entrypoint(route, 'pages')),
    ],
    prerenders: [
      { pathname: named(PRERENDERED.pathname), route: named(PRERENDERED.route), kind: 'app-page' },
    ],
    staticFiles: [
      ...FILES.map((file) => fileAt(named(file), 'text/plain')),
      ...inEachLocale(i18n, DOCUMENTS).map((page) => fileAt(named(page), DOCUMENT_TYPE)),
    ],
  };
  return {
    manifest,
    prerendersByPathname: new Map(manifest.prerenders.map((one) => [one.pathname, one])),
    shellsByRoute: new Map(),
    staticFiles: new Map(manifest.staticFiles.map((file) => [file.pathname, file])),
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest as never),
  } as unknown as Store;
}

function fileAt(pathname: string, contentType: string) {
  return { pathname, blob: { contentType } };
}

/** The names of pages behind each locale. */
function inEachLocale({ locales }: I18n, pages: readonly string[]): string[] {
  return pages.flatMap((page) => locales.map((locale) => `/${locale}${page}`));
}

/** The pages of the Pages Router with code by each name the build gives them: their own, and each locale's. */
function localizedPages(i18n: I18n): string[] {
  const pages = PAGES.filter((route) => !isApi(route));
  return [...pages, ...inEachLocale(i18n, pages)];
}

/** Values of a query, or parameters: of a key given more than one, all of them. */
function read(values: Iterable<readonly [string, unknown]>): Record<string, string> {
  return Object.fromEntries(
    [...values]
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, Array.isArray(value) ? value.join('/') : String(value)]),
  );
}

/** What Next.js tells a client's router of the path a rewrite led to. */
const REWRITTEN_PATH = 'x-nextjs-rewritten-path';
/** A dynamic segment of a route, a catch-all's among them. */
const PLACEHOLDER = /\[{1,2}(?:\.{3})?(\w+)\]{1,2}/gu;

/** Whether a header is one `Found` says. */
function isSaid([name]: readonly [string, unknown]): boolean {
  return name.startsWith('x-rule') || name === REWRITTEN_PATH;
}

/** The application's middleware, run by the adapter of Next.js's a build compiles it with. */
function middlewareRun(application: Application, next: Next, request: Request) {
  const { basePath = '', trailingSlash = false, skipProxyUrlNormalize = false } = application;
  const { i18n, middleware } = application;
  // As a build compiles it into the middleware (`define-env`).
  process.env['__NEXT_NO_MIDDLEWARE_URL_NORMALIZE'] = skipProxyUrlNormalize ? '1' : '';
  return next.adapter({
    page: '/middleware',
    request: {
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers),
      nextConfig: { basePath, trailingSlash, i18n },
      signal: request.signal,
    },
    handler: (asked) => Promise.resolve(middleware?.(asked) ?? new Response(null)),
  });
}

/** Who runs the middleware for the Function: the Function itself, or the edge ahead of it. */
export type RunBy = 'function' | 'edge';

/** An application as its Function serves it. */
interface Deployed {
  readonly application: Application;
  readonly next: Next;
  readonly store: Store;
  readonly runBy: RunBy;
}

/** The request the Function receives, once the edge has run the middleware or left it to it. */
async function received(
  { application, next, runBy }: Deployed,
  request: Request,
): Promise<{ readonly request: Request; readonly skipMiddleware: boolean }> {
  if (runBy === 'function' || application.middleware === undefined) {
    return { request, skipMiddleware: false };
  }
  const { response } = await middlewareRun(application, next, request);
  const rewrite = response.headers.get('x-middleware-rewrite');
  if (rewrite === null) {
    return { request, skipMiddleware: true };
  }
  const headers = new Headers(request.headers);
  headers.set(ORIGINAL_URL_HEADER, request.url);
  return { request: new Request(rewrite, { headers }), skipMiddleware: true };
}

/** Where the application's Function sends a request. */
async function functionFinds(deployed: Deployed, request: Request): Promise<Found> {
  const { application, next, store } = deployed;
  const headers = new Headers(request.headers);
  const at = { initURL: request.url, url: new URL(request.url) };
  const redirected = await redirectedBeforeRouting(store, at, headers);
  if (redirected !== undefined) {
    return { location: redirected.headers.get('location') ?? '', status: redirected.status };
  }
  const { request: came, skipMiddleware } = await received(deployed, request);
  const input = {
    app: { entries: {} },
    edge: {
      entries: {
        [MIDDLEWARE_ENTRY_ID]: () => {
          return {
            handler: async (asked: Request) =>
              (await middlewareRun(application, next, asked)).response,
          };
        },
      },
    },
    initURL: request.url,
    request: came,
    waitUntil: () => {
      // Nothing is scheduled by routing alone.
    },
  } as unknown as RoutedInput;
  const routed = await routingOf(input, store, {
    url: new URL(came.url),
    headers,
    body: undefined,
    skipMiddleware,
    skipHeaderRules: false,
    trace: untraced(),
  });
  const { resolvedHeaders = new Headers(), resolvedPathname, status } = routed;
  const location = resolvedHeaders.get('location') ?? routed.redirect?.url.href;
  if (location !== undefined) {
    return { location, status: routed.redirect?.status ?? status ?? 0 };
  }
  if (resolvedPathname === undefined || routed.invocationTarget === undefined) {
    return 'not found';
  }
  // By the name the build gave it, without a slash, as the Function reads it (`resolvedOf`).
  const name = store.slashSpellings.get(resolvedPathname) ?? resolvedPathname;
  const { query } = routed.invocationTarget;
  return foundAs(deployed, new URL(request.url), { name, asks: query, headers: resolvedHeaders });
}

/** Whether a key of a query is the name of a route's parameter. */
function isParameter([key]: readonly [string, unknown]): boolean {
  return key.startsWith('nxtP');
}

/** The path a request asks for without the base path: Next.js reads a locale only behind that. */
function barePathOf({ basePath = '' }: Application, { pathname }: URL): string {
  return pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : pathname;
}

/**
 * The locale a page of the Pages Router renders in: the one in front of the path it is found at, and
 * where that names none, the one of the request. `next start` answers `/fr/a`, rewritten to
 * `/about` by a proxy that is handed the URL as it came, with the page in French.
 */
function renderedIn(application: Application, at: string, asked: URL): string | undefined {
  const { defaultLocale, domains = [], locales } = application.i18n;
  const own = domains.find(({ domain }) => domain === asked.hostname)?.defaultLocale;
  const named = [at, barePathOf(application, asked)]
    .map((pathname) => pathname.split('/', 2)[1] ?? '')
    .find((segment) => locales.includes(segment));
  return named ?? own ?? defaultLocale;
}

/** What a request the Function routed to `name` went to. */
function foundAs(
  { application, store }: Deployed,
  asked: URL,
  routed: {
    readonly name: string;
    readonly asks: Readonly<Record<string, string | string[]>>;
    readonly headers: Headers;
  },
): Found {
  const { name, asks, headers } = routed;
  const { config, entrypoints } = store.manifest;
  const bare = (pathname: string): string => pathname.slice(config.basePath.length) || '/';
  const file = store.staticFiles.get(name);
  if (file !== undefined && file.blob.contentType !== DOCUMENT_TYPE) {
    return { file: bare(name) };
  }
  const query = Object.entries(asks).filter((entry) => !isParameter(entry));
  const parameters = Object.entries(asks).filter((entry) => isParameter(entry));
  const page = bare(store.prerendersByPathname.get(name)?.route ?? name);
  const isPage =
    file !== undefined || entrypoints.find(({ pathname }) => pathname === name)?.kind === 'pages';
  const named = isPage && application.i18n.locales.find((one) => page.startsWith(`/${one}/`));
  return {
    page: typeof named === 'string' ? page.slice(`/${named}`.length) : page,
    ...(isPage && { locale: renderedIn(application, page, asked) }),
    params:
      bare(name) === PRERENDERED.pathname
        ? PRERENDERED.params
        : read(parameters.map(([key, value]) => [key.slice('nxtP'.length), value])),
    query: read(query),
    headers: Object.fromEntries([...headers].filter((entry) => isSaid(entry))),
  };
}

type NextRouter = ReturnType<Next['getResolveRoutes']>;

/** The directories of the builds written for Next.js's router to read. */
const builds: string[] = [];

/** Take away the builds `bothFind` wrote. */
export function removeBuilds(): void {
  for (const dir of builds.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A build of the application, as much of it as Next.js's router reads. */
async function writtenBuild(application: Application, next: Next): Promise<string> {
  const { i18n, app = [] } = application;
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-both-routers-'));
  builds.push(dir);
  const write = (file: string, value: unknown): void => {
    const at = path.join(dir, file);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, JSON.stringify(value));
  };
  const appPages = [...APP, ...app].map((route) => {
    const page = `${route === '/' ? '' : route}/${isApi(route) ? 'route' : 'page'}`;
    return [page, route] as const;
  });
  const pages = [
    ...[...PAGES.filter((route) => isApi(route)), ...localizedPages(i18n)].map(
      (page) => [page, `pages${page}.js`] as const,
    ),
    ...inEachLocale(i18n, DOCUMENTS).map((page) => [page, `pages${page}.html`] as const),
  ];
  writeFileSync(path.join(dir, 'BUILD_ID'), BUILD_ID);
  write('routes-manifest.json', {
    ...(await rulesOf(application, next)),
    dataRoutes: [],
    dynamicRoutes: [...PAGES, ...DOCUMENTS]
      .filter((route) => isDynamic(route))
      .map((page) => ({ page })),
  });
  write('app-path-routes-manifest.json', Object.fromEntries(appPages));
  write('server/preview-props.json', {});
  write('server/functions-config-manifest.json', { functions: {} });
  write(
    'server/app-paths-manifest.json',
    Object.fromEntries(appPages.map(([page]) => [page, `app${page}.js`])),
  );
  write('server/pages-manifest.json', Object.fromEntries(pages));
  write('static/build/_buildManifest.js', {});
  for (const file of FILES) {
    write(`public${file}`, {});
  }
  return dir;
}

/** The server Next.js's router has run the middleware, which answers by an error of its own. */
function middlewareServer(application: Application, next: Next) {
  return {
    initialize: () => {
      return Promise.resolve({
        requestHandler: async (req: IncomingMessage, _res: unknown, parsedUrl: UrlObject) => {
          const url = application.skipProxyUrlNormalize === true ? req.url : format(parsedUrl);
          const { host, ...headers } = req.headers as Record<string, string>;
          const request = new Request(`https://${String(host)}${String(url)}`, { headers });
          const result = await middlewareRun(application, next, request);
          throw Object.assign(new Error('the middleware answered'), { result });
        },
      });
    },
  };
}

/** Next.js's router over the build of the application at `dir`. */
async function nextRouterOf(
  application: Application,
  next: Next,
  dir: string,
): Promise<NextRouter> {
  const { basePath = '', trailingSlash = false, skipProxyUrlNormalize = false } = application;
  const { i18n, middleware } = application;
  const config = {
    distDir: '.',
    basePath,
    trailingSlash,
    skipProxyUrlNormalize,
    i18n,
    useFileSystemPublicRoutes: true,
    experimental: { trustHostHeader: true },
  } as unknown as Parameters<Next['getResolveRoutes']>[1];
  const files = await next.setupFsCheck({ dir, dev: false, config });
  if (middleware !== undefined) {
    files.middlewareMatcher = () => true;
  }
  const server = middlewareServer(application, next);
  return next.getResolveRoutes(
    files,
    config,
    () => '',
    { dir, dev: false } as Parameters<Next['getResolveRoutes']>[3],
    server as unknown as Parameters<Next['getResolveRoutes']>[4],
    {} as Parameters<Next['getResolveRoutes']>[5],
  );
}

/** A route's path with its parameters in it, a catch-all's joined by slashes (`read`). */
function filled(route: string, params: Readonly<Record<string, string>>): string {
  return route.replaceAll(PLACEHOLDER, (_, name: string) => params[name] ?? '');
}

/**
 * What the client's router is told of the path a rewrite led to. `next start` names it with the
 * locale its own router put in front, which is no segment of a route of the App Router; the client
 * reads the route's parameters off that path by their place, and here it is told the path without.
 */
function saidOfRewrite(
  { basePath = '' }: Application,
  { route, params }: { readonly route: string; readonly params: Readonly<Record<string, string>> },
  headers: Record<string, string>,
): Record<string, string> {
  return headers[REWRITTEN_PATH] === undefined
    ? headers
    : { ...headers, [REWRITTEN_PATH]: `${basePath}${filled(route, params)}` };
}

/** Where Next.js's own server sends a request. */
async function nextFinds(
  application: Application,
  router: NextRouter,
  { url, headers }: Request,
): Promise<Found> {
  const asked = new URL(url);
  const { host, pathname, search } = asked;
  const set = new Map<string, unknown>();
  const { parsedUrl, resHeaders, statusCode, matchedOutput } = await router({
    req: {
      url: `${pathname}${search}`,
      method: 'GET',
      headers: { host, ...Object.fromEntries(headers) },
      socket: {},
    } as unknown as IncomingMessage,
    res: {
      setHeader: (name: string, value: unknown) => set.set(name, value),
    } as unknown as ServerResponse,
    // As of an upgrade, which has it read no body.
    isUpgradeReq: true,
  } as Parameters<NextRouter>[0]);
  if (statusCode !== undefined) {
    return { location: format(parsedUrl as UrlObject), status: statusCode };
  }
  if (matchedOutput === null || matchedOutput === undefined) {
    return 'not found';
  }
  const { type, itemPath, params = {} } = matchedOutput;
  if (type !== 'appFile' && type !== 'pageFile') {
    return { file: itemPath };
  }
  const at = barePathOf(application, new URL(parsedUrl.pathname ?? '/', url));
  const values = read(Object.entries(params));
  const said = read([...set, ...Object.entries(resHeaders ?? {})].filter((entry) => isSaid(entry)));
  return {
    page: itemPath,
    // An API route has no locale, whatever is in front of it.
    ...(type === 'pageFile' && !isApi(itemPath) && { locale: renderedIn(application, at, asked) }),
    params: values,
    query: read(Object.entries(parsedUrl.query)),
    headers:
      type === 'appFile' || isApi(itemPath)
        ? saidOfRewrite(application, { route: itemPath, params: values }, said)
        : said,
  };
}

/** How the paths are asked for. */
export interface Asking {
  readonly host?: string;
  /** Whether by a client's router, for a payload. */
  readonly rsc?: boolean;
  readonly runBy?: RunBy;
}

/** Where a request for each path goes, as either sends it. */
export async function bothFind(
  application: Application,
  paths: readonly string[],
  { host = HOST, rsc = false, runBy = 'function' }: Asking = {},
): Promise<{
  readonly byFunction: Record<string, Found>;
  readonly byNext: Record<string, Found>;
}> {
  const next = modulesOf(application.next ?? 'next');
  const dir = await writtenBuild(application, next);
  const deployed = { application, next, store: await storeOf(application, next, dir), runBy };
  const router = await nextRouterOf(application, next, dir);
  const byFunction: Record<string, Found> = {};
  const byNext: Record<string, Found> = {};
  for (const asked of paths) {
    const request = new Request(`https://${host}${asked}`, {
      headers: { host, ...(rsc && { rsc: '1' }) },
    });
    byFunction[asked] = await functionFinds(deployed, request);
    byNext[asked] = await nextFinds(application, router, request);
  }
  return { byFunction, byNext };
}
