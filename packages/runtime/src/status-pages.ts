import { nameUnder, staticFileStatus } from '@stayingupwind/core/manifest';

import type { Store } from './store.ts';

/**
 * The pages Next.js answers with a status of their own, whatever a request came to them by: its error
 * pages, at their own paths, through a rewrite and behind a locale. `next start` answers them so
 * before it renders (`renderToResponseWithComponentsImpl`, `isBlockedPage`); a handler an adapter
 * calls for one renders it like any other page, under a 200.
 */

const HTTP_INTERNAL_ERROR = 500;
const SERVER_ERROR_PAGE = '/500';
/** The pages of a miss: each router's not-found, and the page Next.js renders an error with. */
const MISS_PAGES: ReadonlySet<string> = new Set(['/404', '/_error', '/_not-found']);

/** The name of a route's page, without the application's base path, or the locale it is behind. */
function pageNameOf(store: Store, route: string): string {
  const { basePath, i18n } = store.manifest.config;
  return nameUnder(route, basePath, i18n?.locales ?? []) ?? route;
}

/**
 * Whether the route a request resolved to is there for a miss alone: either router's not-found, which
 * is answered as a path nothing is at, or `/_error`, which Next.js takes for no page at all.
 */
export function standsForMiss(store: Store, route: string): boolean {
  return MISS_PAGES.has(pageNameOf(store, route));
}

/** The status a route's page is answered with whatever rendered it: the server error page's. */
export function statusNamedBy(store: Store, route: string): number | undefined {
  return pageNameOf(store, route) === SERVER_ERROR_PAGE ? HTTP_INTERNAL_ERROR : undefined;
}

/** The status a file of the build is answered with: an error page the build wrote as one, its own. */
export function fileStatusOf(store: Store, route: string): number {
  const { basePath, i18n } = store.manifest.config;
  return staticFileStatus(route, basePath, i18n?.locales);
}
