import type { ResolveRoutesParams, Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';

import { markedDestinations } from './destination-hosts.ts';
import { markedLocations } from './redirect-locations.ts';
import { isInternal, ownRulesLeftOut } from './redirects-ahead.ts';
import {
  AFTER_FILES,
  BEFORE_FILES,
  BEFORE_MIDDLEWARE,
  FALLBACK,
  markedRewrites,
} from './rewritten-path.ts';
import { dynamicRoutes, matcherRoutes, routingRoutes } from './routing-routes.ts';
import type { Store } from './store.ts';

type RoutingTables = ResolveRoutesParams['routes'];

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
function onceForEach(
  make: (routes: readonly Route[]) => RoutingRoute[],
): (routes: readonly Route[]) => RoutingRoute[] {
  const known = new WeakMap<readonly Route[], RoutingRoute[]>();
  return (routes) => {
    let made = known.get(routes);
    if (made === undefined) {
      made = make(routes);
      known.set(routes, made);
    }
    return made;
  };
}

/**
 * A table's rules in the shape `@next/routing` takes, each carrying the platform's marks: where a
 * rewrite went (`markedRewrites`), which rule put something of the request in the host it sends a
 * request to (`markedDestinations`), and where a redirect sends the client as the rule came to it
 * (`markedLocations`).
 */
function markedAs(table: number): (routes: readonly Route[]) => RoutingRoute[] {
  return onceForEach((routes) => {
    const rewrites = markedRewrites(routingRoutes(routes), table);
    return markedLocations(markedDestinations(rewrites, table));
  });
}

const beforeMiddleware = markedAs(BEFORE_MIDDLEWARE);
const beforeFiles = markedAs(BEFORE_FILES);
const afterFiles = markedAs(AFTER_FILES);
const fallback = markedAs(FALLBACK);
const matchers = onceForEach(matcherRoutes);
/** The dynamic routes as the router takes them (`dynamicRoutes`). */
export const casedRoutes = onceForEach(dynamicRoutes);
const unmarked = onceForEach(routingRoutes);

/** The rules ahead of the middleware with some of them left out, for each way of leaving them. */
const rulesLeft = new WeakMap<readonly Route[], Map<string, readonly Route[]>>();

function withoutSome(
  rules: readonly Route[],
  internal: boolean,
  headerRules: boolean,
): readonly Route[] {
  if (!internal && !headerRules) {
    return rules;
  }
  let ways = rulesLeft.get(rules);
  if (ways === undefined) {
    ways = new Map();
    rulesLeft.set(rules, ways);
  }
  const way = `${String(internal)},${String(headerRules)}`;
  let left = ways.get(way);
  if (left === undefined) {
    left = rules.filter(
      (route) => !(internal && isInternal(route)) && !(headerRules && isHeaderRule(route)),
    );
    ways.set(way, left);
  }
  return left;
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
 * Without the header rules ahead of the middleware either, where the edge judged them itself
 * (`skipHeaderRules`, `edgeJudgesHeaderRules`): Next.js judges them on the request as the client
 * sent it, and this one comes as the middleware the edge ran left it. The redirects ahead of the
 * middleware stay: where the edge ran the middleware for a path one of them claims, and the
 * middleware left the path as it was, the redirect is the one Next.js makes there. Where routing runs
 * the middleware itself, it does not run it for a request one of them claims (`claimedAhead`).
 */
export function routingTables(
  store: Store,
  skipMiddleware: boolean,
  url: URL,
  skipHeaderRules: boolean,
): RoutingTables {
  const { routing, config } = store.manifest;
  const ahead = withoutSome(
    routing.beforeMiddleware,
    ownRulesLeftOut(config, url),
    skipHeaderRules,
  );
  return {
    beforeMiddleware: beforeMiddleware(ahead),
    middlewareMatchers: skipMiddleware ? [] : matchers(routing.middlewareMatchers),
    beforeFiles: beforeFiles(routing.beforeFiles),
    afterFiles: afterFiles(routing.afterFiles),
    dynamicRoutes: casedRoutes(store.dynamicRoutes),
    onMatch: unmarked(routing.onMatch),
    fallback: fallback(routing.fallback),
    shouldNormalizeNextData: routing.shouldNormalizeNextData,
  };
}
