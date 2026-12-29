import { normalizeLocalePath, type ResolveRoutesResult } from '@next/routing';
import { type EntrypointKind, isPagesDataRequestPath } from '@stayingupwind/core/bundle';
import { ORIGINAL_URL_HEADER } from '@stayingupwind/core/paas';
import { withoutPathPrefix, withPathPrefix } from '@stayingupwind/core/request';

import { routedAt, routingI18n } from './locale-paths.ts';
import { escapedNameOf, prerenderedName, withoutTrailingSlash } from './name-spellings.ts';
import type { Resolved } from './outputs.ts';
import { handlerQuery, renderQuery, sameQuery, withRouteParameters } from './render-query.ts';
import {
  appRouteParameters,
  isReadOffPath,
  landedParameters,
  namesParameter,
  readsAsUnresolved,
  resolvedParams,
  routeQuery,
  spelledParameters,
} from './route-parameters.ts';
import type { RenderParameters } from './serve.ts';
import { answeringEntrypoint, answeringKind, hasGoRuntime, type Store } from './store.ts';

/** What routing resolved a request to, and what the route's handler is handed of the request. */

type Target = NonNullable<ResolveRoutesResult['invocationTarget']>;

function queryString(query: Record<string, string | string[]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      params.append(key, item);
    }
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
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
 * The query a `next.config` rewrite came to is beside that URL, in the metadata a page is handed
 * (`rewrittenParameters`), and only the route's parameters are named after the URL's own
 * (`withRouteParameters`). A middleware's rewrite names its query in the URL itself, for all but an
 * App Router page: the path asked for comes with the query routing ended on, what the middleware
 * added and the route's parameters, which the handler takes from the query and leaves out of
 * `req.url` (`nxtP…`, `normalizeCdnUrl`) — "deployed proxies include query values added while
 * resolving rewrites in the URL passed to the function" (`middleware-rewrites`). So does a route
 * handler's or an API route's on the edge runtime for a rewrite of `next.config`, which Next.js's own
 * server hands the query routing ended on (`runEdgeFunction`): told only what the client asked, one
 * behind a rewrite that sets `?role=viewer` was told whatever `role` the client had written instead.
 * A data request's URL is the build's to name (`servePagesData`).
 *
 * A member of a route the build closed resolves by its own name, which names no entrypoint: the
 * route it was built from does, and that is the page whose handler is asked. `named` is whether the
 * URL is to name the route's parameters: a catch-all with an escaped slash is handed over as
 * metadata, preserving its segment boundaries, which a prefixed query would override after decoding
 * and splitting them (`RouteModule.prepare`). Nor is one named of a path with a value spelled as its
 * own placeholder, which the handler reads off the path or the metadata: Next.js takes the query's
 * for parameters left unresolved, and puts each over the value it has — a catch-all's string over its
 * array, whose page then failed to `join` it.
 */
function handlerUrl(
  store: Store,
  route: string,
  { target, asked, named }: { target: Target; asked: Asked; named: boolean },
): string {
  const { url } = asked;
  const entrypoint = answeringEntrypoint(store, route);
  if (entrypoint === undefined || isHandedTarget(store, target, url)) {
    const query = named
      ? handlerQuery(target.query, entrypoint?.runtime)
      : renderQuery(target.query);
    return `${target.pathname}${queryString(query)}`;
  }
  const { kind, runtime } = entrypoint;
  const query = named
    ? handlerQuery(routeQuery(store, route, target, withoutTrailingSlash(target.pathname)), runtime)
    : renderQuery(target.query);
  if (asked.rewrite !== undefined) {
    const pathname =
      kind === 'pages' ? inLocaleOf(store, url.pathname, target.pathname) : url.pathname;
    return `${pathname}${queryString(query)}`;
  }
  return runtime === 'edge' && (kind === 'app-route' || kind === 'pages-api')
    ? `${url.pathname}${queryString(query)}`
    : `${url.pathname}${withRouteParameters(url.search, query)}`;
}

