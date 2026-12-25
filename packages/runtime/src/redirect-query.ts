import type { ResolveRoutesResult } from '@next/routing';

/**
 * The request's query, passed through to a redirect of `next.config`, and to another origin a rewrite
 * of `next.config` sends the request to.
 *
 * Next.js passes every query value of the request through to a redirect's destination, and a value
 * the destination sets itself stands over the request's: "any query values provided in the request
 * will be passed through to the redirect destination" (`redirects.mdx`), which its router does by
 * merging the request's query under the destination's
 * (`{ ...args.query, ...parsedDestination.query }`, in `prepareDestination`,
 * `shared/lib/router/utils/prepare-destination.ts`, which `server/lib/router-utils/resolve-routes.ts`
 * calls for every redirect).
 *
 * `@next/routing` 16.5.0 passes the request's query through only to a destination with no query of
 * its own: `resolveRedirectLocationWithRequestQuery` (`resolve-routes.ts`) returns the `Location`
 * as it is wherever it has a query (`if (resolvedLocation.search) return locationHeader`). Every
 * redirect the build hands an adapter answers by its `Location`, so
 * `/preserve/temporary/captured?original=preserved`, redirected to `/api/echo?slug=:slug`, was sent
 * to `/api/echo?slug=captured` (`docs-router-contract`, "preserves POST and its body through the 307
 * redirect"). Here the parameters the destination does not set are added after its own, as the
 * request spelled them; a destination with no query already has the request's whole.
 */

const REDIRECTION = 300;
const CLIENT_ERROR = 400;

/**
 * The key of one `name=value` pair of a query, decoded as `URLSearchParams` decodes it. Behind an
 * `&`, as `incoming.ts` reads one, so a key that starts with a literal `?` keeps it: the parser
 * drops a leading `?` from the whole string it is given.
 */
function keyOf(pair: string): string | undefined {
  return new URLSearchParams(`&${pair}`).keys().next().value;
}

/**
 * `location` with each parameter of `search` (`?…`, as a URL holds it) whose key it does not set
 * itself, after its own query and ahead of its fragment, as `search` spells it. `location` as it is
 * where there is none to add.
 */
export function withQueryPassed(location: string, search: string): string {
  const asked = search.startsWith('?') ? search.slice(1) : search;
  if (asked === '') {
    return location;
  }
  const hashAt = location.indexOf('#');
  const hash = hashAt === -1 ? '' : location.slice(hashAt);
  const beforeHash = hashAt === -1 ? location : location.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const target = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const own = queryAt === -1 ? '' : beforeHash.slice(queryAt + 1);
  // Behind an `&` too: a destination's query may itself start with a literal `?` (`/new??x=1`).
  const set = new Set(new URLSearchParams(`&${own}`).keys());
  const added = asked.split('&').filter((pair) => {
    const key = pair === '' ? undefined : keyOf(pair);
    return key !== undefined && !set.has(key);
  });
  if (added.length === 0) {
    return location;
  }
  const query = own === '' ? added : [own, ...added];
  return `${target}?${query.join('&')}${hash}`;
}

/** A status `@next/routing` answers a redirect with (`isRedirectStatus`). */
function redirectsWith(status: number | undefined): status is number {
  return status !== undefined && status >= REDIRECTION && status < CLIENT_ERROR;
}

/**
 * What routing came to for a request routed at `url`, with the request's query passed through to a
 * redirect a rule answered with by its `Location` (`withQueryPassed`). Not where the middleware said
 * where to send the client (`middlewareLocated`, `MiddlewareTrace.located`): the `Location` may then
 * be the middleware's, which Next.js sends where the middleware said. Anything else routing came to
 * is as it was, and so is a request with no query, which is asked nothing more.
 */
export function withRequestQueryPassed(
  routed: ResolveRoutesResult,
  url: URL,
  middlewareLocated: boolean,
): ResolveRoutesResult {
  const { status, resolvedHeaders } = routed;
  if (
    middlewareLocated ||
    url.search === '' ||
    !redirectsWith(status) ||
    routed.redirect !== undefined
  ) {
    return routed;
  }
  const location = resolvedHeaders?.get('location') ?? null;
  if (resolvedHeaders === undefined || location === null || location === '') {
    return routed;
  }
  const passed = withQueryPassed(location, url.search);
  if (passed !== location) {
    resolvedHeaders.set('location', passed);
  }
  return routed;
}

/**
 * What routing came to, with `search` — the query the request came to the rule with (`queryAhead`) —
 * passed through to another origin a rule of `next.config` sends the request to. Next.js does for a
 * rewrite as for a redirect (`prepareDestination`), and `@next/routing` hands back the destination
 * alone: `/api/:path*`, rewritten to another origin's `/v1/:path*`, was asked there without the page
 * and the filter a visitor chose. Not for a middleware's rewrite, which names the query it means.
 */
export function withExternalQueryPassed(
  routed: ResolveRoutesResult,
  search: string,
): ResolveRoutesResult {
  const { externalRewrite } = routed;
  return externalRewrite === undefined || search === ''
    ? routed
    : { ...routed, externalRewrite: new URL(withQueryPassed(externalRewrite.href, search)) };
}
