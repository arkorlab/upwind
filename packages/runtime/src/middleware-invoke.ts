import {
  type MiddlewareResult,
  type ResolveRoutesResult,
  responseToMiddlewareResult,
} from '@next/routing';
import {
  matcherLocalesOfConfig,
  MIDDLEWARE_SET_COOKIE_HEADER,
  middlewareApplies,
  onLoopbackOrigin,
} from '@stayingupwind/core/paas';
import {
  PLATFORM_HEADER_PREFIX,
  REDIRECT_STATUSES,
  redirectAnswer,
} from '@stayingupwind/core/request';

import { dataPagePathOf } from './data-locale.ts';
import { middlewareHandler } from './entries.ts';
import { dropRouteParameterKeys, hasBody } from './incoming.ts';
import { claimedAhead, type RoutedWith } from './redirects-ahead.ts';
import { withHeadersChanged } from './reframe.ts';
import { type MiddlewareInvoker, routedHeaders } from './routing.ts';
import type { HandleInput, RoutedInput } from './serve.ts';
import { deploymentConfig, type Store } from './store.ts';

/**
 * Running the application's middleware: on its own, when the edge asks for that alone, and for the
 * router, as a phase of routing a request.
 */

export const MIDDLEWARE_ENTRY_ID = '/_middleware';
const HTTP_OK = 200;
/** What a Pages Router data URL ends in. */
const DATA_SUFFIX = '.json';
const REWRITE_HEADER = 'x-middleware-rewrite';
/** What a middleware that lets the request continue answers with (`NextResponse.next`). */
const NEXT_HEADER = 'x-middleware-next';
/**
 * What the invoker tells the router the middleware answered itself with: a rewrite to another
 * origin, which ends routing at once with what it collected ahead of the middleware
 * (`externalRewrite`, `resolvedHeaders`), where `bodySent` ends it with nothing at all. An origin no
 * request has (`null`), so it is never the request's own. Taken back before routing goes on
 * (`answeredItself`), and never sent anywhere.
 */
const ANSWERED = 'urn:upwind:middleware-answered';
const SET_COOKIE = 'set-cookie';
const REDIRECTION = 300;
const CLIENT_ERROR = 400;

/** The router's terminal Location path still carries transport fields. */
function terminalLocationResponse(response: Response): Response {
  return withHeadersChanged(response, (headers) => {
    const transport = [...headers.keys()].filter((name) => name.startsWith('x-middleware-'));
    for (const name of transport) headers.delete(name);
  });
}

/**
 * A middleware's own answer without the copy of its cookies Next.js's router reads
 * (`x-middleware-set-cookie`), which a page's script could read where `Set-Cookie` hides an
 * `HttpOnly` one: `next start` takes it off every answer it sends (`sendResponse`). Copied only where
 * it is there.
 */
function withoutCookieCopy(response: Response): Response {
  if (!response.headers.has(MIDDLEWARE_SET_COOKIE_HEADER)) return response;
  return withHeadersChanged(response, (headers) => {
    headers.delete(MIDDLEWARE_SET_COOKIE_HEADER);
  });
}

/**
 * What routing collected ahead of the middleware that an answer of the middleware's own goes out
 * under: the headers of `next.config` the router laid as it matched its rules, on the URL it matched
 * them at and with the values it filled in. Not the platform's marks, nor the `Location` and
 * `Refresh` of a redirect the router held when the middleware answered in its place (its `status`):
 * the middleware's answer is no redirect of the rule's. `undefined` where nothing is left.
 */
function collectedAhead(routed: ResolveRoutesResult): Headers | undefined {
  const { resolvedHeaders, status } = routed;
  if (resolvedHeaders === undefined) {
    return undefined;
  }
  const held = status !== undefined && status >= REDIRECTION && status < CLIENT_ERROR;
  const collected = new Headers(resolvedHeaders);
  for (const name of resolvedHeaders.keys()) {
    if (
      name.startsWith(PLATFORM_HEADER_PREFIX) ||
      (held && (name === 'location' || name === 'refresh'))
    ) {
      collected.delete(name);
    }
  }
  return [...collected.keys()].length === 0 ? undefined : collected;
}

/**
 * The middleware's own answer (`MiddlewareTrace.response`), under what routing collected ahead of the
 * middleware (`collectedAhead`), as Next.js's router sends it: it collects the header rules of
 * `next.config` before it runs the middleware, and an answer the middleware gives itself goes out
 * with them, its own headers over a rule's of the same name (`resolve-routes.ts`). A rule's cookies
 * go out ahead of the middleware's own, as the edge lays them (`layConfiguredUnder`). `@next/routing`
 * hands back nothing it collected with `bodySent`, so the invoker ends routing otherwise (`ANSWERED`),
 * and what it ends with is taken back here: the routing is the middleware's answer
 * (`middlewareResponded`), and nothing else of it goes on.
 */
