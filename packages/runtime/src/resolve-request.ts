import { type ResolveRoutesResult } from '@next/routing';
import { CACHE_OUTCOME_HEADER, MIDDLEWARE_SET_COOKIE_HEADER } from '@stayingupwind/core/paas';
import { NEXT_ACTION_HEADER } from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

import { afterBody } from './after-body.ts';
import { keptToTheirHosts } from './destination-hosts.ts';
import { outcomeOn } from './generations.ts';
import { edgeJudgedRedirects, edgeJudgesHeaderRules } from './incoming.ts';
import { answeredItself, middlewareInvoker, type MiddlewareTrace } from './middleware-invoke.ts';
import { namesClass } from './name-spellings.ts';
import { withLocationSettled } from './redirect-locations.ts';
import { withRequestQueryPassed, withRequestQuerySent } from './redirect-query.ts';
import { endedBody } from './request-body.ts';
import { askedOf } from './resolved.ts';
import { settleRewrites } from './rewritten-path.ts';
import { routerAsk } from './router-ask.ts';
import { resolveWithCookies, settleCookies } from './routing-cookies.ts';
import {
  giveWayToMiddleware,
  withRoutingHeaders,
  withRoutingHeadersOverProxied,
} from './routing-headers.ts';
import type { LeftOut } from './routing-tables.ts';
import {
  noteLaterHeaderRules,
  parametersDecode,
  redirectedBeforeRouting,
  redirectResponse,
  routedHeaders,
  undecodedResponse,
  withHeaderRulesLeft,
} from './routing.ts';
import { externalRewrite, type RoutedInput } from './serve.ts';
import type { Store } from './store.ts';
import { routingAnswer } from './unrouted.ts';

/**
 * A request routed as Next.js's router routes it, by the deployment's own tables: for the answer it
 * resolves to (`handle.ts`), and for what routing adds to an answer that came another way.
 */

/** What routing is asked about a request: where it is, the headers the router is handed, its body. */
export interface RoutingAsk extends LeftOut {
  readonly url: URL;
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array> | null | undefined;
  readonly trace: MiddlewareTrace;
}

/** A middleware's part in routing, before routing has run it: none yet. */
export function untraced(): MiddlewareTrace {
  return {
    invoked: false,
    response: undefined,
    requestHeaders: undefined,
    rewrite: undefined,
    status: undefined,
    responseHeaders: undefined,
    located: false,
  };
}

/** What Next.js marks a Server Action with that it sends on to the route the action is of. */
const FORWARDED_ACTION_HEADER = 'x-action-forwarded';

/**
 * Whether Next.js sent a Server Action on, from a page that does not have it: one a visitor still
 * holds of the page they came from (`createForwardedActionResponse`,
 * `server/app-render/action-handler.ts`). It is run where it is sent, and no page is rendered.
 */
function isForwardedAction({ method, headers }: Request): boolean {
  const isForwarded = (headers.get(FORWARDED_ACTION_HEADER) ?? '') !== '';
  return isForwarded && method === 'POST' && headers.has(NEXT_ACTION_HEADER);
}

/**
 * What routing came to, unless that is a dynamic route found by its own name (`namesClass`), with no
 * pattern of a route matching the request, which then came to nothing. The router is handed the name
 * of each template and class for a pattern to land on, and finds a path that spells one by it, as it
 * finds a page: `/closed/[slug]`, of a route with `dynamicParams = false`, whose pattern takes
 * nothing but a draft's request, rendered the page of the value `[slug]` where Next.js answers 404.
 *
 * But Next.js asks for a route by that name itself, to have an action of the route's run
 * (`isForwardedAction`): answered 404, the action failed on every page but its own
 * (`dynamic-params-request-modes`).
 */
function butForOwnName(
  store: Store,
  request: Request,
  routed: ResolveRoutesResult,
): ResolveRoutesResult {
  const { resolvedHeaders, resolvedPathname, routeMatches, status } = routed;
  if (
    resolvedPathname === undefined ||
    routeMatches !== undefined ||
    !namesClass(store, resolvedPathname) ||
    isForwardedAction(request)
  ) {
    return routed;
  }
  return {
    ...(resolvedHeaders !== undefined && { resolvedHeaders }),
    ...(status !== undefined && { status }),
  };
}

