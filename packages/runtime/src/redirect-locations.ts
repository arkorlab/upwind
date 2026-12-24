import type { ResolveRoutesResult, Route as RoutingRoute } from '@next/routing';
import { PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';

import { redirects } from './rewritten-path.ts';

/**
 * Where a redirect of `next.config` to a path of the application sends the client: to a path of the
 * application, whatever the rule filled it in with.
 *
 * A rule puts what the request holds in its `Location` as it is, and what goes at the front may be
 * empty, or begin with a slash itself: `/:section*` then `/:page*` comes to two slashes before the
 * page where there is no section, and a browser reads what follows two slashes as a host. Next.js
 * makes each run of slashes in a redirect's path one, and reads a backslash as the slash a browser
 * reads it as (`normalizeRepeatedSlashes`, in `resolve-routes.ts`). `@next/routing` does neither,
 * and has read the `Location` as a URL by the time it hands one back for a request with a query
 * (`resolveRedirectLocationWithRequestQuery`), so that nothing tells what the rule wrote from what
 * the request put there. Each such rule therefore says its `Location` twice, the second under a name
 * of the platform's (`markedLocations`), which the router fills in and leaves as it is.
 */

/** The `Location` of a rule's redirect to the application's own path, as the rule came to it. */
const LOCATION_MARK = `${PLATFORM_HEADER_PREFIX}own-location`;
/** The path of a `Location` of the application's own, which takes something from the request. */
const FILLED_PATH = /^(?:\/[^#$?]*)?\$/u;
const ORIGIN = /^https?:\/\/[^/\\]*/iu;
const PAST_ASCII = /[\u{80}-\u{10FFFF}]+/gu;

function locationOf(route: RoutingRoute): string | undefined {
  return Object.entries(route.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'location',
  )?.[1];
}

/** The rules of a table, each redirect to a path it fills in carrying what it came to besides. */
export function markedLocations(routes: RoutingRoute[]): RoutingRoute[] {
  return routes.map((route) => {
    const location = redirects(route) ? locationOf(route) : undefined;
    return location === undefined || !FILLED_PATH.test(location)
      ? route
      : { ...route, headers: { ...route.headers, [LOCATION_MARK]: location } };
  });
}

/**
 * A `Location` with each run of slashes in its path made one, a backslash read as one of them, and
 * what a header cannot carry of what the rule was filled in with (a query's `日本`) escaped.
 */
function settled(location: string): string {
  const end = location.search(/[#?]/u);
  const beforeQuery = end === -1 ? location : location.slice(0, end);
  const origin = ORIGIN.exec(beforeQuery)?.[0] ?? '';
  const path = beforeQuery
    .slice(origin.length)
    .replaceAll('\\', '/')
    .replaceAll(/\/{2,}/gu, '/');
  return `${origin}${path}${location.slice(beforeQuery.length)}`.replaceAll(PAST_ASCII, (run) =>
    encodeURIComponent(run.toWellFormed()),
  );
}

/**
 * What routing came to, with the `Location` of a rule's redirect settled, and the mark taken out.
 * Not where the middleware said where to send the client (`middlewareLocated`): that goes as the
 * middleware said it, in Next.js too.
 */
export function withLocationSettled(
  routed: ResolveRoutesResult,
  middlewareLocated: boolean,
): ResolveRoutesResult {
  const headers = routed.resolvedHeaders;
  const own = headers?.get(LOCATION_MARK) ?? null;
  const location = headers?.get('location') ?? null;
  headers?.delete(LOCATION_MARK);
  if (headers !== undefined && location !== null && !middlewareLocated) {
    headers.set('location', settled(own ?? location));
  }
  return routed;
}