export function answeredItself(
  trace: MiddlewareTrace,
  routed: ResolveRoutesResult,
): ResolveRoutesResult {
  const { response } = trace;
  const collected = collectedAhead(routed);
  if (response !== undefined && collected !== undefined) {
    trace.response = withHeadersChanged(response, (headers) => {
      layCollectedUnder(headers, collected);
    });
  }
  return { middlewareResponded: true };
}

/** `collected` under `headers`: theirs over its, its cookies ahead of theirs. */
function layCollectedUnder(headers: Headers, collected: Headers): void {
  for (const [name, value] of collected) {
    if (name !== SET_COOKIE && !headers.has(name)) headers.set(name, value);
  }
  const ruled = collected.getSetCookie();
  if (ruled.length === 0) {
    return;
  }
  const own = headers.getSetCookie();
  headers.delete(SET_COOKIE);
  for (const cookie of ruled) headers.append(SET_COOKIE, cookie);
  for (const cookie of own) headers.append(SET_COOKIE, cookie);
}

export async function runMiddleware(
  input: HandleInput,
  request: Request,
): Promise<Response | undefined> {
  const handler = await middlewareHandler(input, MIDDLEWARE_ENTRY_ID);
  if (handler === undefined) {
    return undefined;
  }
  return handler(request, {
    waitUntil: input.waitUntil,
    requestMeta: { relativeProjectDir: '.' },
  });
}

/** What the middleware left behind that the router does not hand back. */
export interface MiddlewareTrace {
  /** Whether the middleware ran for this request, and so may still read its side of the body. */
  invoked: boolean;
  /** A whole response the middleware sent, to answer with as it is. */
  response: Response | undefined;
  /** The request headers as the middleware rewrote them, for whoever handles the request. */
  requestHeaders: Headers | undefined;
  /** Where the middleware rewrote the request to, when it did: what a route that matched nothing was asked at. */
  rewrite: URL | undefined;
  /** The status the middleware gave next or an internal rewrite, where it differed from 200. */
  status: number | undefined;
  /**
   * What the middleware set on its answer, where it let the request on: routing merges it with the
   * rules' headers, and a host answering a file by the edge's rules reads it apart.
   */
  responseHeaders: Headers | undefined;
  /**
   * Whether the middleware said where to send the client: a redirect, or a `Location` among the
   * headers it let the request on with. The `Location` routing then answers with may be its.
   */
  located: boolean;
}

/** The page a data request names, as its URL writes it (`en/about`); `undefined` for any other. */
function dataPageNamed(url: URL, store: Store): string | undefined {
  const { config, buildId } = store.manifest;
  const prefix = `${config.basePath}/_next/data/${buildId}/`;
  const { pathname } = url;
  return pathname.startsWith(prefix) && pathname.endsWith(DATA_SUFFIX)
    ? pathname.slice(prefix.length, -DATA_SUFFIX.length)
    : undefined;
}

/** The path a page is asked for at, with the trailing slash the application keeps its pages under. */
function pathnameOfPage(page: string, store: Store): string {
  const { basePath, skipProxyUrlNormalize, trailingSlash } = store.manifest.config;
  const pathname = page === '/' ? basePath || '/' : `${basePath}${page}`;
  // As Next.js's router adds it to the page a data request names (`maybeAddTrailingSlash`).
  return trailingSlash && skipProxyUrlNormalize !== true && !pathname.endsWith('/')
    ? `${pathname}/`
    : pathname;
}

/**
 * The paths the middleware's matchers are tried on for a request at `url`: its own, or, for a data
 * request, the page's it names. Next.js reads that page's name without the `index/` it may begin
 * with (`dataPagePathOf`), and the router that goes on to route the request reads it with: the
 * middleware runs for either.
 */
function matchedPaths(url: URL, store: Store): readonly string[] {
  const named = dataPageNamed(url, store);
  return named === undefined
    ? [url.pathname]
    : [dataPagePathOf(named), `/${named}`].map((page) => pathnameOfPage(page, store));
}

/**
 * Whether the middleware covers the request routing is about to hand it at `handed`, read as the
 * edge reads it (`middlewareApplies`): on the URL it came at, since routing has a default locale in
 * front of the path by then; and on `handed` itself, where a rule ahead of the middleware moved the
 * request. `@next/routing` would judge the matchers on that one alone, with case ignored, and pass
 * the middleware over for each request that reading does not cover.
 */
