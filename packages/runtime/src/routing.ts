import {
  normalizeLocalePath,
  type ResolveRoutesParams,
  type ResolveRoutesResult,
  type Route as RoutingRoute,
} from '@next/routing';
import {
  type Entrypoint,
  isPagesDataRequestPath,
  type Route,
  routedPathsUnder,
} from '@stayingupwind/core/bundle';
import {
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  HEADER_RULES_AFTER_HEADER,
  HEADER_RULES_LEFT_HEADER,
  ORIGINAL_URL_HEADER,
} from '@stayingupwind/core/paas';
import { NEXT_DATA_HEADER, NULL_BODY_STATUSES, redirectAnswer } from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

import { defaultLocaleAt, routingI18n, type RoutingI18n } from './data-locale.ts';
import { markedDestinations } from './destination-hosts.ts';
import { keepingParameters, keepingValues } from './destination-values.ts';
import { edgeJudgesHeaderRules, isRouteParameterKey, stripPlatformHeaders } from './incoming.ts';
import {
  escapedNameOf,
  namesClass,
  namesWithSpellings,
  prerenderedName,
} from './name-spellings.ts';
import type { Resolved } from './outputs.ts';
import { misdirectedTo } from './placement.ts';
import { isInternal, ownRulesLeftOut } from './redirects-ahead.ts';
import { withHeadersChanged, withStatus } from './reframe.ts';
import { handlerQuery, renderQuery, withRouteParameters } from './render-query.ts';
import {
  AFTER_FILES,
  BEFORE_FILES,
  BEFORE_MIDDLEWARE,
  FALLBACK,
  markedRewrites,
} from './rewritten-path.ts';
import {
  appRouteParameters,
  conflictingParameters,
  isReadOffPath,
  readsAsUnresolved,
  resolvedParams,
  routeQuery,
  spelledParameters,
} from './route-parameters.ts';
import { markedCookies, resolveWithCookies } from './routing-cookies.ts';
import { withRoutingHeaders } from './routing-headers.ts';
import { routingRoutes } from './routing-routes.ts';
import { HTTP_OK, type RenderParameters, type RoutedInput } from './serve.ts';
import { hasGoRuntime, entrypointKindOf, type Store } from './store.ts';

/**
 * The bundle's routing tables in the shape `@next/routing` takes, what it hands back, and what
 * Next.js's own router does around it that `@next/routing` leaves to the platform.
 */

const STATIC_ASSETS_PREFIX = '/_next/static/';
const HTTP_PERMANENT_REDIRECT = 308;
const HTTP_BAD_REQUEST = 400;
/** What asks with these `Sec-Fetch-Dest` values cannot show a page (Next.js's own list). */
const SUBRESOURCE_DESTINATIONS: ReadonlySet<string> = new Set([
  'audio',
  'audioworklet',
  'font',
  'image',
  'json',
  'manifest',
  'paintworklet',
  'report',
  'script',
  'serviceworker',
  'sharedworker',
  'style',
  'track',
  'video',
  'webidentity',
  'worker',
  'xslt',
]);

export type RoutingTables = ResolveRoutesParams['routes'];
export type MiddlewareInvoker = ResolveRoutesParams['invokeMiddleware'];

function queryString(query: Record<string, string | string[]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) params.append(key, item);
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The client's headers as the middleware and the handler after it are given them: without the
 * platform's own, and with `x-nextjs-data` decided by the path rather than taken from the client.
 *
 * Next.js drops that header from what a client sends (`filterInternalHeaders`) and puts it back
 * itself when the path is a data request (`server/lib/router-utils/resolve-routes.ts`). The edge
 * drops it before a request reaches this Function, and `@next/routing` puts nothing back. It is how a
 * middleware knows it is answering a client navigation's `_next/data` fetch, which it answers with
 * `x-nextjs-redirect` or `x-nextjs-rewrite` for the client's router to follow. Without it a
 * redirect comes back as a `Location` the fetch cannot use and a rewrite comes back unnamed, and
 * the router gives up and loads the whole page.
 */
