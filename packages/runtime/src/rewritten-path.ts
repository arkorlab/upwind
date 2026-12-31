import type { Route as RoutingRoute } from '@next/routing';

import { onItsWayOut } from './destination-values.ts';
import { EXTERNAL, redirects } from './routing-routes.ts';

/**
 * Where the rewrites of `next.config` took a request, which routing does not hand back: each carries
 * a mark of where it went. Read off the marks are the query a request had by the time a rule sent it
 * to another origin (`queryRoutedTo`), and the path a rewritten payload was rendered for, as Next.js
 * says it to a client router (`x-nextjs-rewritten-path`), once routing is done with.
 */

/**
 * Where routing leaves the destination of each rewrite it applied, named for the table and the rule:
 * the platform's, never sent (`settleRewrittenPath`).
 */
const REWRITE_MARK = 'x-arkor-rewrite-';
const REWRITE_MARK_NAME = /^x-arkor-rewrite-(?<table>\d+)-(?<rule>\d+)$/u;
/** The tables that rewrite, in the order routing applies them; a middleware runs after the first. */
export const BEFORE_MIDDLEWARE = 0;
export const BEFORE_FILES = 1;
export const AFTER_FILES = 2;
export const FALLBACK = 3;
/** The path a payload was rendered for, when a rewrite changed it (`rewriteHeaders.pathHeader`). */
const REWRITTEN_PATH_HEADER = 'x-nextjs-rewritten-path';
const REWRITTEN_QUERY_HEADER = 'x-nextjs-rewritten-query';

/**
 * The rules of one table, each that rewrites carrying the platform's mark of where it rewrote to,
 * named for the table and the rule: `@next/routing` fills a rule's headers in from its match as it
 * fills its destination in, and applies the rules of a table in order. The mark is the destination
 * itself, filled in with each value as a URL holds it (`keepingValues`), which a header can carry —
 * and its query as it goes on to another origin or a client router.
 */
export function markedRewrites(routes: readonly RoutingRoute[], table: number): RoutingRoute[] {
  return routes.map((route, rule) => {
    const { destination } = route;
    return destination === undefined || redirects(route)
      ? route
      : {
          ...route,
          headers: {
            ...route.headers,
            [`${REWRITE_MARK}${table}-${rule}`]: onItsWayOut(destination),
          },
        };
  });
}

/** A rewrite routing applied: its table, its rule, and the destination its mark was filled in with. */
interface Applied {
  readonly table: number;
  readonly rule: number;
  readonly to: string;
}

/** The rewrites routing applied, by the marks they left on `headers`, in the order it applied them. */
function appliedOn(headers: Headers): Applied[] {
  const applied: Applied[] = [];
  for (const [name, to] of headers) {
    const mark = REWRITE_MARK_NAME.exec(name)?.groups;
    if (mark !== undefined) {
      applied.push({ table: Number(mark['table']), rule: Number(mark['rule']), to });
    }
  }
  return applied.toSorted((a, b) => a.table - b.table || a.rule - b.rule);
}

/**
 * Where the router takes a request at `at` that a rewrite within the application holds for
 * (`applyDestination`): to the path it names, each value of its query set over the request's own.
 */
function rewritten(at: URL, to: string): URL {
  const target = new URL(at);
  const [pathname = '', query] = to.split('?', 2);
  target.pathname = pathname;
  const parameters = new URLSearchParams(query);
  for (const [key, value] of parameters) {
    target.searchParams.set(key, value);
  }
  return target;
}

/**
 * The query a request routed at `from` had by the time a rule sent it to another origin: its own, or
 * the one the middleware rewrote it with, and what the rewrites it went through before then set.
 */
export function queryRoutedTo(
  headers: Headers,
  from: URL,
  middlewareRewrite: URL | undefined,
): string {
  let at = middlewareRewrite ?? from;
  for (const { table, to } of appliedOn(headers)) {
    if (!EXTERNAL.test(to) && (middlewareRewrite === undefined || table !== BEFORE_MIDDLEWARE)) {
      at = rewritten(at, to);
    }
  }
  return at.search;
}

