import type { ResolveRoutesParams, ResolveRoutesResult } from '@next/routing';
import { urlAt } from '@stayingupwind/core/request';

import { namesFor, readBack } from './locale-names.ts';
import { routedAt, routingI18n } from './locale-paths.ts';
import { casedRoutes, routingTables } from './routing-tables.ts';
import { pathnamesFor } from './routing.ts';
import type { Store } from './store.ts';

/** What `@next/routing` is asked about a request's path, and how its answer is read. */

/** A request's path, as routing is asked for it. */
export interface AskedOfRouter {
  readonly url: URL;
  /** The URL the client asked by, where a middleware the edge ran rewrote the request to `url`. */
  readonly askedBy?: URL | undefined;
  readonly skipMiddleware: boolean;
  readonly skipHeaderRules: boolean;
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
  /** The URL Next.js's own router begins at. */
  readonly from: URL;
  /** In an application with `i18n` alone. */
  readonly middleware?: MiddlewareAsk;
  /** What the router came to, as the build names it. */
  readonly readBack: (routed: ResolveRoutesResult) => ResolveRoutesResult;
}

/**
 * What the router is handed for a request: its URL, the names it resolves exactly and the build's
 * tables. In an application with `i18n`, the URL behind the locale Next.js routes it under
 * (`routedAt`), and the names and the dynamic routes for that path (`namesFor`), which a middleware's
 * rewrite may change: the router reads both as it goes, the names by the array and the routes by the
 * object it was handed.
 */
export function routerAsk(store: Store, asked: AskedOfRouter): RouterAsk {
  const { buildId, config } = store.manifest;
  const { basePath, i18n } = config;
  const { askedBy, skipHeaderRules, skipMiddleware, url } = asked;
  if (i18n === null || i18n === undefined) {
    const routes = routingTables(store, skipMiddleware, url, skipHeaderRules);
    return {
      handed: { url, buildId, basePath, pathnames: pathnamesFor(store, url), routes },
      from: url,
      readBack: (routed) => routed,
    };
  }
  const locales = routingI18n(i18n);
  const client = askedBy ?? url;
  const { locale } = routedAt(store, locales, client);
  const begin = (from: URL, rewritten: boolean) => {
    const { pathname } = from;
    const at = { ...routedAt(store, locales, from, rewritten ? locale : undefined), pathname };
    const named = { asked: client.pathname, pathname, rewritten };
    return { at, names: namesFor(store, i18n, at, named) };
  };
  let { at, names } = begin(url, askedBy !== undefined);
  const { from } = at;
  const routes = {
    ...routingTables(store, skipMiddleware, at.url, skipHeaderRules),
    dynamicRoutes: casedRoutes(names.dynamicRoutes),
  };
  // The request's own, where a middleware may have the names of another path put in it.
  const pathnames =
    routes.middlewareMatchers?.length === 0 ? names.pathnames : [...names.pathnames];
  return {
    handed: { url: at.url, buildId, basePath, i18n: locales, pathnames, routes },
    from,
    middleware: {
      invokedAt: at.began,
      asked: url,
      rewritten: (to) => {
        if (to.origin !== url.origin) {
          return to;
        }
        ({ at, names } = begin(to, true));
        pathnames.length = 0;
        for (const name of names.pathnames) pathnames.push(name);
        routes.dynamicRoutes = casedRoutes(names.dynamicRoutes);
        // The root's locale as well, which the router puts there only as it begins.
        return urlAt(to, at.began);
      },
    },
    readBack: (routed) => readBack(store, names, at, routed),
  };
}