/**
 * Whether a handler is handed the path routing ended on: of a request nothing rewrote, and of one for
 * a page's data. Its parameters are in it, where the path the client asked for holds none of them.
 */
function isHandedTarget(store: Store, target: Target, url: URL): boolean {
  return (
    url.pathname === target.pathname ||
    isPagesDataRequestPath(store.manifest.config.basePath, url.pathname)
  );
}

/**
 * Whether Next.js's handler comes to the query of a rewrite of `next.config` by itself: it applies the
 * rules to the URL it is handed (`handleRewrites`, in `RouteModule.prepare`). Not under a `basePath`,
 * which is off that URL by then and still on the rules; nor of a path that ends in a slash, or in an
 * application that keeps one, whose rules are not matched with it. An App Router page's does not in
 * an application with `i18n` either, whose rules expect a locale, nor where a key of the query has
 * the name of one of the page's parameters: it takes the key for the parameter, and out of the query
 * (`/post/[id]`, of a rewrite to `/post/:id?id=named`).
 */
function findsQueryItself(
  store: Store,
  route: string,
  { url: { pathname }, rewrite }: Asked,
  { query }: RenderParameters,
): boolean {
  const { basePath, i18n, trailingSlash } = store.manifest.config;
  if (
    rewrite !== undefined ||
    basePath !== '' ||
    trailingSlash ||
    (pathname !== '/' && pathname.endsWith('/'))
  ) {
    return false;
  }
  const isLocalized = i18n !== null && i18n !== undefined;
  return (
    answeringKind(store, route) !== 'app-page' ||
    !(isLocalized || namesParameter(store, route, query))
  );
}

/**
 * What a rewrite made of the request, for the page it led to: the query routing ended on — the
 * client's, with what the rewrite added — which the URL the page is handed as its own does not say
 * (`handlerUrl`). `undefined` where the request was not rewritten, or not to a page.
 *
 * Next.js's own server hands the query over so (`requestMeta.query`). Its handlers find it again
 * without in an application that sets none of what keeps the rules from them (`findsQueryItself`),
 * and are left to: they read a rule as the server does to the letter. In any other, a page's
 * `searchParams`, or a `getServerSideProps`'s `query`, held only what the client had asked with.
 *
 * An App Router page is handed the client's URL whole for a middleware's rewrite too: what it renders
 * `useSearchParams` with has to be what the browser reads off its own address, or the page fails to
 * hydrate. Its parameters come beside the query, where a query of the rewrite's by a parameter's name
 * is left as it is.
 */
function rewrittenParameters(
  store: Store,
  route: string,
  target: Target,
  asked: Asked,
): RenderParameters | undefined {
  const kind = answeringKind(store, route);
  const { url, rewrite } = asked;
  if (
    kind === undefined ||
    kind === 'app-route' ||
    (kind !== 'app-page' && rewrite !== undefined) ||
    isPagesDataRequestPath(store.manifest.config.basePath, url.pathname)
  ) {
    return undefined;
  }
  const query = renderQuery(target.query);
  if (routedPathname(store, kind, url) === target.pathname && sameQuery(url.searchParams, query)) {
    return undefined;
  }
  const pathname = withoutTrailingSlash(target.pathname);
  const params = kind === 'app-page' ? landedParameters(store, route, pathname) : undefined;
  if (params !== undefined) {
    return { params, query, rewritten: true };
  }
  // Next.js decodes a parameter named in this query as it does one in a URL's, whatever the runtime.
  const named = handlerQuery(routeQuery(store, route, target, pathname), undefined);
  return { query: named, rewritten: true };
}

/**
 * The path a route of one kind is routed by where nothing rewrites the request: the one asked for,
 * and for a page of the Pages Router in an application with `i18n`, that path behind its locale,
 * which the router leaves in front of no other route's (`handedToRouter`, in `locale-routes.ts`).
 */