/** Where a run of rewrites ends and the last path and query changes reported to the client. */
interface Followed {
  readonly at: URL;
  readonly path: string | undefined;
  readonly query: string | undefined;
}

function followed(
  rewrites: readonly Applied[],
  from: URL,
  earlier?: Pick<Followed, 'path' | 'query'>,
): Followed | undefined {
  let at = from;
  let path = earlier?.path;
  let query = earlier?.query;
  for (const { to } of rewrites) {
    if (EXTERNAL.test(to)) {
      return undefined;
    }
    const target = rewritten(at, to);
    if (target.pathname !== at.pathname) {
      path = target.pathname;
    }
    // Next compares the destination's search with the search at entry to this phase.
    // The merged query used to route the request also holds unrelated request parameters
    // and loses repeated destination keys. The client needs the destination's search alone.
    const [withoutFragment = ''] = to.split('#', 1);
    const start = withoutFragment.indexOf('?');
    const search = start === -1 ? '' : withoutFragment.slice(start);
    if (search !== from.search) query = search.slice(1);
    at = target;
  }
  return { at, path, query };
}

/**
 * The path a payload was rendered for, where a rewrite changed it, said as Next.js says it: as
 * `x-nextjs-rewritten-path` on the response to a client router's request (`RSC: 1`), the destination
 * of the last rewrite to change the path it was handed (`resolve-routes.ts`; the routes manifest's
 * `rewriteHeaders` asks a platform to). The client reads its route's parameters off that path. A
 * middleware's rewrite that moves the path says its own (`server/web/adapter.ts`), over what any
 * rule before the middleware said; a rule after it says its own over the middleware's — the case
 * Next.js 16.4 fixed: an intercepting route reached through a middleware's rewrite was told of the
 * middleware's path, not its own (`interception-dynamic-segment-middleware`).
 *
 * Read off the marks the rewrites carry (`markedRewrites`), which are taken out whatever the request,
 * each rewrite compared with the path routing had handed it: the one it began with, or where the
 * rewrite before it, or the middleware's, left it. As in Next.js, a rewrite of the query alone says
 * nothing of the path, and nothing is said of a request rewritten to another origin — Next.js says
 * it for one its `clientParamParsingOrigins` admits, which this does not read. In an application with
 * `i18n` a rule is written behind a locale, and `routedFrom` is the path with one in front of it
 * (`handedToRouter`): what is said has it too, as Next.js says it (`/en/dash`).
 */
export function settleRewrittenPath(
  headers: Headers | undefined,
  request: Headers,
  routedFrom: URL,
  middlewareRewrite: URL | undefined,
): void {
  if (headers === undefined) {
    return;
  }
  const applied = appliedOn(headers);
  for (const { table, rule } of applied) {
    headers.delete(`${REWRITE_MARK}${String(table)}-${String(rule)}`);
  }
  // A middleware's rewrite to another origin is answered from there: nothing is said of it.
  if (
    request.get('rsc') !== '1' ||
    (middlewareRewrite !== undefined && middlewareRewrite.origin !== routedFrom.origin)
  ) {
    return;
  }
  const before = followed(
    applied.filter((rewrite) => rewrite.table === BEFORE_MIDDLEWARE),
    routedFrom,
  );
  if (before === undefined) {
    return;
  }
  // A middleware's rewrite that moves the path says its own, which stands over what came before it;
  // one of the query alone says nothing of the path, and leaves what came before it standing.
  const moved =
    middlewareRewrite !== undefined && middlewareRewrite.pathname !== before.at.pathname;
  const changedQuery =
    middlewareRewrite !== undefined && middlewareRewrite.search !== before.at.search;
  const after = followed(
    applied.filter((rewrite) => rewrite.table !== BEFORE_MIDDLEWARE),
    middlewareRewrite ?? before.at,
    {
      path: moved ? undefined : before.path,
      query: changedQuery ? undefined : before.query,
    },
  );
  if (after?.path !== undefined) {
    headers.set(REWRITTEN_PATH_HEADER, after.path);
  }
  if (after?.query !== undefined) {
    headers.set(REWRITTEN_QUERY_HEADER, after.query);
  }
}