/**
 * A request routed as Next.js's router routes it, by this deployment's tables, and never to a host a
 * rule does not name (`keptToTheirHosts`, `withLocationSettled`); a rule's redirect, and its rewrite
 * to another origin, with the request's query passed through to it (`withRequestQueryPassed`,
 * `withRequestQuerySent`), and what is said of the rewrites it applied settled
 * (`settleRewrites`), and no page found by the name of a class of them (`butForOwnName`). Where the
 * middleware answered the request itself, its answer, under what routing collected ahead of it, is
 * all routing comes to (`answeredItself`).
 */
export async function routingOf(
  input: RoutedInput,
  store: Store,
  asked: RoutingAsk,
): Promise<ResolveRoutesResult> {
  const { skipHeaderRules, skipMiddleware, skipRedirects, trace } = asked;
  const { request, initURL } = input;
  const edge = askedOf(request, initURL, asked.url, undefined);
  const askedBy = edge.rewrite === undefined ? undefined : edge.url;
  const leftOut = { skipHeaderRules, skipMiddleware, skipRedirects };
  const ask = routerAsk(store, { url: asked.url, askedBy, headers: asked.headers, ...leftOut });
  const { url, i18n, routes } = ask.handed;
  // What a middleware the edge ran set, where the rules ahead of it are judged here all the same.
  const handed = skipHeaderRules ? null : asked.headers.get(MIDDLEWARE_SET_COOKIE_HEADER);
  const routed = await resolveWithCookies({
    ...ask.handed,
    requestBody: asked.body ?? endedBody(),
    headers: asked.headers,
    invokeMiddleware: middlewareInvoker(input, store, trace, { url, i18n, ask: ask.middleware }),
  });
  settleCookies(routed.resolvedHeaders);
  giveWayToMiddleware(routed.resolvedHeaders, handed);
  if (trace.response !== undefined) {
    return answeredItself(trace, routed);
  }
  const kept = queryPassed(keptToTheirHosts(ask.readBack(routed), routes, url), trace, url);
  settleRewrites(kept, asked.headers, {
    basePath: ask.handed.basePath,
    asked: askedOf(request, initURL, asked.url, trace.rewrite).url,
    from: url,
    rewrite: trace.rewrite,
  });
  return butForOwnName(store, request, kept);
}

/** What routing came to, with the request's query passed on where a rule sends the client or the request. */
function queryPassed(
  kept: ResolveRoutesResult,
  { rewrite, located }: MiddlewareTrace,
  url: URL,
): ResolveRoutesResult {
  return kept.externalRewrite === undefined
    ? withRequestQueryPassed(withLocationSettled(kept, located), url, located)
    : withRequestQuerySent(kept, url, rewrite);
}

/**
 * Where routing answers a request itself, in the order the usual path reads it (`routeAndServe`):
 * with an answer of its own — a redirect; a 400, for a parameter that does not decode — or by
 * sending it to another origin, which answers it (`externalRewrite`); or, where it found no route
 * for it (no pathname, or nothing to invoke), with a rule's status (`routingAnswer`). None where it
 * found no route and says nothing itself: the render stands, as the route the edge named was
 * regenerated, and the edge serves the requests after this one from that generation, which the
 * usual path's not-found would answer otherwise.
 */
function routingExitOf(routed: ResolveRoutesResult): Response | URL | undefined {
  const { redirect, resolvedHeaders } = routed;
  if (redirect !== undefined) {
    return redirectResponse(redirect.url.href, redirect.status, resolvedHeaders);
  }
  if (!parametersDecode(routed.routeMatches)) {
    return undecodedResponse(resolvedHeaders);
  }
  if (routed.externalRewrite !== undefined) {
    return routed.externalRewrite;
  }
  const unrouted = routed.resolvedPathname === undefined || routed.invocationTarget === undefined;
  return unrouted ? routingAnswer(routed) : undefined;
}