function coveredBy(store: Store, at: RoutedAt, handed: URL, headers: Headers): boolean {
  const { config, routing } = store.manifest;
  const locales = matcherLocalesOfConfig(config);
  const covers = (pathname: string): boolean => {
    let url = handed;
    if (pathname !== handed.pathname) {
      url = new URL(handed);
      url.pathname = pathname;
    }
    return middlewareApplies(routing.middlewareMatchers, url, headers, locales);
  };
  const came = matchedPaths(at.localized?.asked ?? at.url, store);
  return (
    came.some((pathname) => covers(pathname)) ||
    matchedPaths(handed, store).some((pathname) => !came.includes(pathname) && covers(pathname))
  );
}

/**
 * The URL a middleware is handed: for a data request, the page it is for, read as routing reads it
 * (`dataPagePathOf`): `index/about.json` is `/about`'s.
 *
 * Next.js hands a middleware the page a `_next/data` request asks for, with the query, and the
 * request's `x-nextjs-data` says what it is (`runMiddleware`, `server/next-server.ts`); only
 * `skipProxyUrlNormalize` hands it the URL as it came. `@next/routing` hands it the data URL. The
 * middleware's adapter writes `x-nextjs-rewrite` and `x-nextjs-redirect` in the form of the URL it
 * was handed, so a redirect of `/_next/data/<id>/es/old-home.json` came back as the data URL of
 * `/es/new-home` where the client's router is answered with the page (`server/web/adapter.ts`).
 */
function middlewareUrl(url: URL, store: Store): URL {
  const { skipProxyUrlNormalize } = store.manifest.config;
  const named = skipProxyUrlNormalize === true ? undefined : dataPageNamed(url, store);
  if (named === undefined) {
    return url;
  }
  const normalized = new URL(url);
  normalized.pathname = pathnameOfPage(dataPagePathOf(named), store);
  return normalized;
}

/**
 * A request routed under the default locale it did not name (`handedToRouter`): the URL it was
 * routed at, and the URL it came at.
 */
export interface LocalizedRequest {
  readonly routed: URL;
  readonly asked: URL;
}

/**
 * The URL a middleware is handed for `url`, the one routing invokes it at: a request routed under
 * the default locale it did not name is handed as it came. For a data request that is what Next.js
 * hands it (`initURL`, where `skipProxyUrlNormalize` hands the URL as it came) — the locale is the
 * route's, put in front of it for matching alone (`middleware_next_data`). Handed the routed URL, a
 * middleware that rewrites by the path it is handed sent the request to a path with the locale in
 * it (`skip-trailing-slash-redirect`). For a page's Next.js puts the locale in front, and the
 * middleware's `NextURL` takes it off again: handed as it came, a middleware without one reads the
 * same path here as where the edge runs it.
 */
function asked(url: URL, localized: LocalizedRequest | undefined): URL {
  if (url.pathname !== localized?.routed.pathname) {
    return url;
  }
  const original = new URL(url);
  original.pathname = localized.asked.pathname;
  return original;
}

/**
 * A rewrite to the same loopback server spelled another way, kept on the request's own origin, as
 * Next.js's router keeps it (`onLoopbackOrigin`): `@next/routing` compares the `localhost` a
 * middleware's `NextURL` spells with the `127.0.0.1` a request came in on, and proxied the rewrite
 * back to the same server by name. Said to the client as that router says it, relative to the
 * request — but for a path that begins `//`, which a reader would take for another host's
 * (greptile): that one is said whole. Nothing is asked of a rewrite on the request's own origin.
 */
function keptOnLoopback(result: MiddlewareResult, url: URL): void {
  const { rewrite } = result;
  if (rewrite === undefined || rewrite.origin === url.origin) {
    return;
  }
  const own = onLoopbackOrigin(rewrite, url);
  if (own === undefined) {
    return;
  }
  result.rewrite = own;
  const relative = `${own.pathname}${own.search}${own.hash}`;
  result.responseHeaders?.set(REWRITE_HEADER, relative.startsWith('//') ? own.href : relative);
}

/**
 * The middleware's rewrite as routing goes on with it: on the server the request was asked of
 * (`keptOnLoopback`), and with none of a route's parameters in its query, as none is left in the one
 * the edge sends a request its middleware rewrote on by. Whoever follows the request is told of it.
 */
function settleRewrite(
  result: MiddlewareResult,
  url: URL,
  { rewrittenTo }: Pick<RoutedAt, 'rewrittenTo'>,
): void {
  keptOnLoopback(result, url);
  if (result.rewrite?.origin === url.origin) {
    dropRouteParameterKeys(result.rewrite);
    rewrittenTo?.(result.rewrite);
  }
}

/** What routing was handed for the request it may invoke the middleware for (`middlewareInvoker`). */
export interface RoutedAt extends RoutedWith {
  /** A request routed under the default locale it did not name. */
  readonly localized?: LocalizedRequest | undefined;
  /**
   * Told where on its own origin the middleware rewrote the request to, before routing goes on from
   * there: it may put a locale in front of the path, as Next.js does (`rewriteReading`).
   */
  readonly rewrittenTo?: ((to: URL) => void) | undefined;
}