export function routedHeaders(request: Request, url: URL, basePath: string): Headers {
  const headers = stripPlatformHeaders(request.headers);
  headers.delete(NEXT_DATA_HEADER);
  if (isPagesDataRequestPath(basePath, url.pathname)) {
    headers.set(NEXT_DATA_HEADER, '1');
  }
  return headers;
}

/**
 * Whether a rule ahead of the middleware only sets headers: one that neither answers nor rewrites,
 * as core reads the same list (`beforeFilesPhases`). Every rule of `next.config`'s `headers` is one,
 * and so is a header rule `next build` writes itself.
 */
function isHeaderRule(route: Route): boolean {
  return route.status === undefined && route.destination === undefined;
}

/** What was made of a list of the manifest's rules, by what it was made for (`made`). */
const madeOf = new WeakMap<readonly Route[], Map<string, RoutingRoute[]>>();

/**
 * What `make` makes of `routes` for routing to be handed, made once: the rules are the deployment's,
 * the same for every request, and reading what each captures is more work than following it.
 * `purpose` tells apart what is made of one list for one table, or for one kind of request, from
 * what is made of it for another.
 */
function made(
  routes: readonly Route[],
  purpose: string,
  make: (routes: readonly Route[]) => RoutingRoute[],
): RoutingRoute[] {
  const known = madeOf.get(routes) ?? new Map<string, RoutingRoute[]>();
  madeOf.set(routes, known);
  const rules = known.get(purpose) ?? make(routes);
  known.set(purpose, rules);
  return rules;
}

/** The locale of a rule's source, as `next build` adds it to the query of the rule's destination. */
const LOCALE_PARAMETER = /^nextInternalLocale=\$(?:1|nextInternalLocale)$/u;

/**
 * A rule without the locale of its source in the query of its destination, where `next build` adds
 * each capture that names no parameter of the destination's path: `/old`, rewritten to `/new`, goes to
 * `/en/new?nextInternalLocale=en`, and a handler told the query routing ended on would read the
 * client asked with it. Next.js's router adds every one but that (`prepareDestination`).
 */
function withoutLocaleParameter(route: Route): Route {
  const { destination = '' } = route;
  const queryAt = destination.indexOf('?');
  const written = queryAt === -1 ? [] : destination.slice(queryAt + 1).split('&');
  const kept = written.filter((pair) => !LOCALE_PARAMETER.test(pair));
  if (kept.length === written.length) {
    return route;
  }
  const path = destination.slice(0, queryAt);
  return { ...route, destination: kept.length === 0 ? path : `${path}?${kept.join('&')}` };
}

/**
 * A table's rules in the shape `@next/routing` takes, each filling its destination in with the values
 * it captured as they are (`keepingValues`), and carrying the platform's marks: where a rewrite went
 * (`markedRewrites`), and which rule put something of the request in the host it sends a request to
 * (`markedDestinations`).
 */
function marked(routes: readonly Route[], table: number): RoutingRoute[] {
  const rules = routingRoutes(routes.map((route) => withoutLocaleParameter(route))).map((route) =>
    keepingValues(route),
  );
  return markedCookies(markedDestinations(markedRewrites(rules, table), table), table);
}

/**
 * The routing tables as `@next/routing` takes them, with the middleware left out when told to,
 * and without the rules `next build` writes itself, in an application with `i18n` — those are
 * answered ahead of it (`internalRedirect`) — and for a Pages Router data request.
 *
 * Next.js matches those against a data request's own path, which a page's never is: the slash
 * redirects leave a `.json` alone, and where a middleware has the path normalized to the page's
 * first, it gets its trailing slash back where the application keeps one (`maybeAddTrailingSlash`,
 * `resolve-routes.ts`). `@next/routing` normalizes it to the page's without the slash and matches
 * them on that: every data request of an application with `trailingSlash` was redirected to the
 * page's document, and each client navigation became a full page load
 * (`middleware-trailing-slash`).
 *
 * Without the header rules ahead of the middleware either, where the edge judged them itself
 * (`skipHeaderRules`, `edgeJudgesHeaderRules`): Next.js judges them on the request as the client
 * sent it, and this one comes as the middleware the edge ran left it. The redirects ahead of the
 * middleware stay: where the edge ran the middleware for a path one of them claims, and the
 * middleware left the path as it was, the redirect is the one Next.js makes there. Where routing runs
 * the middleware itself, it does not run it for a request one of them claims (`claimedAhead`).
 */
