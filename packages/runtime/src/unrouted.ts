import type { ResolveRoutesResult } from '@next/routing';
import { isPagesDataPathname } from '@stayingupwind/core/bundle';
import { releaseStream } from '@stayingupwind/core/util';

import { afterRouting, notFound } from './documents.ts';
import { noProps, pageWithoutProps } from './matched-page.ts';
import { isRead } from './methods.ts';
import { notFoundData } from './pages-not-found.ts';
import { withRoutingHeaders } from './routing-headers.ts';
import { missesInPlainText, redirectResponse } from './routing.ts';
import { plainNotFoundResponse, type RoutedInput } from './serve.ts';
import { standsForMiss } from './status-pages.ts';
import type { Store } from './store.ts';

/**
 * What routing answers a request it found no route for itself: a middleware redirect, or a rule that
 * answers with a status, comes back as headers and a status with no route behind them. `undefined`
 * where it came back with no status.
 */
export function routingAnswer(routed: ResolveRoutesResult): Response | undefined {
  if (routed.status === undefined) {
    return undefined;
  }
  const location = routed.resolvedHeaders?.get('location') ?? undefined;
  return location === undefined
    ? new Response(null, { status: routed.status, headers: new Headers(routed.resolvedHeaders) })
    : redirectResponse(location, routed.status, routed.resolvedHeaders);
}

/** What routing hands back of a request it found a route for. */
type Found = Required<Pick<ResolveRoutesResult, 'invocationTarget' | 'resolvedPathname'>> &
  ResolveRoutesResult;

/** Whether routing found a request a route that answers it, and not one there for a miss alone. */
export function foundRoute(store: Store, routed: ResolveRoutesResult): routed is Found {
  const { invocationTarget, resolvedPathname } = routed;
  return (
    resolvedPathname !== undefined &&
    invocationTarget !== undefined &&
    !standsForMiss(store, resolvedPathname)
  );
}

/**
 * A request routing found no route for: what routing answers it with (`routingAnswer`), where it
 * does; anything else is the not-found document, rendered for the request as the middleware left
 * it — at the URL it rewrote the request to, when it did, since the router hands back no URL of its
 * own.
 */
export async function unrouted(
  routed: ResolveRoutesResult,
  forwarded: RoutedInput,
  store: Store,
  at: URL,
): Promise<Response> {
  const answered = routingAnswer(routed);
  if (answered !== undefined) {
    // Nothing below will read the forwarded body — the slower half of the request's tee — and
    // leaving it queued keeps the whole upload in the isolate for an answer that has no body.
    releaseStream(forwarded.request.body, 'routing exit: handler body unused');
    return answered;
  }
  // A data request is answered in its own terms. The client router parses what comes back as the
  // page's props, and a document under a 404 would be parsed as those — Next.js answers its own
  // `notFound` on a data request with exactly this, and so does the platform for a page that is
  // not there at all. One that is there, and has no props, has no name the router could find.
  if (
    isPagesDataPathname(store.manifest.config.basePath, new URL(forwarded.request.url).pathname)
  ) {
    releaseStream(forwarded.request.body, 'pages data not found: handler body unused');
    const page = isRead(forwarded.request.method) ? pageWithoutProps(store, at) : undefined;
    return withRoutingHeaders(
      page === undefined ? notFoundData() : noProps(store, forwarded.request, page),
      routed.resolvedHeaders,
    );
  }
  if (missesInPlainText(forwarded.request, at, store.manifest.config)) {
    releaseStream(forwarded.request.body, 'plain not found: handler body unused');
    return withRoutingHeaders(plainNotFoundResponse(), routed.resolvedHeaders);
  }
  // The not-found document as `answerResolved` answers a route: made for an input that says what
  // routing collected, and said over by the host after routing's headers are on it (`afterRouting`).
  const asked: RoutedInput = { ...forwarded, routingHeaders: routed.resolvedHeaders };
  return afterRouting(
    asked,
    withRoutingHeaders(await notFound(asked, store, at), routed.resolvedHeaders, asked),
  );
}
