import { resolveRoutes, type ResolveRoutesResult } from '@next/routing';
import { CACHE_OUTCOME_HEADER } from '@stayingupwind/core/paas';
import { releaseStream } from '@stayingupwind/core/util';

import { afterBody } from './after-body.ts';
import { localizedDataUrl } from './data-locale.ts';
import { keptToTheirHosts } from './destination-hosts.ts';
import { outcomeOn } from './generations.ts';
import { edgeJudgesHeaderRules } from './incoming.ts';
import { routingI18n } from './locale-paths.ts';
import { answeredItself, middlewareInvoker, type MiddlewareTrace } from './middleware-invoke.ts';
import { withLocationSettled } from './redirect-locations.ts';
import { withExternalQueryPassed, withRequestQueryPassed } from './redirect-query.ts';
import { endedBody } from './request-body.ts';
import { askedOf } from './resolved.ts';
import { queryAhead, settleRewrites } from './rewritten-path.ts';
import { withRoutingHeaders, withRoutingHeadersOverProxied } from './routing-headers.ts';
import { routingTables } from './routing-tables.ts';
import {
  noteLaterHeaderRules,
  parametersDecode,
  pathnamesFor,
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
export interface RoutingAsk {
  readonly url: URL;
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array> | null | undefined;
  /** Leave the middleware out: one the edge has run, or none this Function holds. */
  readonly skipMiddleware: boolean;
  /**
   * Leave the header rules ahead of the middleware out: the edge judged them on the request as the
   * client sent it, before the middleware it ran, and lays them on the answer itself
   * (`edgeJudgesHeaderRules`).
   */
  readonly skipHeaderRules: boolean;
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

/**
 * A request routed as Next.js's router routes it, by this deployment's tables, and never to a host a
 * rule does not name (`keptToTheirHosts`, `withLocationSettled`); a rule's redirect, and its rewrite
 * to another origin, with the request's query passed through to it (`withRequestQueryPassed`,
 * `withExternalQueryPassed`). Where the middleware answered the request itself, its answer, under
 * what routing collected ahead of it, is all routing comes to (`answeredItself`).
 */
export async function routingOf(
  input: RoutedInput,
  store: Store,
  asked: RoutingAsk,
): Promise<ResolveRoutesResult> {
  const { config, buildId } = store.manifest;
  const { basePath, i18n } = config;
  const routingI18nOf = i18n === null || i18n === undefined ? undefined : routingI18n(i18n);
  // A data request with no locale is routed as Next.js routes it, under the default one.
  const url =
    routingI18nOf === undefined
      ? asked.url
      : localizedDataUrl(store.manifest, routingI18nOf, asked.url);
  const routes = routingTables(store, asked.skipMiddleware, url, asked.skipHeaderRules);
  const routed = await resolveRoutes({
    url,
    buildId,
    basePath,
    requestBody: asked.body ?? endedBody(),
    headers: asked.headers,
    pathnames: pathnamesFor(store, url),
    ...(routingI18nOf !== undefined && { i18n: routingI18nOf }),
    routes,
    invokeMiddleware: middlewareInvoker(input, store, asked.trace, {
      url,
      i18n: routingI18nOf,
      localized: url === asked.url ? undefined : { routed: url, asked: asked.url },
    }),
  });
  if (asked.trace.response !== undefined) {
    return answeredItself(asked.trace, routed);
  }
  const kept = keptToTheirHosts(routed, routes, url);
  const { rewrite, located } = asked.trace;
  if (kept.externalRewrite === undefined) {
    return withRequestQueryPassed(withLocationSettled(kept, located), url, located);
  }
  const from = rewrite ?? url;
  return from.origin === url.origin
    ? withExternalQueryPassed(kept, queryAhead(kept.resolvedHeaders, from))
    : kept;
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
 * usual path does, and what routing answered says so (`withHeaderRulesLeft`).
 */
export async function withRoutingOf(
  input: RoutedInput,
  store: Store,
  answer: Response,
): Promise<Response> {
  const url = new URL(input.request.url);
  const headers = routedHeaders(input.request, url, store.manifest.config.basePath);
  const before = await redirectedBeforeRouting(store, url, headers);
  if (before !== undefined) {
    return exitAnswer(input, answer, () => before);
  }
  const routed = await routingOf(input, store, {
    url,
    headers,
    body: undefined,
    skipMiddleware: true,
    skipHeaderRules: edgeJudgesHeaderRules(input.request.headers),
    trace: untraced(),
  });
  const { url: askedFor } = askedOf(input.request, input.initURL, url, undefined);
  settleRewrites(routed, headers, { asked: askedFor, from: url, rewrite: undefined });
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