export function routingTables(
  store: Store,
  skipMiddleware: boolean,
  url: URL,
  skipHeaderRules: boolean,
): RoutingTables {
  const { routing, config } = store.manifest;
  const internalLeftOut = ownRulesLeftOut(config, url);
  const table = (routes: readonly Route[], at: number): RoutingRoute[] =>
    made(routes, String(at), () => marked(routes, at));
  return {
    beforeMiddleware: made(
      routing.beforeMiddleware,
      `ahead ${String(internalLeftOut)} ${String(skipHeaderRules)}`,
      (routes) => {
        return marked(
          routes.filter((route) => {
            return (
              !(internalLeftOut && isInternal(route)) && !(skipHeaderRules && isHeaderRule(route))
            );
          }),
          BEFORE_MIDDLEWARE,
        );
      },
    ),
    // Handed none, the router invokes the middleware for every request, and the invoker reads the
    // matchers itself (`middlewareInvoker`); handed an empty list, it invokes it for none.
    ...((skipMiddleware || routing.middlewareMatchers.length === 0) && { middlewareMatchers: [] }),
    beforeFiles: table(routing.beforeFiles, BEFORE_FILES),
    afterFiles: table(routing.afterFiles, AFTER_FILES),
    dynamicRoutes: made(store.dynamicRoutes, 'dynamic', (routes) =>
      routingRoutes(routes).map((route) => keepingParameters(route)),
    ),
    onMatch: made(routing.onMatch, 'on match', (routes) =>
      markedCookies(routingRoutes(routes), FALLBACK + 1),
    ),
    fallback: table(routing.fallback, FALLBACK),
    shouldNormalizeNextData: routing.shouldNormalizeNextData,
  };
}

/**
 * Record which fields routing set after the rules the edge judged. Called after the existing
 * routing await, before any handler answers or a route is handed to another Function. Even an
 * empty routing result owns the marker, so a handler cannot claim its own fields came later.
 * Only the names and cookie count of fields routing already collected are visited; no rules
 * are judged again, and no header values are copied into the protocol.
 */
export function noteLaterHeaderRules(routed: ResolveRoutesResult, judged: boolean): void {
  if (!judged) return;
  const headers = routed.resolvedHeaders ?? new Headers();
  routed.resolvedHeaders = headers;
  headers.delete(HEADER_RULES_AFTER_HEADER);
  headers.delete(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER);
  headers.set(HEADER_RULES_AFTER_HEADER, [...headers.keys()].join(','));
  headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, String(headers.getSetCookie().length));
}

/**
 * The answer to a request routing left the header rules ahead of the middleware out of
 * (`edgeJudgesHeaderRules`), saying so (`HEADER_RULES_LEFT_HEADER`): the edge lays the ones it
 * judged on the request as the client sent it. Any other answer as it came, and so is one that says
 * the request is another Function's (`misdirected`), which is known by itself and not by its
 * headers: the edge sends the request on, and the answer it is given there says it.
 */
export function withHeaderRulesLeft(request: Request, response: Response): Response {
  if (!edgeJudgesHeaderRules(request.headers) || misdirectedTo(response) !== undefined) {
    return response;
  }
  return withHeadersChanged(response, (headers) => {
    headers.set(HEADER_RULES_LEFT_HEADER, '1');
  });
}

/**
 * The entrypoint that answers a route: its own, or, for a member of a route the build closed — which
 * resolves by its own name and names no entrypoint — that of the route it was built from.
 */
function answeringEntrypoint(store: Store, route: string): Entrypoint | undefined {
  const built = store.prerendersByPathname.get(route)?.route ?? route;
  return store.manifest.entrypoints.find((entry) => entry.pathname === built);
}