function routedPathname(store: Store, kind: EntrypointKind, url: URL): string {
  const { i18n } = store.manifest.config;
  return kind !== 'pages' || i18n === null || i18n === undefined
    ? url.pathname
    : routedAt(store, routingI18n(i18n), url).url.pathname;
}

/**
 * The path asked for, in the locale a middleware rewrote it to. A page of the Pages Router reads the
 * locale off the path it is handed (`RouteModule.prepare`), and a rewrite into another one —
 * `url.locale = 'es'` — rendered in the locale the client asked in (`middleware-rewrites`, "should
 * allow to rewrite to a different locale").
 */
function inLocaleOf(store: Store, asked: string, target: string): string {
  const { i18n, basePath } = store.manifest.config;
  if (i18n === null || i18n === undefined) {
    return asked;
  }
  const bare = (pathname: string): string =>
    basePath === '' ? pathname : withoutPathPrefix(pathname, basePath);
  const { detectedLocale } = normalizeLocalePath(bare(target), i18n.locales);
  if (detectedLocale === undefined) {
    return asked;
  }
  const rest = normalizeLocalePath(bare(asked), i18n.locales).pathname;
  return withPathPrefix(`/${detectedLocale}${rest === '/' ? '' : rest}`, basePath);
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
  const pathname = prerenderedName(store, requestPathname);
  const said = renderParametersOf(store, page, target, asked);
  const parameters = withValuesEscaped(store, page, pathname, said);
  const apart = parameters?.resumeOnly === true ? undefined : parameters;
  // An App Router page handed its query and its parameters apart is handed the client's own URL.
  const url =
    apart !== undefined && answeringKind(store, page) === 'app-page'
      ? `${asked.url.pathname}${asked.url.search}`
      : handlerUrl(store, page, { target, asked, named: parameters?.params === undefined });
  return {
    route: page,
    pathname,
    url,
    ...(parameters !== undefined && { parameters }),
  };
}

/**
 * The parameters of the page at `pathname`, with a value spelled as its own placeholder escaped where
 * Next.js would read it as a parameter left unresolved (`readsAsUnresolved`): every render is then
 * handed them, and not a resume alone.
 */
function withValuesEscaped(
  store: Store,
  route: string,
  pathname: string,
  parameters: RenderParameters | undefined,
): RenderParameters | undefined {
  if (
    parameters?.params === undefined ||
    !readsAsUnresolved(store, route, pathname, parameters.params)
  ) {
    return parameters;
  }
  const { params, query, rewritten } = parameters;
  return { params: resolvedParams(params), query, ...(rewritten === true && { rewritten }) };
}

/**
 * The parameters and the query a render is handed apart from its URL, which cannot say them: a
 * catch-all's with a slash inside one of its values (`appRouteParameters`), what a rewrite came to
 * (`rewrittenParameters`), but for a page that is handed nothing else and finds it itself
 * (`findsQueryItself`), and a value spelled as its own placeholder (`spelledParameters`) — for a
 * resume alone, where the handler reads it off the path it is handed.
 */
function renderParametersOf(
  store: Store,
  route: string,
  target: Target,
  asked: Asked,
): RenderParameters | undefined {
  const pathname = withoutTrailingSlash(target.pathname);
  const query = renderQuery(target.query);
  const escaped = appRouteParameters(store, route, pathname);
  if (escaped !== undefined) {
    return { params: escaped, query };
  }
  const spelled = spelledParameters(store, route, pathname);
  const rewritten = rewrittenParameters(store, route, target, asked);
  if (
    rewritten !== undefined &&
    (spelled !== undefined || !findsQueryItself(store, route, asked, rewritten))
  ) {
    return spelled !== undefined && rewritten.params === undefined
      ? { params: spelled, query, rewritten: true }
      : rewritten;
  }
  if (spelled === undefined) {
    return undefined;
  }
  const isRead = isHandedTarget(store, target, asked.url) && isReadOffPath(spelled);
  return { params: spelled, query, ...(isRead && { resumeOnly: true }) };
}
