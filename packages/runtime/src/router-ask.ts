import type { ResolveRoutesParams, ResolveRoutesResult } from '@next/routing';

import { handedToRouter } from './locale-routes.ts';
import { namesOf } from './name-spellings.ts';
import { withEveryValue } from './rewritten-path.ts';
import { redirects } from './routing-routes.ts';
import { type LeftOut, type RoutingTables, routingTables } from './routing-tables.ts';
import { landedOnPage, pathnamesFor } from './routing.ts';
import type { Store } from './store.ts';

/** What `@next/routing` is asked about a request's path, and how its answer is read. */

/** A request's path, as routing is asked for it. */
export interface AskedOfRouter extends LeftOut {
  readonly url: URL;
  /** The URL the client asked by, where a middleware the edge ran rewrote the request to `url`. */
  readonly askedBy?: URL | undefined;
  /** The request's headers, where the middleware may be asked: its matchers read them. */
  readonly headers?: Headers | undefined;
}

/** How the middleware routing invokes is asked, where that is not at the URL the router has. */
export interface MiddlewareAsk {
  /** The path the router invokes it at for the request as it came (`asked`). */
  readonly invokedAt: string;
  readonly asked: URL;
  /** Told where it rewrote the request to: the URL the router is to go on at. */
  readonly rewritten: (to: URL) => URL;
}

export interface RouterAsk {
  /** What `resolveRoutes` is handed for the request's path. */
  readonly handed: Omit<ResolveRoutesParams, 'headers' | 'invokeMiddleware' | 'requestBody'>;
  /** In an application with `i18n` alone. */
  readonly middleware?: MiddlewareAsk;
  /** What the router came to, as the build names it, with every value its query has. */
  readonly readBack: (routed: ResolveRoutesResult) => ResolveRoutesResult;
}

/**
 * `@next/routing` looks up a pathname by scanning the array. An exact name from the store's index
 * is the only candidate it can visit where nothing can change the path before that lookup and
 * no dynamic route can name another output. A hit stops routing before afterFiles or fallback.
 */
function candidates(store: Store, url: URL, routes: RoutingTables): string[] {
  const { pathname } = url;
  const isOnlyOne =
    routes.middlewareMatchers?.length === 0 &&
    routes.beforeFiles.length === 0 &&
    routes.dynamicRoutes.length === 0 &&
    !pathname.startsWith(`${store.manifest.config.basePath}/_next/data/`) &&
    routes.beforeMiddleware.every((rule) => rule.destination === undefined || redirects(rule)) &&
    namesOf(store).has(pathname);
  return isOnlyOne ? [pathname] : pathnamesFor(store, url);
}

/**
 * What the router is handed for a request: its URL, the names it resolves exactly and the build's
 * tables. In an application with `i18n`, the URL behind the locale Next.js routes it under, and the
 * names and the dynamic routes for wherever routing has the request by then (`handedToRouter`).
 */
export function routerAsk(store: Store, asked: AskedOfRouter): RouterAsk {
  const { buildId, config } = store.manifest;
  const { basePath, i18n: configured } = config;
  const { askedBy, headers, url } = asked;
  if (configured === null || configured === undefined) {
    const routes = routingTables(store, url, asked, { headers });
    return {
      handed: { url, buildId, basePath, pathnames: candidates(store, url, routes), routes },
      readBack: (routed) => landedOnPage(store, withEveryValue(routed)),
    };
  }
  const tables = (at: URL): RoutingTables =>
    routingTables(store, at, asked, { cameAt: url, headers });
  const { i18n, rewrittenTo, settled, ...handed } = handedToRouter(store, configured, {
    askedBy,
    tables,
    url,
  });
  return {
    handed: { ...handed, buildId, basePath, ...(i18n !== undefined && { i18n }) },
    middleware: {
      invokedAt: handed.url.pathname,
      asked: url,
      rewritten: (to) => (to.origin === url.origin ? rewrittenTo(to) : to),
    },
    readBack: (routed) => settled(withEveryValue(routed)),
  };
}
