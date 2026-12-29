import type { ResolveRoutesParams, Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { asksForNoLocale, withCookiesRead } from '@stayingupwind/core/request';

import { dataPageUrl } from './data-locale.ts';
import { markedDestinations } from './destination-hosts.ts';
import { keepingParameters, keepingValues } from './destination-values.ts';
import { decodedOnce } from './name-spellings.ts';
import { markedLocations } from './redirect-locations.ts';
import { isInternal, ownRulesLeftOut } from './redirects-ahead.ts';
import {
  AFTER_FILES,
  BEFORE_FILES,
  BEFORE_MIDDLEWARE,
  FALLBACK,
  markedRewrites,
} from './rewritten-path.ts';
import { markedCookies } from './routing-cookies.ts';
import { dynamicRoutes, matcherRoutes, routingRoutes } from './routing-routes.ts';
import type { Store } from './store.ts';

export type RoutingTables = ResolveRoutesParams['routes'];

/**
 * Whether a rule ahead of the middleware only sets headers: one that neither answers nor rewrites,
 * as core reads the same list (`beforeFilesPhases`). Every rule of `next.config`'s `headers` is one,
 * and so is a header rule `next build` writes itself.
 */
function isHeaderRule(route: Route): boolean {
  return route.status === undefined && route.destination === undefined;
}

/**
 * What `make` makes of a list of the bundle's rules, made once for each list: the bundle stays as it
 * is while it is served, and the router only reads what it is handed.
 */
function onceForEach<Made>(
  make: (routes: readonly Route[]) => Made,
): (routes: readonly Route[]) => Made {
  const known = new WeakMap<readonly Route[], Made>();
  return (routes) => {
    let made = known.get(routes);
    if (made === undefined) {
      made = make(routes);
      known.set(routes, made);
    }
    return made;
  };
}

/** The bundle's rules each table was made of (`rulesOf`). */
const madeOf = new WeakMap<readonly RoutingRoute[], readonly Route[]>();

/**
 * A table's rules in the shape `@next/routing` takes, each filling its destination in with the values
 * it captured as they are (`keepingValues`), and carrying the platform's marks: where a rewrite went
 * (`markedRewrites`), which rule put something of the request in the host it sends a request to
 * (`markedDestinations`), where a redirect sends the client as the rule came to it
 * (`markedLocations`), and each cookie a rule sets (`markedCookies`).
 */
function markedAs(table: number): (routes: readonly Route[]) => RoutingRoute[] {
  return onceForEach((routes) => {
    const rules = routingRoutes(routes).map((route, place) =>
      keepingValues(route, routes[place]?.added),
    );
    const rewrites = markedRewrites(rules, table, routes);
    const marked = markedCookies(markedLocations(markedDestinations(rewrites, table)), table);
    madeOf.set(marked, routes);
    return marked;
  });
}

/** The rules a table (`routingTables`) was made of, each at its place in it. */
export function rulesOf(table: readonly RoutingRoute[]): readonly Route[] {
  return madeOf.get(table) ?? [];
}

const beforeMiddleware = markedAs(BEFORE_MIDDLEWARE);
const beforeFiles = markedAs(BEFORE_FILES);
const afterFiles = markedAs(AFTER_FILES);
const fallback = markedAs(FALLBACK);
const matchers = onceForEach(matcherRoutes);
/**
 * The dynamic routes as the router takes them (`dynamicRoutes`), each naming the route's parameters
 * by the values they hold (`keepingParameters`).
 */
export const casedRoutes = onceForEach((routes) =>
  dynamicRoutes(routes).map((route) => keepingParameters(route)),
);
/** The phase a cookie of a rule that runs on a match is set in: after those of every table before. */
const ON_MATCH = FALLBACK + 1;
const onMatch = onceForEach((routes) => markedCookies(routingRoutes(routes), ON_MATCH));

/** A pattern that holds of any path. */
const ANY_PATH = '^';

/** A matcher's pattern compiled, and the matcher as the router is handed it once that has held. */
function judgedHere(matcher: RoutingRoute) {
  // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- as the router compiles it
  const pattern = new RegExp(matcher.sourceRegex);
  return {
    pattern,
    conditions: { ...matcher, sourceRegex: ANY_PATH },
    ofNoLocale: asksForNoLocale(matcher),
  };
}

const judgedMatchers = onceForEach((routes) => matchers(routes).map((one) => judgedHere(one)));

/** The paths a matcher is matched on for a URL: its own as it came, and then decoded. */
function pathsOf({ pathname }: URL): readonly string[] {
  return [pathname, decodedOnce(pathname) ?? pathname];
}

/**
 * The matchers of a middleware for a data request: a middleware runs for a page's props wherever it
 * runs for the page. Each is judged here on the path of that page, as Next.js's router judges it
 * (`dataPageUrl`), and then on it decoded; the router is handed the conditions of those that hold.
 * It would judge them itself on the path without the slash an application keeps its pages behind,
 * and `/docs/(.*)` holds of `/docs/` and not of `/docs`.
 */
function matchersOfData(routes: readonly Route[], page: URL): RoutingRoute[] {
  const paths = pathsOf(page);
  return judgedMatchers(routes)
    .filter(({ pattern }) => paths.some((path) => pattern.test(path)))
    .map(({ conditions }) => conditions);
}

/**
 * The matchers that name no locale of their own accord and hold for the request's path as it came
 * (`asksForNoLocale`), in an application with `i18n`: the router has the path behind a locale.
 */
function matchersAsItCame(routes: readonly Route[], cameAt: URL): RoutingRoute[] {
  const paths = pathsOf(cameAt);
  return judgedMatchers(routes)
    .filter(({ ofNoLocale, pattern }) => ofNoLocale && paths.some((path) => pattern.test(path)))
    .map(({ conditions }) => conditions);
}

/** The matchers of the middleware as the router is handed them for a request. */
function matchersFor(
  routes: readonly Route[],
  page: URL | undefined,
  cameAt: URL | undefined,
): RoutingRoute[] {
  const routed = page === undefined ? matchers(routes) : matchersOfData(routes, page);
  const others = cameAt === undefined ? [] : matchersAsItCame(routes, cameAt);
  return others.length === 0 ? routed : [...routed, ...others];
}

/** The rewrites of `next.config` for any other request. */
function asWritten(routes: readonly Route[]): readonly Route[] {
  return routes;
}

/** A rewrite's destination on this origin, without the slash its path may end in. */
const DESTINATION_SLASH = /^(?<path>\/[^?#]+?)\/(?=[?#]|$)/u;

/**
 * The rewrites of `next.config` for a data request, their paths written without a slash at the end:
 * the router writes the name of the page's data after the path as a rewrite leaves it
 * (`denormalizeNextDataUrl`), and `/_next/data/<id>/about/.json` is no page's. Next.js looks for the
 * page itself, and takes one slash off its path (`getItem`).
 */
const rewritesOfData = onceForEach((routes): readonly Route[] => {
  return routes.map((route) => {
    const { destination } = route;
    return destination === undefined
      ? route
      : { ...route, destination: destination.replace(DESTINATION_SLASH, '$<path>') };
  });
});

/** The rules ahead of the middleware with some of them left out, for each way of leaving them. */
const rulesLeft = new WeakMap<readonly Route[], Map<string, readonly Route[]>>();

/** Which of the rules ahead of the middleware are left out: the redirects, all or `next build`'s own. */
interface Without {
  readonly headerRules: boolean;
  readonly ownRedirects: boolean;
  readonly redirects: boolean;
}

function withoutSome(
  rules: readonly Route[],
  { headerRules, ownRedirects, redirects }: Without,
): readonly Route[] {
  if (!headerRules && !ownRedirects && !redirects) {
    return rules;
  }
  let ways = rulesLeft.get(rules);
  if (ways === undefined) {
    ways = new Map();
    rulesLeft.set(rules, ways);
  }
  const way = [headerRules, ownRedirects, redirects].join(',');
  let left = ways.get(way);
  if (left === undefined) {
    left = rules.filter((route) => {
      return isHeaderRule(route)
        ? !headerRules
        : !redirects && !(ownRedirects && isInternal(route));
    });
    ways.set(way, left);
  }
  return left;
}

/** What routing is not asked of a request: what has been asked of it before it came here. */
export interface LeftOut {
  /** The middleware: one the edge has run, or none this Function holds. */
  readonly skipMiddleware: boolean;
  /**
   * The header rules ahead of the middleware: the edge judged them on the request as the client sent
   * it, before the middleware it ran, and lays them on the answer itself (`edgeJudgesHeaderRules`).
   */
  readonly skipHeaderRules: boolean;
  /** The redirects ahead of the middleware: the edge asked them then too (`edgeJudgedRedirects`). */
  readonly skipRedirects?: boolean | undefined;
}

/** What of a request besides its URL says which of the middleware's matchers hold. */
export interface MatchedBy {
  /** Its headers, where the middleware may be asked. */
  readonly headers?: Headers | undefined;
  /** The URL it came at, in an application with `i18n`, whose router has it behind a locale. */
  readonly cameAt?: URL | undefined;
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
 * Without the header rules ahead of the middleware either, nor the redirects, where the edge judged
 * them itself (`LeftOut`): Next.js judges both on the request as the client sent it, and this one
 * comes as the middleware the edge ran left it. Judged on that, a middleware that rewrites `/about`
 * to `/en/about`, in an application that redirects `/en/:path*` to `/:path*`, had its visitors sent
 * to the page they asked for, for ever. An edge that does not say it asked the redirects ran the
 * middleware for a path one of them claims as well: they stay then, for where the middleware left the
 * path as it was. Where routing runs the middleware itself, it does not run it for a request one of
 * them claims (`claimedAhead`).
 *
 * A data request the router turns into its page's (`shouldNormalizeNextData`, in an application with
 * a middleware) is handed the matchers and the rewrites as Next.js's own router has them hold for it
 * (`matchersOfData`, `rewritesOfData`).
 *
 * The router reads the last value alone of a cookie a request repeats, and passed the middleware over
 * for one that another value of it asks for: a matcher's condition on such a cookie is read by
 * `headers`, the request's own, ahead of it (`withCookiesRead`).
 */
export function routingTables(
  store: Store,
  url: URL,
  { skipHeaderRules, skipMiddleware, skipRedirects = false }: LeftOut,
  { cameAt, headers }: MatchedBy = {},
): RoutingTables {
  const { routing, config } = store.manifest;
  const ahead = withoutSome(routing.beforeMiddleware, {
    headerRules: skipHeaderRules,
    ownRedirects: ownRulesLeftOut(config, url),
    redirects: skipRedirects,
  });
  const page = routing.shouldNormalizeNextData ? dataPageUrl(store.manifest, url) : undefined;
  const { middlewareMatchers } = routing;
  const asked =
    headers === undefined ? middlewareMatchers : withCookiesRead(middlewareMatchers, headers);
  const rewrites = page === undefined ? asWritten : rewritesOfData;
  return {
    beforeMiddleware: beforeMiddleware(ahead),
    middlewareMatchers: skipMiddleware ? [] : matchersFor(asked, page, cameAt),
    beforeFiles: beforeFiles(rewrites(routing.beforeFiles)),
    afterFiles: afterFiles(rewrites(routing.afterFiles)),
    dynamicRoutes: casedRoutes(store.dynamicRoutes),
    onMatch: onMatch(routing.onMatch),
    fallback: fallback(rewrites(routing.fallback)),
    shouldNormalizeNextData: routing.shouldNormalizeNextData,
  };
}