/**
 * Run the middleware for the router and keep what it decided.
 *
 * `resolveRoutes` returns the response headers routing collected (a middleware's cookies among
 * them) but not the request headers a middleware overrode: those are read off the object the
 * middleware result was applied to, which the router hands in and never hands back.
 *
 * Invoked for every request, as the router is handed no matchers (`routingTables`): one the
 * middleware does not cover (`coveredBy`) goes on as if there were none. Nor is it run for a request
 * routing answers with a redirect ahead of the middleware (`claimedAhead`), which Next.js answers
 * before the middleware runs: the router is told the middleware decided nothing, and answers the
 * redirect it holds. An answer the middleware gives itself ends routing with what it collected ahead
 * of the middleware (`ANSWERED`, `answeredItself`).
 */
export function middlewareInvoker(
  input: RoutedInput,
  store: Store,
  trace: MiddlewareTrace,
  at: RoutedAt,
): MiddlewareInvoker {
  const { localized } = at;
  return async (ctx) => {
    if (
      !coveredBy(store, at, ctx.url, ctx.headers) ||
      (await claimedAhead(store, at, ctx.url, ctx.headers))
    ) {
      return {};
    }
    trace.invoked = true;
    const handed = middlewareUrl(asked(ctx.url, localized), store);
    const response = await runMiddleware(
      input,
      new Request(handed, {
        method: input.request.method,
        headers: ctx.headers,
        ...(typeof __UPWIND_GO_PROXY__ !== 'undefined' &&
          __UPWIND_GO_PROXY__ && { signal: input.request.signal }),
        ...(hasBody(input.request.method) && { body: ctx.requestBody, duplex: 'half' }),
      }),
    );
    if (response === undefined) {
      return {};
    }
    const location = response.headers.get('location');
    const terminalLocation =
      location !== null && location !== '' && !REDIRECT_STATUSES.has(response.status);
    const result = responseToMiddlewareResult(response, ctx.headers, ctx.url);
    settleRewrite(result, ctx.url, at);
    // The routing helper passes a non-redirect Location through but leaves bodySent unset.
    // Next.js finishes with that response's body and status (resolve-routes.ts), before a
    // same-origin rewrite or next can continue. An external rewrite still takes precedence.
    if (
      terminalLocation &&
      result.redirect === undefined &&
      (result.rewrite === undefined || result.rewrite.origin === ctx.url.origin)
    ) {
      trace.response = terminalLocationResponse(response);
    } else if (result.bodySent === true) {
      trace.response = withoutCookieCopy(response);
    }
    if (trace.response !== undefined) {
      return { rewrite: new URL(ANSWERED) };
    }
    trace.requestHeaders = result.requestHeaders;
    trace.responseHeaders = result.responseHeaders;
    trace.rewrite = result.rewrite;
    trace.located =
      result.redirect !== undefined || result.responseHeaders?.has('location') === true;
    // Next.js sets res.statusCode before letting the request continue, even with no rewrite.
    if (response.status !== HTTP_OK && result.redirect === undefined) {
      trace.status = response.status;
    }
    return result;
  };
}

/**
 * The middleware alone, run ahead of a shell the edge serves itself: its raw response, for the edge
 * to apply. It reads one thing of the manifest — the base path, which tells a data request apart
 * (`routedHeaders`) — and reads it without the store, which is built over every route, prerender
 * and file the deployment has: the middleware Function, whose first request that shell waits on,
 * carries only the head of the manifest (`deploymentConfig`).
 */
export async function answerMiddlewareOnly(input: RoutedInput): Promise<Response> {
  const { request } = input;
  const headers = routedHeaders(request, new URL(request.url), deploymentConfig().basePath);
  const response = await runMiddleware(input, new Request(request, { headers }));
  return response === undefined
    ? new Response(null, { status: HTTP_OK, headers: { [NEXT_HEADER]: '1' } })
    : answeredRedirect(response);
}

/**
 * A redirect the middleware answered with and brought no body of its own (`NextResponse.redirect`),
 * answered as Next.js's server answers it (`redirectAnswer`): its destination for a body, and on a
 * permanent redirect a `Refresh`. It is done here, where the middleware answered: past the Fetcher
 * the edge reaches this Function through, a body never given arrives as an empty stream, no longer
 * told apart from one given empty. Anything else the middleware answered is handed on as it is.
 */
function answeredRedirect(response: Response): Response {
  const location = response.headers.get('location');
  if (
    location === null ||
    response.body !== null ||
    !REDIRECT_STATUSES.has(response.status) ||
    response.headers.has(REWRITE_HEADER) ||
    response.headers.has(NEXT_HEADER)
  ) {
    return response;
  }
  return redirectAnswer(location, response.status, new Headers(response.headers));
}
