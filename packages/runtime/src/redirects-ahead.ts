import { isPagesDataRequestPath, type Route } from '@stayingupwind/core/bundle';
import { pathIsReserved } from '@stayingupwind/core/manifest';

import { redirects } from './rewritten-path.ts';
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
 * in `resolveRoutes`), and invokes the middleware for the request all the same. So a middleware that
 * answered the request itself answered it in the redirect's place (`docs-router-contract`, "terminates
 * a config redirect before Proxy": a 202 of the Proxy's where Next.js answers 307), and one that let it
 * through set its headers on the redirect and did whatever else it does for a request it never sees in
 * Next.js. Routing still answers the redirect; the middleware is just not run for it
 * (`claimedAhead`, in `middlewareInvoker`).
 */

/** The redirects ahead of the middleware, all of them and without the ones `next build` writes. */
interface RedirectsAhead {
  readonly all: readonly Route[];
  readonly ownLeftOut: readonly Route[];
}

const redirectsAheadOf = new WeakMap<Store, RedirectsAhead>();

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

/**
 * The redirects ahead of the middleware that routing is handed for a request routed at `url`
 * (`routingTables`). Kept for each deployment, so that the patterns they are matched by are compiled
 * once for each list (`pathIsReserved`) rather than for each request. Empty for a deployment that has
 * none, which is then asked nothing more.
 */
export function redirectsAhead(store: Store, url: URL): readonly Route[] {
  let ahead = redirectsAheadOf.get(store);
  if (ahead === undefined) {
    const all = store.manifest.routing.beforeMiddleware.filter((route) => redirects(route));
    ahead = { all, ownLeftOut: all.filter((route) => !isInternal(route)) };
    redirectsAheadOf.set(store, ahead);
  }
  return ownRulesLeftOut(store.manifest.config, url) ? ahead.ownLeftOut : ahead.all;
}

/**
 * The URL `@next/routing` matched the rules ahead of the middleware on, from the one it hands the
 * middleware (`url`): the same, but for a data request of a build that has it normalize them
 * (`shouldNormalizeNextData`), which it matches as the page's path (`normalizeNextDataUrl`) and hands
 * the middleware as the data URL again (`denormalizeNextDataUrl`).
 */
function matchedAt(store: Store, url: URL): URL {
  const { routing, config, buildId } = store.manifest;
  const { basePath } = config;
  const prefix = `${basePath}/_next/data/${buildId}/`;
  if (!routing.shouldNormalizeNextData || !url.pathname.startsWith(prefix)) {
    return url;
  }
  const named = url.pathname.slice(prefix.length);
  const page = named.endsWith(DATA_SUFFIX) ? named.slice(0, -DATA_SUFFIX.length) : named;
  const matched = new URL(url);
  matched.pathname = page === INDEX ? basePath || '/' : `${basePath}/${page}`;
  return matched;
}

/**
 * Whether one of `ahead` (`redirectsAhead`) claims the request routing is about to invoke the
 * middleware for: its pattern holds for the path `@next/routing` matched the rules ahead of the
 * middleware on, and its conditions for the request, as `@next/routing` judges them. `url` and
 * `headers` are what it hands the middleware, at the point it would invoke it: the URL as it matched
 * it, with the locale it puts in front of a path that names none, and the headers it matched on.
 *
 * Asked only where the middleware's matchers covered the request, and of the redirects alone: a rule
 * ahead of the middleware that only sets headers claims nothing.
 */
export function claimedAhead(
  store: Store,
  ahead: readonly Route[],
  url: URL,
  headers: Headers,
): boolean {
  return ahead.length > 0 && pathIsReserved(ahead, matchedAt(store, url), headers, false);
}
