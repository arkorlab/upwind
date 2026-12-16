import { type ResolveRoutesParams, type Route as RoutingRoute, resolveRoutes } from '@next/routing';
import { isPagesDataRequestPath, type Route } from '@stayingupwind/core/bundle';
import { PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';

import { redirects } from './rewritten-path.ts';
import { routingRoutes } from './routing-routes.ts';
import type { Store } from './store.ts';

/**
 * The redirects of `next.config` ahead of the middleware, which answer a request before the
 * middleware runs for it.
 *
 * Next.js answers such a redirect before it runs the middleware at all: its router evaluates the
 * header rules, then the redirects, then the middleware (`calculateRoutes`, in
 * `server/lib/router-utils/resolve-routes.ts`; `proxy.mdx#execution-order`). `@next/routing` 16.5.0
 * reads a redirect ahead of the middleware that answers by its `Location` — every redirect the build
 * hands an adapter does — as a stop it holds until after the middleware (`pendingBeforeMiddlewareStop`,
 * in `resolveRoutes`), and invokes the middleware for the request all the same. A middleware that
 * answered the request itself answered it in the redirect's place (`docs-router-contract`,
 * "terminates a config redirect before Proxy": a 202 of the Proxy's where Next.js answers 307).
 *
 * The router hands the middleware nothing of the stop it holds, so it is asked (`claimedAhead`): the
 * same `resolveRoutes`, with the same URL, headers, locales and rules ahead of the middleware, and
 * nothing after them. Its answer is the router's own judgement of each redirect — its patterns, its
 * conditions, its data and locale paths — and the routing about to invoke the middleware, given the
 * same, holds a redirect wherever it holds one. Only there is the middleware left out, and the router
 * then answers that redirect; anywhere else the middleware runs, as `@next/routing` runs it. Nothing
 * of upwind's own matching decides it: the patterns compiled here only spare a request no redirect's
 * pattern can hold for the question (`mayBeClaimed`), and answer "ask" for anything they cannot tell.
 */

/**
 * What a redirect handed to the question carries, for its answer to say that one held: the router
 * puts a rule's headers on what it collects as the rule matches, and stops at the first redirect that
 * does. Never in what routing proper is handed.
 */
const CLAIMED_MARK = `${PLATFORM_HEADER_PREFIX}claimed-ahead`;
const DATA_SUFFIX = '.json';
/** The page a data request names by `index`: the root. */
const INDEX = 'index';

/**
 * Whether a rule is a redirect `next build` writes itself: one that gives a path the trailing slash
 * the application keeps, or takes away the one it does not. Its routes manifest marks them
 * `internal`, and the routing it hands an adapter marks them `priority` — as it does a header rule
 * of its own (`Service-Worker-Allowed`), which is not one of them and stays where it is.
 */
export function isInternal(route: Route): boolean {
  return route.priority === true && route.status !== undefined;
}

/**
 * Whether routing is handed the rules ahead of the middleware without the redirects `next build`
 * writes itself (`routingTables`): in an application with `i18n`, which answers them ahead of
 * routing (`internalRedirect`), and for a Pages Router data request, whose path is not a page's.
 */
export function ownRulesLeftOut(config: Store['manifest']['config'], url: URL): boolean {
  return (
    (config.i18n !== null && config.i18n !== undefined) ||
    isPagesDataRequestPath(config.basePath, url.pathname)
  );
}

/** The rules ahead of the middleware the router is asked with, for one list routing is handed. */
interface Ahead {
  /**
   * Every rule of the list but its header rules — which neither end routing nor move the URL the
   * rest are matched at — in order, each redirect carrying `CLAIMED_MARK`.
   */
  readonly rules: RoutingRoute[];
  /**
   * The patterns of those rules, compiled as the router compiles them, case-insensitive; `undefined`
   * for one that does not compile. None where a rule among them is not a redirect: where it moves the
   * URL is the router's to say, and it is asked about every request.
   */
  readonly patterns: readonly (RegExp | undefined)[] | undefined;
  /** The query keys those rules' conditions name (`readsApart`). */
  readonly queryKeys: readonly string[];
}

const aheadOf = new WeakMap<Store, { readonly all: Ahead; readonly ownLeftOut: Ahead }>();

function compiled(source: string): RegExp | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- as the router compiles it
    return new RegExp(source, 'i');
  } catch {
    return undefined;
  }
}

/**
 * A `has` condition as Next.js's router judges it: its value against the whole of the request's
 * (`new RegExp(`^${value}$`)`, in `matchHas`). `@next/routing` tries the whole value first and then
 * any part of it (`fallbackRegex`, in `matchesCondition`), so `x-plan: trial-pro` meets a condition
 * of `pro` there and not in Next.js. Asked with the value anchored, the router holds the redirect only
 * where both would: a condition the router alone meets leaves the middleware to run, as the router
 * runs it. A `missing` condition is left as the router judges it, which finds it met wherever Next.js
 * does: where the router's is not met, Next.js's is not either. So is a value that is no pattern,
 * which the router compares as it is written. Either way, a redirect held here is held by the
 * routing about to invoke the middleware too.
 */
function anchored(has: NonNullable<RoutingRoute['has']>[number]): typeof has {
  const { value } = has;
  return value === undefined || value === '' || compiled(value) === undefined
    ? has
    : { ...has, value: `^(?:${value})$` };
}

