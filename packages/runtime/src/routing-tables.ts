import type { ResolveRoutesParams, Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';

import { markedDestinations } from './destination-hosts.ts';
import { isInternal, ownRulesLeftOut } from './redirects-ahead.ts';
import {
  AFTER_FILES,
  BEFORE_FILES,
  BEFORE_MIDDLEWARE,
  FALLBACK,
  markedRewrites,
} from './rewritten-path.ts';
import { matcherRoutes, routingRoutes } from './routing-routes.ts';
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
 * A table's rules in the shape `@next/routing` takes, each carrying the platform's marks: where a
 * rewrite went (`markedRewrites`), and which rule put something of the request in the host it sends
 * a request to (`markedDestinations`).
 */
function marked(routes: readonly Route[], table: number): RoutingRoute[] {
  return markedDestinations(markedRewrites(routingRoutes(routes), table), table);
}

type Ahead = Partial<Record<'all' | 'withoutInternal', RoutingRoute[]>>;

interface PreparedTables {
  readonly common: Omit<RoutingTables, 'beforeMiddleware' | 'middlewareMatchers'>;
  readonly withHeaders: Ahead;
  readonly withoutHeaders: Ahead;
  matchers?: RoutingRoute[];
}

const prepared = new WeakMap<Store, PreparedTables>();

/**
 * The router reads the rules and writes its captures into the request's own result. Convert and
 * mark the deployment's rules once, even for a request that resolves before reaching any rewrite.
 * Only the rules ahead of middleware have four possible lists. Mark each after filtering it, since
 * the marks name a rule by its position in the list the router sees.
 */
function preparedTables(store: Store): PreparedTables {
  let tables = prepared.get(store);
  if (tables === undefined) {
    const { routing } = store.manifest;
    tables = {
      common: {
        beforeFiles: marked(routing.beforeFiles, BEFORE_FILES),
        afterFiles: marked(routing.afterFiles, AFTER_FILES),
        dynamicRoutes: routingRoutes(store.dynamicRoutes),
        onMatch: routingRoutes(routing.onMatch),
        fallback: marked(routing.fallback, FALLBACK),
        shouldNormalizeNextData: routing.shouldNormalizeNextData,
      },
      withHeaders: {},
      withoutHeaders: {},
    };
    prepared.set(store, tables);
  }
  return tables;
}

function rulesAhead(
  routes: readonly Route[],
  internalLeftOut: boolean,
  skipHeaderRules: boolean,
): RoutingRoute[] {
  const ahead =
    internalLeftOut || skipHeaderRules
      ? routes.filter((route) => {
          return (
            !(internalLeftOut && isInternal(route)) && !(skipHeaderRules && isHeaderRule(route))
          );
        })
      : routes;
  return marked(ahead, BEFORE_MIDDLEWARE);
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
  const tables = preparedTables(store);
  const ahead = skipHeaderRules ? tables.withoutHeaders : tables.withHeaders;
  const internalLeftOut = ownRulesLeftOut(config, url);
  const variant = internalLeftOut ? 'withoutInternal' : 'all';
  ahead[variant] ??= rulesAhead(routing.beforeMiddleware, internalLeftOut, skipHeaderRules);
  let middlewareMatchers: RoutingRoute[];
  if (skipMiddleware) {
    middlewareMatchers = [];
  } else {
    tables.matchers ??= matcherRoutes(routing.middlewareMatchers);
    middlewareMatchers = tables.matchers;
  }
  return { ...tables.common, beforeMiddleware: ahead[variant], middlewareMatchers };
}