/**
 * A foreground request routing answers itself (`redirectedBeforeRouting`, `routingExitOf`), answered
 * so: the render is not read, and is let go of first — a page's answer may hold a stream of its own
 * open, its shell or a resume, which another origin slow to answer would keep open for nothing —
 * nor is what the request uploads, as on every routing exit, but where another origin is sent it,
 * as routing hands the request on. What the regeneration came to is still said
 * (`CACHE_OUTCOME_HEADER`): it ran, whatever answers.
 */
async function exitAnswer(
  input: RoutedInput,
  render: Response,
  exit: () => Response | Promise<Response>,
): Promise<Response> {
  releaseStream(render.body, 'foreground answer: routing answered the request itself');
  const itself = await exit();
  releaseStream(input.request.body, 'routing exit: handler body unused');
  const outcome = render.headers.get(CACHE_OUTCOME_HEADER);
  return outcome === null ? itself : outcomeOn(itself, outcome);
}

/**
 * The answer a regeneration in the foreground gave, with what routing adds to every answer the usual
 * path gives (`answerResolved` in `handle.ts`): the headers `next.config` sets on the request — a
 * `Content-Security-Policy`, say, without which the page would go out unprotected — and what a
 * rewrite says of the path a payload was rendered for. Routed as the usual path routes the request
 * (`handleFull`), but without the middleware, which the regeneration did not run either; and where
 * routing answers it itself — a redirect before routing or by a rule, a 400, another origin's
 * answer, a rule's status, which a request it finds no route for comes back with — answered so, as
 * the usual path answers it (`routeAndServe`, `unrouted`), the render let go (`exitAnswer`). Where
 * the edge judged the header rules ahead of the middleware it ran, routing leaves them out, as the
 * usual path does, and what routing answered says so (`withHeaderRulesLeft`); and so it does the
 * redirects the edge asked then (`edgeJudgedRedirects`).
 */
export async function withRoutingOf(
  input: RoutedInput,
  store: Store,
  answer: Response,
): Promise<Response> {
  const url = new URL(input.request.url);
  const headers = routedHeaders(input.request, url, store.manifest.config.basePath);
  const skipRedirects = edgeJudgedRedirects(input.request.headers);
  const before = skipRedirects
    ? undefined
    : await redirectedBeforeRouting(store, { initURL: input.initURL, url }, headers);
  if (before !== undefined) {
    return exitAnswer(input, answer, () => before);
  }
  const routed = await routingOf(input, store, {
    url,
    headers,
    body: undefined,
    skipMiddleware: true,
    skipHeaderRules: edgeJudgesHeaderRules(input.request.headers),
    skipRedirects,
    trace: untraced(),
  });
  noteLaterHeaderRules(routed, edgeJudgesHeaderRules(input.request.headers));
  const exit = routingExitOf(routed);
  if (exit instanceof URL) {
    const proxied = await exitAnswer(input, answer, async () => {
      const forwarded = new Request(input.request, { headers });
      return withRoutingHeadersOverProxied(
        input.request,
        await externalRewrite(forwarded, exit),
        routed.resolvedHeaders,
      );
    });
    return withHeaderRulesLeft(input.request, proxied);
  }
  if (exit !== undefined) {
    return withHeaderRulesLeft(input.request, await exitAnswer(input, answer, () => exit));
  }
  // What the regeneration came to is said last, over routing's headers as over the render's: a rule
  // of `next.config` may name any header, and this one is the runtime's to say, not the
  // application's — as the usual path says it last (`outcomeOn` in `handle.ts`).
  const outcome = answer.headers.get(CACHE_OUTCOME_HEADER);
  const laid = withHeaderRulesLeft(
    input.request,
    withRoutingHeaders(answer, routed.resolvedHeaders),
  );
  const routedAnswer = outcome === null ? laid : outcomeOn(laid, outcome);
  // What the request uploads is let go of once the answer is done with — and only then, as the
  // render may read it while it streams. A request with none, as every document a regeneration is
  // asked for is, has nothing to let go of, and its answer goes out as it came.
  const { body } = input.request;
  return body === null
    ? routedAnswer
    : afterBody(routedAnswer, () => {
        releaseStream(body, 'foreground answer: handler body unused');
      });
}
