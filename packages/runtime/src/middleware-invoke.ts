import {
  type MiddlewareResult,
  type ResolveRoutesResult,
  responseToMiddlewareResult,
} from '@next/routing';
import {
  MIDDLEWARE_SET_COOKIE_HEADER,
  onLoopbackOrigin,
  routedTarget,
} from '@stayingupwind/core/paas';
import {
  PLATFORM_HEADER_PREFIX,
  REDIRECT_STATUSES,
  redirectAnswer,
  urlAt,
} from '@stayingupwind/core/request';

import { dataPageUrl, isDataRequest } from './data-locale.ts';
import { keepNonce } from './document-mark.ts';
import { middlewareHandler } from './entries.ts';
import { dropRouteParameterKeys, hasBody } from './incoming.ts';
import { claimedAhead, type RoutedWith } from './redirects-ahead.ts';
import { withHeadersChanged } from './reframe.ts';
import type { MiddlewareAsk } from './router-ask.ts';
import { type MiddlewareInvoker, routedHeaders } from './routing.ts';
import type { HandleInput, RoutedInput } from './serve.ts';
import { deploymentConfig, type Store } from './store.ts';
import { sentUnsized } from './upload-length.ts';

/**
 * Running the application's middleware: on its own, when the edge asks for that alone, and for the
 * router, as a phase of routing a request.
 */

export const MIDDLEWARE_ENTRY_ID = '/_middleware';
const HTTP_OK = 200;
const REWRITE_HEADER = 'x-middleware-rewrite';
/** What a middleware that lets the request continue answers with (`NextResponse.next`). */
const NEXT_HEADER = 'x-middleware-next';
/** What a header a middleware sets on the request it hands on is named with ahead of its name. */
const REQUEST_HEADER_PREFIX = 'x-middleware-request-';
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
 * What the middleware answered, without the headers it set to nothing. Next.js's router reads a
 * middleware's header only where it holds something (`if (value)`, in `resolve-routes.ts`): an empty
 * one leaves what a rule of `next.config` set, and what the client sent, and an empty rewrite or
 * redirect is none. The router the Function runs, and the edge, take an empty value for the value.
 * A header the middleware sets on the request it hands on may be empty, and stays. Copied only where
 * there is one to take off.
 */