function aheadFrom(routes: readonly Route[]): Ahead {
  const claiming = routes.filter(
    (route) => route.status !== undefined || route.destination !== undefined,
  );
  const rules = routingRoutes(claiming).map((route) => {
    return redirects(route)
      ? {
          ...route,
          headers: { ...route.headers, [CLAIMED_MARK]: '1' },
          ...(route.has !== undefined && { has: route.has.map((has) => anchored(has)) }),
        }
      : route;
  });
  const patterns = claiming.every((route) => redirects(route))
    ? claiming.map((route) => compiled(route.sourceRegex))
    : undefined;
  const queryKeys = rules.flatMap(({ has = [], missing = [] }) =>
    [...has, ...missing].flatMap(({ type, key }) => (type === 'query' ? [key] : [])),
  );
  return { rules, patterns, queryKeys: [...new Set(queryKeys)] };
}

/** The rules ahead of the middleware routing is handed for a request routed at `url`. */
function aheadFor(store: Store, url: URL): Ahead {
  let known = aheadOf.get(store);
  if (known === undefined) {
    const { beforeMiddleware } = store.manifest.routing;
    known = {
      all: aheadFrom(beforeMiddleware),
      ownLeftOut: aheadFrom(beforeMiddleware.filter((route) => !isInternal(route))),
    };
    aheadOf.set(store, known);
  }
  return ownRulesLeftOut(store.manifest.config, url) ? known.ownLeftOut : known.all;
}

/**
 * The path the router matched the rules ahead of the middleware on: the one it hands the middleware
 * (`handed`), with the locale it put in front of a path that names none; or, for a data request of a
 * build that has it normalize them (`shouldNormalizeNextData`), the page's path (`normalizeNextDataUrl`).
 *
 * `undefined` for a path under the data prefix without `.json`, which the router normalizes all the
 * same where Next.js does not take it for a data request at all (`middleware_next_data` asks for
 * `.json`), and no redirect of a page's path holds for it there: the middleware runs for it, as the
 * router runs it. Read off the URL routing was handed (`routed`): the one the middleware is handed
 * ends in `.json` whatever the request's did (`denormalizeNextDataUrl`).
 */
function matchedPathname(store: Store, routed: URL, handed: URL): string | undefined {
  const { routing, config, buildId } = store.manifest;
  const { basePath } = config;
  const prefix = `${basePath}/_next/data/${buildId}/`;
  if (!routing.shouldNormalizeNextData || !routed.pathname.startsWith(prefix)) {
    return handed.pathname;
  }
  if (!routed.pathname.endsWith(DATA_SUFFIX)) {
    return undefined;
  }
  const page = routed.pathname.slice(prefix.length, -DATA_SUFFIX.length);
  return page === INDEX ? basePath || '/' : `${basePath}/${page}`;
}

/**
 * Whether a rule ahead of the middleware may hold for `pathname`, as far as its pattern goes: the
 * question is asked of the router only then. Yes for a pattern that does not compile, which the
 * router meets as it does, and for every path where a rule is not a redirect (`Ahead.patterns`).
 */
function mayBeClaimed(ahead: Ahead, pathname: string): boolean {
  return (
    ahead.patterns === undefined ||
    ahead.patterns.some((pattern) => pattern === undefined || pattern.test(pathname))
  );
}

/**
 * Whether the request repeats a query key a rule ahead of the middleware asks for: the router reads
 * such a key by its first value (`checkHasConditions`), and Next.js by its last (`matchHas`), so a
 * redirect the one holds is not known to be one the other does. The middleware runs then, as the
 * router runs it.
 */
function readsApart(ahead: Ahead, url: URL): boolean {
  return (
    url.search !== '' && ahead.queryKeys.some((key) => url.searchParams.getAll(key).length > 1)
  );
}

/** What routing was handed for the request whose middleware it is about to invoke. */
export interface RoutedWith {
  /** The URL it was handed (`localizedDataUrl` where it put a data request under a locale). */
  readonly url: URL;
  readonly i18n: ResolveRoutesParams['i18n'];
}

/**
 * Whether routing, about to invoke the middleware for a request, holds a redirect ahead of it that it
 * answers the request with: asked of `@next/routing` itself, with the URL and locales routing was
 * handed (`routed`), the headers it is about to hand the middleware, and the rules ahead of the
 * middleware it was handed, its header rules aside and their `has` values whole (`anchored`). The
 * router is deterministic in these and decides the redirect ahead of the middleware on nothing else,
 * and a redirect that holds for whole values holds for the router's own: so the routing about to
 * invoke the middleware holds a redirect wherever this answer holds one, and answers it once told the
 * middleware decided nothing — the middleware is never left out of a request routing would go on
 * with. A locale redirect the router holds as well goes out after the middleware in both, and is no
 * stop of this kind.
 *
 * Not asked where the deployment has no such rule, nor where none of their patterns can hold for the
 * path the router matched them on (`mayBeClaimed`), nor where the request repeats a query key one of
 * them asks for (`readsApart`): the middleware runs then, as the router runs it.
 */
export async function claimedAhead(
  store: Store,
  routed: RoutedWith,
  handed: URL,
  headers: Headers,
): Promise<boolean> {
  const ahead = aheadFor(store, routed.url);
  if (ahead.rules.length === 0) {
    return false;
  }
  const pathname = matchedPathname(store, routed.url, handed);
  if (pathname === undefined || !mayBeClaimed(ahead, pathname) || readsApart(ahead, routed.url)) {
    return false;
  }
  const { config, buildId, routing } = store.manifest;
  const asked = await resolveRoutes({
    url: routed.url,
    buildId,
    basePath: config.basePath,
    requestBody: new ReadableStream(),
    headers,
    pathnames: [],
    ...(routed.i18n !== undefined && { i18n: routed.i18n }),
    routes: {
      beforeMiddleware: ahead.rules,
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: routing.shouldNormalizeNextData,
    },
    invokeMiddleware: () => Promise.resolve({}),
  });
  return asked.redirect === undefined && asked.resolvedHeaders?.has(CLAIMED_MARK) === true;
}
