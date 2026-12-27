import type { ResolveRoutesResult } from '@next/routing';

import { queryRoutedTo } from './rewritten-path.ts';

/**
 * The request's query, passed through to where a rule of `next.config` sends the request: a redirect,
 * and a rewrite to another origin.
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
 *
 * A rewrite's destination takes the request's query in just as a redirect's does, and Next.js asks
 * another origin for what comes of it (`proxyRequest`). `@next/routing` reads such a destination as a
 * URL and hands that back as it is (`externalRewrite`), so an API behind a rewrite was asked for
 * `/items` where the client asked for `/items?page=2` (`withRequestQuerySent`).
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

/** The pairs of the query `asked` whose key the query `own` does not set, as `asked` spells them. */
function notSetBy(own: string, asked: string): string[] {
  // Behind an `&` too: a destination's query may itself start with a literal `?` (`/new??x=1`).
  const set = new Set(new URLSearchParams(`&${own}`).keys());
  return asked.split('&').filter((pair) => {
    const key = pair === '' ? undefined : keyOf(pair);
    return key !== undefined && !set.has(key);
  });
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
  const added = notSetBy(own, asked);
  if (added.length === 0) {
    return location;
  }
  const query = own === '' ? added : [own, ...added];
  return `${target}?${query.join('&')}${hash}`;
}

/**
 * The query `asked` with what the query `own` sets, each in the place `asked` gives its key and
 * otherwise after it: as Next.js's router lays one query over another
 * (`{ ...args.query, ...parsedDestination.query }`), each pair spelled as it came.
 */
function laidOver(own: string, asked: string): string {
  const pairs = asked.split('&').filter((pair) => pair !== '');
  let left = own.split('&').filter((pair) => pair !== '');
  const set = new Set(left.map((pair) => keyOf(pair)));
  const merged = pairs.flatMap((pair) => {
    const key = keyOf(pair);
    if (!set.has(key)) {
      return [pair];
    }
    // All of its values where the key stands first, and none where the request repeats it.
    const placed = left.filter((each) => keyOf(each) === key);
    left = left.filter((each) => keyOf(each) !== key);
    return placed;
  });
  return [...merged, ...left].join('&');
}

/**
 * What routing came to for a request routed at `url`, with the query the request had by then
 * (`queryRoutedTo`) sent on to another origin a rule of `next.config` sends it to, under what the
 * destination sets itself (`laidOver`). Not where the middleware sent it there
 * (`middlewareRewrite`), which names the whole URL.
 */
export function withRequestQuerySent(
  routed: ResolveRoutesResult,
  url: URL,
  middlewareRewrite: URL | undefined,
): ResolveRoutesResult {
  const { externalRewrite, resolvedHeaders } = routed;
  if (
    externalRewrite === undefined ||
    resolvedHeaders === undefined ||
    (middlewareRewrite !== undefined && middlewareRewrite.origin !== url.origin)
  ) {
    return routed;
  }
  const asked = queryRoutedTo(resolvedHeaders, url, middlewareRewrite).slice(1);
  if (asked === '') {
    return routed;
  }
  const sent = new URL(externalRewrite);
  sent.search = laidOver(externalRewrite.search.slice(1), asked);
  return { ...routed, externalRewrite: sent };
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