function withoutEmptyHeaders(response: Response): Response {
  const empty: string[] = [];
  for (const [name, value] of response.headers) {
    if (value === '' && name !== SET_COOKIE && !name.startsWith(REQUEST_HEADER_PREFIX)) {
      empty.push(name);
    }
  }
  return empty.length === 0
    ? response
    : withHeadersChanged(response, (headers) => {
        for (const name of empty) headers.delete(name);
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
  const response = await handler(request, {
    waitUntil: input.waitUntil,
    requestMeta: { relativeProjectDir: '.' },
  });
  return withoutEmptyHeaders(response);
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
  /** The status the middleware gave its rewrite, where it gave one other than 200. */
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

/**
 * The URL a middleware is handed: for a data request, the page it is for, with the trailing slash the
 * application keeps its pages behind (`dataPageUrl`).
 *
 * Next.js hands a middleware the page a `_next/data` request asks for, with the query, and the
 * request's `x-nextjs-data` says what it is (`runMiddleware`, `server/next-server.ts`); only
 * `skipProxyUrlNormalize` hands it the URL as it came. `@next/routing` hands it the data URL. The
 * middleware's adapter writes `x-nextjs-rewrite` and `x-nextjs-redirect` in the form of the URL it
 * was handed, so a redirect of `/_next/data/<id>/es/old-home.json` came back as the data URL of
 * `/es/new-home` where the client's router is answered with the page (`server/web/adapter.ts`).
 */
function middlewareUrl(url: URL, { manifest }: Store): URL {
  return manifest.config.skipProxyUrlNormalize === true ? url : (dataPageUrl(manifest, url) ?? url);
}

/**
 * The URL a middleware is handed for `url`, the one routing invokes it at: a request routed behind
 * the default locale, which it did not name, is handed as it came, which is what Next.js hands it
 * (`initURL`, where `skipProxyUrlNormalize` hands the URL as it came) — the locale is the route's,
 * put in front of it for matching alone. Handed the routed URL, a middleware that rewrites by the
 * path it is handed sent the request to a path with the locale in it
 * (`skip-trailing-slash-redirect`).
 */
function asked(url: URL, ask: MiddlewareAsk | undefined): URL {
  return ask?.invokedAt === url.pathname ? urlAt(url, ask.asked.pathname) : url;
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
 * Where the middleware rewrote the request to on its own origin, read with no slash after the path
 * where the names the router is handed have none with it (`routedTarget`): routed with it, `/news/`
 * was no page, and answered 404 — nor was `/hello.txt/` the file it names, which is what a
 * middleware that clones the URL of a page kept behind a slash rewrites to. What the client is told
 * of the rewrite stays as said.
 *
 * With none in any application for a data request (`url`, as routing asks for it): the router writes
 * the name of the page's data after the path as it is (`denormalizeNextDataUrl`), and
 * `/_next/data/<id>/news/.json` is no page's. A page's props were a 404 wherever a middleware rewrote
 * to it in an application with `trailingSlash`, and the client's router showed the 404 page.
 */
function routedWithoutSlash(result: MiddlewareResult, url: URL, { manifest }: Store): void {
  const { skipTrailingSlashRedirect, trailingSlash } = manifest.config;
  const { rewrite } = result;
  if (rewrite?.origin === url.origin) {
    const either = trailingSlash || skipTrailingSlashRedirect;
    result.rewrite = routedTarget(rewrite, either && !isDataRequest(manifest, url));
  }
}

/**
 * What a Go Proxy is sent beyond what any middleware is handed. An app Function asks it over a
 * service binding, which ends an upload that broke off as it ends a whole one, and says nothing of
 * a client that has gone: the request is aborted for either. The length the client declared would
 * not tell the two apart, for the middleware's side of the body may end before it, at the limit
 * (`request-body.ts`).
 */
function sentToGoProxy(
  client: Request,
  upload: ReadableStream<Uint8Array> | undefined,
): RequestInit {
  if (upload === undefined) return { signal: client.signal };
  const { body, signal } = sentUnsized(upload);
  return { body, signal: signal ? AbortSignal.any([client.signal, signal]) : client.signal };
}

/** What routing was handed for the request it may invoke the middleware for (`middlewareInvoker`). */
export interface RoutedAt extends RoutedWith {
  /** How the middleware is asked, in an application with `i18n` (`routerAsk`). */
  readonly ask?: MiddlewareAsk | undefined;
}

/**
 * Run the middleware for the router and keep what it decided.
 *
 * `resolveRoutes` returns the response headers routing collected (a middleware's cookies among
 * them) but not the request headers a middleware overrode: those are read off the object the
 * middleware result was applied to, which the router hands in and never hands back.
 *
 * Not for a request routing answers with a redirect ahead of the middleware (`claimedAhead`), which
 * Next.js answers before the middleware runs: the router is told the middleware decided nothing, and
 * answers the redirect it holds. Asked only where the middleware's matchers cover the request, so a
 * request they do not cover is asked nothing more. An answer the middleware gives itself ends
 * routing with what it collected ahead of the middleware (`ANSWERED`, `answeredItself`).
 */
export function middlewareInvoker(
  input: RoutedInput,
  store: Store,
  trace: MiddlewareTrace,
  at: RoutedAt,
): MiddlewareInvoker {
  const { ask } = at;
  return async (ctx) => {
    if (await claimedAhead(store, at, ctx.url, ctx.headers)) {
      return {};
    }
    trace.invoked = true;
    const { method } = input.request;
    const handed = middlewareUrl(asked(ctx.url, ask), store);
    const upload = hasBody(method) ? ctx.requestBody : undefined;
    const response = await runMiddleware(
      input,
      new Request(handed, {
        method,
        headers: ctx.headers,
        ...(upload !== undefined && { body: upload, duplex: 'half' }),
        ...(typeof __UPWIND_GO_PROXY__ !== 'undefined' &&
          __UPWIND_GO_PROXY__ &&
          sentToGoProxy(input.request, upload)),
      }),
    );
    if (response === undefined) {
      return {};
    }
    const location = response.headers.get('location');
    const terminalLocation =
      location !== null && location !== '' && !REDIRECT_STATUSES.has(response.status);
    const result = responseToMiddlewareResult(response, ctx.headers, ctx.url);
    keepNonce(result.requestHeaders);
    keptOnLoopback(result, ctx.url);
    routedWithoutSlash(result, ctx.url, store);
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
    if (result.rewrite !== undefined) {
      if (result.rewrite.origin === ctx.url.origin) {
        // None of a route's parameters, as none is left in the URL the edge sends a request its own
        // middleware rewrote on by.
        dropRouteParameterKeys(result.rewrite);
      }
      result.rewrite = ask?.rewritten(result.rewrite) ?? result.rewrite;
    }
    keepDecision(trace, result, response.status);
    return result;
  };
}

/** Keep what a middleware decided for the router to go on by, which answered the request nothing itself. */
function keepDecision(trace: MiddlewareTrace, result: MiddlewareResult, status: number): void {
  trace.requestHeaders = result.requestHeaders;
  trace.responseHeaders = result.responseHeaders;
  trace.rewrite = result.rewrite;
  trace.located = result.redirect !== undefined || result.responseHeaders?.has('location') === true;
  if (status !== HTTP_OK && result.rewrite !== undefined) {
    trace.status = status;
  }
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