/**
 * What a route answered, under the status a middleware continued the request with.
 *
 * Next.js's router puts a middleware's status on the response before the route renders
 * (`res.statusCode = middlewareRes.status`, in `resolve-routes.ts`), and a render that sets none
 * of its own leaves it there: `NextResponse.rewrite(url, { status: 404 })` to the not-found page
 * is answered 404. `@next/routing` reads no status off a rewrite, and the page's own 200 went out
 * (`app-dir/not-found-non-document-dynamic`).
 *
 * A route handler renders nothing: the `Response` it returns is sent as it is, its status over
 * whatever was on the response (`sendResponse`), so a 200 it answers with stays a 200.
 */
export function withRewriteStatus(
  store: Store,
  route: string,
  response: Response,
  { rewriteStatus: status, pagesHeaders }: RoutedInput,
): Response {
  if (
    status === undefined ||
    response.status !== HTTP_OK ||
    // A Pages handler ran on the seeded response. An explicit 200 overrides the middleware,
    // while a prerender that never ran the handler still needs its status applied here.
    (pagesHeaders !== undefined && pagesHeaders.applied !== 'none') ||
    answeringEntrypoint(store, route)?.kind === 'app-route'
  ) {
    return response;
  }
  if (!NULL_BODY_STATUSES.has(status)) {
    return withStatus(response, status, response.body);
  }
  releaseStream(response.body, 'rewrite status: no body');
  return withStatus(response, status, null);
}

/**
 * A redirect routing decided, whether from a rule or the middleware, with everything else it set,
 * answered as Next.js's server answers it (`redirectAnswer`): its destination for a body, and on a
 * permanent redirect a `Refresh` as well.
 */
export function redirectResponse(
  url: string,
  status: number,
  headers: Headers | undefined,
): Response {
  const out = new Headers(headers);
  out.set('location', url);
  return redirectAnswer(url, status, out);
}

type Config = Store['manifest']['config'];

