import {
  isPagesDataPathname,
  pageOfDataPathname,
  pagesDataPathnameUnder,
  underBasePath,
} from '@stayingupwind/core/bundle';
import { isPageFile } from '@stayingupwind/core/manifest';
import { localeOfPath, MIDDLEWARE_PREFETCH_HEADER } from '@stayingupwind/core/request';

import { dataPageUrl } from './data-locale.ts';
import { routedAt, routingI18n } from './locale-paths.ts';
import { withoutTrailingSlash } from './name-spellings.ts';
import { withHeadersChanged } from './reframe.ts';
import { fileStatusOf, standsForMiss } from './status-pages.ts';
import { answeringKind, type Store } from './store.ts';

/**
 * Which page a request for a page's props is answered for, as the client's router is told it.
 *
 * In an application with a middleware the router asks for the props of every page it goes to or links
 * to, whether the page has any, to be told what the middleware makes of the path; and it goes by the
 * page the answer names where that is not the one it would find itself.
 */

const HTTP_OK = 200;
const MATCHED_PATH_HEADER = 'x-nextjs-matched-path';
const NEVER_STORED = 'private, no-cache, no-store, max-age=0, must-revalidate';

/**
 * The page a data route answers for, as Next.js names it to the client's router in
 * `x-nextjs-matched-path` (`route-modules/route-module.ts`, `server/base-server.ts`): the page the
 * build defines — `/[...path]` for a member of a dynamic route, not the member — under the locale its
 * route is under, and without the base path. The client reads a member's name back through the base
 * path twice (`getNextPathnameInfo`, then `removeBasePath`, which takes the base path's length off
 * unasked): under `/docs`, the member `/docs/first` came back as `/t`, and the catch-all's query as
 * `["t"]`. A page it is given as a pattern, it resolves from the URL it asked for instead.
 */
export function matchedPathOf(store: Store, route: string): string {
  const { buildId, config } = store.manifest;
  return underBasePath(
    config.basePath,
    pageOfDataPathname(buildId, config.basePath, route) ?? route,
  );
}

/**
 * A client router's prefetch through a middleware, of a page whose props are not static: Next.js
 * renders nothing for it and answers `{}`, marked `x-middleware-skip`, with the page it matched
 * (`server/base-server.ts`); the navigation that follows asks for the props for real. Rendered and
 * answered with the props instead, the prefetch was the navigation's answer as well: the client
 * never asked again, and `getServerSideProps` ran for a link nobody followed.
 */
export function prefetchSkipped(store: Store, route: string): Response {
  return new Response(new TextEncoder().encode('{}'), {
    headers: {
      [MATCHED_PATH_HEADER]: matchedPathOf(store, route),
      'x-middleware-skip': '1',
      'cache-control': NEVER_STORED,
    },
  });
}

/**
 * The props of a prerendered page, naming the page of the build they are of (`matchedPathOf`), under
 * the locale of the member asked for: a page's handler names it where it renders them, and what is
 * kept of a render does not say it.
 *
 * The client's router goes by that name where the page was chosen by what the browser does not see, a
 * rewrite of `next.config` on a request header or an `HttpOnly` cookie. Left to itself it found no
 * page under the path it was sent to, and loaded the whole document instead.
 */
export function namingPage(
  store: Store,
  answer: Response,
  route: string,
  member: string,
): Response {
  if (answer.headers.has(MATCHED_PATH_HEADER)) {
    return answer;
  }
  const { basePath, i18n } = store.manifest.config;
  const locales = i18n?.locales ?? [];
  const { locale } = localeOfPath(underBasePath(basePath, member), locales);
  const page = localeOfPath(matchedPathOf(store, route), locales).pathname;
  const behind = page === '/' ? '' : page;
  return withHeadersChanged(answer, (headers) => {
    headers.set(MATCHED_PATH_HEADER, locale === undefined ? page : `/${locale}${behind}`);
  });
}

/** Whether a route is a page, written out at build or rendered: no error page, file or handler. */
function isPage(store: Store, route: string): boolean {
  if (standsForMiss(store, route) || fileStatusOf(store, route) !== HTTP_OK) {
    return false;
  }
  const file = store.staticFiles.get(route);
  if (file !== undefined) {
    return isPageFile(file.pathname, file.blob.contentType);
  }
  const kind = answeringKind(store, route);
  return kind === 'pages' || kind === 'app-page';
}

/**
 * Whether a route is a page with neither `getStaticProps` nor `getServerSideProps`, in an application
 * whose client asks for the props of one: that is one with a middleware. The build names the props of
 * every page that has any, and none of those may be shown without them.
 */
export function hasNoProps(store: Store, route: string): boolean {
  const { buildId, config, routing } = store.manifest;
  const { basePath } = config;
  if (!routing.shouldNormalizeNextData || isPagesDataPathname(basePath, route)) {
    return false;
  }
  const props = pagesDataPathnameUnder(buildId, basePath, route);
  return (
    !store.prerendersByPathname.has(props) &&
    answeringKind(store, props) === undefined &&
    isPage(store, route)
  );
}

/**
 * The page without props (`hasNoProps`) that a request for some is for, by the URL a middleware left it
 * at: the router looks for the name of its props alone, which the build wrote nothing under.
 * `undefined` for a path that is no such page's.
 */
export function pageWithoutProps(store: Store, at: URL): string | undefined {
  const { manifest } = store;
  const { i18n } = manifest.config;
  const routed =
    i18n === null || i18n === undefined ? at : routedAt(store, routingI18n(i18n), at).url;
  const page = withoutTrailingSlash((dataPageUrl(manifest, routed) ?? routed).pathname);
  return hasNoProps(store, page) ? page : undefined;
}

/**
 * What is answered for such a page: that it is the one, and no props. Next.js renders it and sends the
 * whole document (`server/base-server.ts`), which the client waits for and never reads: a page
 * without props is shown without (`getRouteInfo`, `shared/lib/router/router.ts`). A 404 in its place
 * left the page to be shown all the same, with an error in the browser's console for every link to it.
 */
export function noProps(store: Store, request: Request, page: string): Response {
  return request.headers.has(MIDDLEWARE_PREFETCH_HEADER)
    ? prefetchSkipped(store, page)
    : Response.json(
        {},
        {
          headers: {
            [MATCHED_PATH_HEADER]: matchedPathOf(store, page),
            'cache-control': NEVER_STORED,
          },
        },
      );
}