/** Next.js's `pathHasPrefix`, for a pathname. */
function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Next.js's `removePathPrefix`, for a pathname. */
function withoutPrefix(pathname: string, prefix: string): string {
  if (!hasPrefix(pathname, prefix)) {
    return pathname;
  }
  const rest = pathname.slice(prefix.length);
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/**
 * The path Next.js's router matches a rule it marks `internal` against, in an application with
 * `i18n` (`handleRoute`): the path it routes, with the default locale taken out again. `/about/`
 * and `/en-US/about/` are both `/about/`, and the root is the root.
 */
export function internalPathname(config: Config, i18n: RoutingI18n, url: URL): string {
  return routedPathsUnder(config, defaultLocaleAt(i18n, url), url.pathname).internal;
}

/**
 * Next.js's own trailing-slash redirect for a request to an application with `i18n`, matched where
 * its router matches it.
 *
 * `@next/routing` matches every rule against the path it routes, which has the default locale put
 * in front of it — the root's own slash kept behind the locale (16.3.6, and 16.4.0-canary.41 the
 * same). The redirect `next build` writes for a path ending in a slash then sent `/`, as
 * `/en-US/`, to `/en-US`: every visit to the home page was a redirect first. And it sent `/about/`
 * to `/en-US/about`, where Next.js sends it to `/about`. Next.js matches the rules it writes itself
 * with the default locale taken out (`internalPathname`), so they are left out of what
 * `@next/routing` is handed (`routingTables`) and matched here first, as Next.js matches them ahead
 * of everything but the header rules, whose headers a redirect does not carry.
 */
export async function internalRedirect(
  store: Store,
  url: URL,
  headers: Headers,
): Promise<Response | undefined> {
  const { routing, config, buildId } = store.manifest;
  const { i18n } = config;
  if (i18n === null || i18n === undefined) {
    return undefined;
  }
  const internal = routing.beforeMiddleware.filter((route) => isInternal(route));
  if (internal.length === 0) {
    return undefined;
  }
  const pathname = internalPathname(config, routingI18n(i18n), url);
  const routed = await resolveWithCookies({
    url: new URL(`${pathname}${url.search}`, url),
    buildId,
    basePath: config.basePath,
    requestBody: new ReadableStream(),
    headers,
    pathnames: [],
    routes: {
      beforeMiddleware: routingRoutes(internal),
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    invokeMiddleware: () => Promise.resolve({}),
  });
  const location = routed.resolvedHeaders?.get('location') ?? undefined;
  return location === undefined || routed.status === undefined
    ? undefined
    : redirectResponse(location, routed.status, undefined);
}

/**
 * Whether every parameter a dynamic route matched decodes. Next.js's route matcher decodes each
 * one (`shared/lib/router/utils/route-matcher.ts`) and its router answers a parameter that does
 * not decode with 400 (`DecodeError`, `server/lib/router-server.ts`). `@next/routing` hands them
 * over as they came, so a request for `/%2` rendered a `[slug]` page with a slug of `%2`.
 */
export function parametersDecode(matches: Readonly<Record<string, string>> | undefined): boolean {
  if (matches === undefined) {
    return true;
  }
  return Object.values(matches).every((value) => decodes(value));
}

/** The 400 a request whose parameters do not decode is answered with (`parametersDecode`). */
export function undecodedResponse(headers: Headers | undefined): Response {
  return withRoutingHeaders(
    new Response('Bad Request', {
      status: HTTP_BAD_REQUEST,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    }),
    headers,
  );
}

function decodes(value: string): boolean {
  try {
    decodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where Next.js sends a request whose path repeats a slash, before any routing: to the same URL
 * with each run of slashes made one, with a 308 (`normalizeRepeatedSlashes`, at the top of
 * `server/lib/router-utils/resolve-routes.ts`). The backslashes it makes slashes of too are slashes
 * by now, as the URL parser reads them. `@next/routing` takes the path as it came, so a `//`
 * matched no rule and no page, and the edge, which leaves such a path to this, got a 404 back.
 */
export function withoutRepeatedSlashes(url: URL): string | undefined {
  if (!url.pathname.includes('//')) {
    return undefined;
  }
  return `${url.pathname.replaceAll(/\/{2,}/gu, '/')}${url.search}`;
}

/**
 * What the usual path answers a request with before it routes it (`handleFull`): a path that repeats
 * a slash, redirected to the path without (`withoutRepeatedSlashes`); then a redirect Next.js's
 * router makes ahead of the rules it was handed (`internalRedirect`) — an `i18n` application's
 * trailing slash, which `routingTables` leaves out of what `@next/routing` is handed for this.
 */
export async function redirectedBeforeRouting(
  store: Store,
  url: URL,
  headers: Headers,
): Promise<Response | undefined> {
  const collapsed = withoutRepeatedSlashes(url);
  if (collapsed !== undefined) {
    return redirectResponse(collapsed, HTTP_PERMANENT_REDIRECT, undefined);
  }
  return internalRedirect(store, url, headers);
}

/** `pathname` with `prefix` taken off its front, when it is there. */
function withoutPathPrefix(pathname: string, prefix: string | undefined): string {
  return prefix !== undefined &&
    prefix !== '' &&
    (pathname === prefix || pathname.startsWith(`${prefix}/`))
    ? pathname.slice(prefix.length)
    : pathname;
}

/**
 * Whether Next.js answers a miss for this request in plain text rather than with the not-found
 * page (`server/lib/router-server.ts`): a file under `_next/static`, which no page stands in for —
 * behind the asset prefix, which Next.js's own rewrite takes off the path as the request spelled
 * it, base path and all, or else behind the base path — and a read by something that could not
 * show a page if it got one — an image, a script, a font (`isNonHtmlSecFetchDest`).
 */
export function missesInPlainText(
  request: Request,
  at: URL,
  config: { readonly basePath: string; readonly assetPrefix?: string | undefined },
): boolean {
  const unprefixed = withoutPathPrefix(at.pathname, config.assetPrefix);
  const file =
    unprefixed === at.pathname ? withoutPathPrefix(at.pathname, config.basePath) : unprefixed;
  if (file.startsWith(STATIC_ASSETS_PREFIX)) {
    return true;
  }
  const destination = request.headers.get('sec-fetch-dest');
  return (
    (request.method === 'GET' || request.method === 'HEAD') &&
    destination !== null &&
    SUBRESOURCE_DESTINATIONS.has(destination)
  );
}

function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/**
 * The pathnames the router resolves by name for a request: the store's, each with its escaped
 * spellings (`namesWithSpellings`), and the request's own spelling of one of them escaped
 * (`escapedNameOf`); a spelling resolves to the name it spells (`resolvedOf`). Next.js decodes the
 * values a dynamic route's pattern took off a path; `@next/routing` matches the names it is handed
 * as they are, so a member of a route built with `dynamicParams = false`, which resolves by its own
 * name alone, asked for escaped — `/sticks%20%26%20stones`, `/%E8%A8%98%E4%BA%8B` — answered 404
 * (`prerender-encoding`).
 */
export function pathnamesFor(store: Store, url: URL): string[] {
  const names = namesWithSpellings(store);
  return escapedNameOf(store, url.pathname) === undefined || names.includes(url.pathname)
    ? names
    : [...names, url.pathname];
}

/**
 * The route a rewrite landed on, where `@next/routing` let a dynamic route claim a page of the
 * build's own.
 *
 * After a `next.config` rewrite, Next.js's own router looks the rewritten path up in the filesystem
 * first, and only then among the dynamic routes. Before 16.5, `@next/routing` asked its dynamic
 * routes first (`checkDynamicRoutes` ahead of `matchesPathname`, in its `afterFiles` and `fallback`
 * phases), so a rewrite of `/rewrite-1` to `/ssr-page` was answered by `pages/[id].js`, which
 * matches `/ssr-page` as well. From 16.5 it looks the path up by name first (vercel/next.js#101934),
 * but by the names it is handed as they are: a path a rewrite spells as none of them — with a slash
 * at its end, or in hex of mixed case, which the runtime spells no name in (`namesWithSpellings`) —
 * still lands on a dynamic route that matches it. A path that asks for a page of its own
 * (`escapedNameOf`) — an entrypoint, or a file the build wrote for a page — is that page, and the
 * parameters the dynamic route wrote into the query are no parameters of it.
 */
export function landedRoute(
  store: Store,
  route: string,
  target: NonNullable<ResolveRoutesResult['invocationTarget']>,
): {
  readonly route: string;
  readonly target: NonNullable<ResolveRoutesResult['invocationTarget']>;
} {
  // By the name the build gave it: a rewrite's destination may spell it escaped (`/hello%20world`).
  const spelled = withoutTrailingSlash(target.pathname);
  const page = escapedNameOf(store, spelled) ?? spelled;
  if (
    !namesClass(store, route) ||
    namesClass(store, page) ||
    (entrypointKindOf(store, page) === undefined && !store.staticFiles.has(page))
  ) {
    return { route, target };
  }
  const query = Object.fromEntries(
    Object.entries(target.query).filter(([key]) => !isRouteParameterKey(key)),
  );
  return { route: page, target: { ...target, query } };
}

/**
 * The URL a route's handler is handed: the one routing ended on, unless the request was rewritten
 * to a route that runs code. Each such handler reads the URL the client asked for, as a platform
 * that rewrites ahead of it hands it over: a page of the Pages Router its `asPath` and `req.url`,
 * an App Router page the URL it renders as its own — what `usePathname` says, and the router's
 * canonical URL (`renderToHTMLOrFlight`) — and a route handler its request's. Handed the
 * destination, a page showed the rewrite's target where Next.js shows its source (`app-dir/hooks`,
 * "should have the canonical url pathname on rewrite"). What the build keeps the route's output
 * under is named off the route itself either way (`resolvedPathname`, in `RouteModule.prepare`).
 *
 * A `next.config` rewrite a handler on the Node.js runtime applies again itself, to that URL
 * (`handleRewrites`, in `RouteModule.prepare`), so it is handed that URL as it came — with the
 * route's parameters after it (`withRouteParameters`). A middleware's it cannot, so the path asked
 * for comes with the query routing ended on: what the middleware added, and the route's
 * parameters, which the handler takes from the query and leaves out of `req.url` (`nxtP…`,
 * `normalizeCdnUrl`) — "deployed proxies include query values added while resolving rewrites in
 * the URL passed to the function" (`middleware-rewrites`). A route handler or an API route on the
 * edge runtime applies no rewrite, and Next.js's own server hands it the query routing ended on
 * (`runEdgeFunction`): told only what the client asked, one behind a rewrite that sets
 * `?role=viewer` was told whatever `role` the client had written instead. Nor does a handler of the
 * App Router in an application with `i18n`, which has no locale to read off a path and tries the
 * rewrites, written behind one, on the path without (`RouteModule.prepare` hands it no `i18n`). A
 * data request's URL is the build's to name (`servePagesData`).
 *
 * A member of a route the build closed resolves by its own name, which names no entrypoint: the
 * route it was built from does, and that is the page whose handler is asked.
 */
type Target = NonNullable<ResolveRoutesResult['invocationTarget']> & { separated?: true };

function handlerUrl(
  store: Store,
  { route, entrypoint }: { route: string; entrypoint: Entrypoint | undefined },
  target: Target,
  asked: Asked,
): string {
  // A catch-all with an escaped slash is handed over as metadata, preserving its segment
  // boundaries. A prefixed query would override those arrays after decoding and splitting them
  // (RouteModule.prepare), so no route parameter is duplicated there for this render. Nor is one
  // of a path with a value spelled as its own placeholder, which the handler reads off the path or
  // the metadata: Next.js takes the query's for parameters left unresolved, and puts each over the
  // value it has — a catch-all's string over its array, whose page then failed to `join` it.
  const targetQuery =
    target.separated === true
      ? Object.fromEntries(
          Object.entries(target.query).filter(([key]) => key === 'nxtP' || !key.startsWith('nxtP')),
        )
      : target.query;
  const { url } = asked;
  const { basePath, i18n } = store.manifest.config;
  if (
    entrypoint === undefined ||
    url.pathname === target.pathname ||
    isPagesDataRequestPath(basePath, url.pathname)
  ) {
    return `${target.pathname}${queryString(handlerQuery(targetQuery, entrypoint?.runtime))}`;
  }
  const { kind, runtime } = entrypoint;
  const query = handlerQuery(
    target.separated === true
      ? targetQuery
      : routeQuery(store, route, target, withoutTrailingSlash(target.pathname)),
    runtime,
  );
  const app = kind === 'app-page' || kind === 'app-route';
  if (asked.rewrite !== undefined) {
    const pathname = app ? url.pathname : inLocaleOf(store, url.pathname, target.pathname);
    return `${pathname}${queryString(query)}`;
  }
  const appliesNone =
    (runtime === 'edge' && (kind === 'app-route' || kind === 'pages-api')) ||
    (app && i18n !== null && i18n !== undefined);
  return appliesNone
    ? `${url.pathname}${queryString(query)}`
    : `${url.pathname}${withRouteParameters(url.search, query)}`;
}

/**
 * The path asked for, in the locale a middleware rewrote it to. A handler of the Pages Router reads
 * the locale off the path it is handed (`RouteModule.prepare`), and a rewrite into another one —
 * `url.locale = 'es'` — rendered in the locale the client asked in (`middleware-rewrites`, "should
 * allow to rewrite to a different locale").
 */
function inLocaleOf(store: Store, asked: string, target: string): string {
  const { i18n, basePath } = store.manifest.config;
  if (i18n === null || i18n === undefined) {
    return asked;
  }
  const bare = (pathname: string): string =>
    basePath === '' ? pathname : withoutPrefix(pathname, basePath);
  const { detectedLocale } = normalizeLocalePath(bare(target), i18n.locales);
  if (detectedLocale === undefined) {
    return asked;
  }
  const rest = normalizeLocalePath(bare(asked), i18n.locales).pathname;
  return `${basePath}/${detectedLocale}${rest === '/' ? '' : rest}`;
}

/** The URL a request was asked by, and the one a middleware rewrote it to, if it did. */
export interface Asked {
  readonly url: URL;
  readonly rewrite: URL | undefined;
}

/**
 * What a request was asked by (`Asked`). The Function's own middleware says where it rewrote the
 * request as it runs (`rewrite`); one the edge ran has sent the request on to where it rewrote it,
 * with the URL the client asked for beside it (`x-arkor-original-url`, which is `initURL`).
 */
export function askedOf(
  request: Request,
  initURL: string,
  url: URL,
  rewrite: URL | undefined,
): Asked {
  if (rewrite !== undefined || !request.headers.has(ORIGINAL_URL_HEADER)) {
    return { url, rewrite };
  }
  return { url: new URL(initURL), rewrite: url };
}

function separateParameters(
  store: Store,
  entry: Entrypoint | undefined,
  pathname: string,
  query: Readonly<Record<string, unknown>>,
): RenderParameters | undefined {
  if (entry === undefined) return undefined;
  const collision = conflictingParameters(store, entry, pathname, query);
  if (collision !== undefined) return collision;
  const params = appRouteParameters(store, entry.pathname, pathname);
  return params === undefined ? undefined : { params, query: renderQuery(query) };
}

/**
 * What routing resolved, as the build filed it. A page resolved under its spelling with a trailing
 * slash is that page. Whatever it resolved to, the URL is looked up without a trailing slash, as
 * Next.js names what it builds and keeps (`removeTrailingSlash`, in `RouteModule.prepare`): a
 * member of a dynamic route asked for as `/en/legacy/` is the build's `/en/legacy`, its shell and
 * its generations. One asked for escaped is looked up by the name its prerender was given
 * (`prerenderedName`). The handler is still handed the URL as it was asked for.
 */
export function resolvedOf(
  store: Store,
  route: string,
  target: NonNullable<ResolveRoutesResult['invocationTarget']>,
  asked: Asked,
): Resolved {
  // Unescaped before the slash is taken off: an escaped spelling of a page kept behind a trailing
  // slash (`/about%20us/`) is that slash spelling (`/about us/`) first.
  const unescaped = escapedNameOf(store, route) ?? route;
  const page = store.slashSpellings.get(unescaped) ?? unescaped;
  const requestPathname = withoutTrailingSlash(target.pathname);
  if (hasGoRuntime && store.goRoutes?.has(page) === true) {
    // A Go handler receives the final destination; it cannot reapply a Next.js rewrite.
    return {
      route: page,
      pathname: requestPathname,
      url: `${target.pathname}${queryString(renderQuery(target.query))}`,
    };
  }
  const entry = answeringEntrypoint(store, page);
  const separate = separateParameters(store, entry, requestPathname, target.query);
  const pathname = prerenderedName(store, page, requestPathname);
  // runEdgeFunction puts matched parameters over the query in the URL itself. Edge SSR
  // prepares a new WebNextRequest from that URL, including one key per catch-all segment.
  if (separate !== undefined && entry?.runtime === 'edge') {
    return { route: page, pathname, url: `${asked.url.pathname}${queryString(separate.query)}` };
  }
  const params = separate?.params;
  const spelled =
    params === undefined ? spelledParameters(store, page, requestPathname) : undefined;
  const picked = params ?? spelled;
  const unresolved = readsAsUnresolved(store, page, pathname, picked);
  const url = handlerUrl(
    store,
    { route: page, entrypoint: entry },
    picked === undefined ? target : { ...target, separated: true },
    asked,
  );
  // A handler reads its parameters off the path it is handed, which behind a rewrite is the one the
  // client asked for, and holds none of them.
  const holdsThem = url.split('?', 1)[0] === target.pathname;
  return {
    route: page,
    pathname,
    url,
    ...(separate !== undefined && {
      parameters: unresolved ? { ...separate, params: resolvedParams(separate.params) } : separate,
    }),
    ...(spelled !== undefined && {
      parameters: {
        params: unresolved ? resolvedParams(spelled) : spelled,
        query: renderQuery(target.query),
        ...(!unresolved && holdsThem && isReadOffPath(spelled) && { resumeOnly: true }),
      },
    }),
  };
}
