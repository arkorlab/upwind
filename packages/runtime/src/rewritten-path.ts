import type { ResolveRoutesResult, Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { RSC_CACHE_BUSTING_QUERY, withoutPathPrefix } from '@stayingupwind/core/request';

import { onItsWayOut } from './destination-values.ts';
import { queryPairs, renderQuery, sameQuery } from './render-query.ts';
import { EXTERNAL, redirects } from './routing-routes.ts';

/**
 * Where the rewrites of `next.config` took a request, which routing does not hand back: each carries
 * a mark of where it went. Read off the marks are the query a request had by the time a rule sent it
 * to another origin (`queryRoutedTo`), and the path and the query a rewritten payload was rendered
 * for, as Next.js says them to a client router (`x-nextjs-rewritten-path`,
 * `x-nextjs-rewritten-query`), once routing is done with.
 */

/**
 * Where routing leaves the destination of each rewrite it applied, named for the table and the rule:
 * the platform's, never sent (`settleRewrittenPath`).
 */
const REWRITE_MARK = 'x-arkor-rewrite-';
const REWRITE_MARK_NAME = /^x-arkor-rewrite-(?<table>\d+)-(?<rule>\d+)$/u;
/**
 * Where a rewrite that gives a key of its query several values leaves its destination a second time,
 * as the application reads it (`withEveryValue`), which the other mark does not hold where a value was
 * read off the request (`onItsWayOut`).
 */
const REPEATED_MARK = `${REWRITE_MARK}repeated-`;
/**
 * Where a rewrite says which of those keys `next build` added for a parameter a request may repeat or
 * leave out, and what stands between two of its values, as a query (`path=%2F`, for `/blog/:path*`).
 */
const ADDED_MARK = `${REWRITE_MARK}added-`;
/** The tables that rewrite, in the order routing applies them; a middleware runs after the first. */
export const BEFORE_MIDDLEWARE = 0;
export const BEFORE_FILES = 1;
export const AFTER_FILES = 2;
export const FALLBACK = 3;
/** The path a payload was rendered for, when a rewrite changed it (`rewriteHeaders.pathHeader`). */
const REWRITTEN_PATH_HEADER = 'x-nextjs-rewritten-path';
/** The query it was rendered for, when a rewrite changed it (`rewriteHeaders.queryHeader`). */
const REWRITTEN_QUERY_HEADER = 'x-nextjs-rewritten-query';

/**
 * The rules of one table, each that rewrites carrying the platform's mark of where it rewrote to,
 * named for the table and the rule: `@next/routing` fills a rule's headers in from its match as it
 * fills its destination in, and applies the rules of a table in order. The mark is the destination
 * itself, filled in with each value as a URL holds it (`keepingValues`), which a header can carry —
 * and its query as it goes on to another origin, which is the one thing the query is read for.
 * `written` has the bundle's rules the table was made of, each at its place.
 */
export function markedRewrites(
  routes: readonly RoutingRoute[],
  table: number,
  written: readonly Pick<Route, 'added'>[],
): RoutingRoute[] {
  return routes.map((route, rule) => {
    const { destination } = route;
    if (destination === undefined || redirects(route)) {
      return route;
    }
    const at = `${table}-${rule}`;
    const added = new URLSearchParams(written[rule]?.added).toString();
    const repeated = added !== '' || repeatsKey(destination);
    return {
      ...route,
      headers: {
        ...route.headers,
        [`${REWRITE_MARK}${at}`]: onItsWayOut(destination),
        ...(repeated && { [`${REPEATED_MARK}${at}`]: destination }),
        ...(added !== '' && { [`${ADDED_MARK}${at}`]: added }),
      },
    };
  });
}

/** The query of a rewrite's destination within the application. */
function parametersOf(destination: string): URLSearchParams {
  const [, query] = destination.split('?', 2);
  return new URLSearchParams(query);
}

/** Whether a destination's query gives a key more than one value. */
function repeatsKey(destination: string): boolean {
  const keys = [...parametersOf(destination).keys()];
  return new Set(keys).size < keys.length;
}

/** A rewrite routing applied: its table, its rule, and the destination its mark was filled in with. */
interface Applied {
  readonly table: number;
  readonly rule: number;
  readonly to: string;
}

/** The rewrites routing says it applied, in the order it applied them. */
function appliedRewrites(headers: Headers): Applied[] {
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
 * What routing came to, with every value a rewrite gives a key of the query, as Next.js hands them to
 * the page (`prepareDestination`). `@next/routing` sets each pair of a destination's query over the
 * one before it (`applyDestination`): `/user?from=one&from=two` came to the page as `from=two`. A
 * parameter that repeats, added to the query of its rule, is a list there, were it of one value:
 * `/blog/a`, of `/blog/:path*` to `/page`, has the page read `['a']`.
 *
 * `resolvedQuery` has what the query is as the text of a URL, where a parameter `next build` added is
 * all the request's path held for it (`path=a/b`), empty where that is nothing.
 *
 * A key holds what the last rewrite to set it gave it, and nothing a dynamic route names its
 * parameters by is a key a rule sets.
 */
export function withEveryValue(routed: ResolveRoutesResult): ResolveRoutesResult {
  const { invocationTarget: target, resolvedHeaders: headers } = routed;
  if (target === undefined || headers === undefined) {
    return routed;
  }
  const lists = new Map<string, string[]>();
  const texts = new Map<string, string>();
  for (const { table, rule, to } of appliedRewrites(headers)) {
    const at = `${table}-${rule}`;
    const parameters = parametersOf(headers.get(`${REPEATED_MARK}${at}`) ?? to);
    const added = new URLSearchParams(headers.get(`${ADDED_MARK}${at}`) ?? '');
    for (const key of parameters.keys()) {
      const values = parameters.getAll(key);
      // A single value is the router's own, which has it as the application reads it.
      lists.delete(key);
      texts.delete(key);
      if (values.length > 1 || (added.get(key) ?? '') !== '') {
        lists.set(key, values);
      }
    }
    for (const [key, between] of added) {
      texts.set(key, parameters.getAll(key).join(between));
    }
  }
  if (lists.size === 0 && texts.size === 0) {
    return routed;
  }
  const query = { ...target.query, ...Object.fromEntries(lists) };
  const resolvedQuery = { ...query, ...Object.fromEntries(texts) };
  return { ...routed, resolvedQuery, invocationTarget: { ...target, query } };
}

/**
 * Where Next.js takes a request at `at` that a rewrite within the application holds for
 * (`prepareDestination`): to the path it names, with what its query gives a key in place of what the
 * request held under it.
 */
function rewritten(at: URL, to: string): URL {
  const target = new URL(at);
  const [pathname = ''] = to.split('?', 1);
  target.pathname = pathname;
  const { searchParams } = target;
  const given = new Set<string>();
  for (const [key, value] of parametersOf(to)) {
    if (given.has(key)) {
      searchParams.append(key, value);
    } else {
      searchParams.set(key, value);
      given.add(key);
    }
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
  for (const { table, to } of appliedRewrites(headers)) {
    if (!EXTERNAL.test(to) && (middlewareRewrite === undefined || table !== BEFORE_MIDDLEWARE)) {
      at = rewritten(at, to);
    }
  }
  return at.search;
}

/**
 * Where a run of rewrites ends from `from`, and the path the last of them to change it changed it to
 * (`said`, where none did); `undefined` where one of them sends the request to another origin.
 */
function followed(
  rewrites: readonly Applied[],
  from: URL,
  said: string | undefined,
): { readonly at: URL; readonly said: string | undefined } | undefined {
  let at = from;
  let last = said;
  for (const { to } of rewrites) {
    if (EXTERNAL.test(to)) {
      return undefined;
    }
    const target = rewritten(at, to);
    if (target.pathname !== at.pathname) {
      last = target.pathname;
    }
    at = target;
  }
  return { at, said: last };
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
 * each rewrite compared with the path routing had handed it: the one it began with — behind its
 * locale in an application with `i18n`, where every rule leads to a path behind one — or where the
 * rewrite before it, or the middleware's, left it. As in Next.js, a rewrite of the query alone says
 * nothing of the path, and nothing is said of a request rewritten to another origin — Next.js says
 * it for one its `clientParamParsingOrigins` admits, which this does not read.
 *
 * What is said is the page's own path, as a middleware's rewrite says it: without the base path, and
 * without a locale the page's path does not hold. Next.js's own server says a rule's destination
 * with both, and its client, which counts the segments of what it is told (`getRenderedPathname`),
 * took `dyn` for the `id` of `/docs/dyn/5` until the page's own render came.
 */
function settleRewrittenPath(
  { resolvedHeaders: headers, invocationTarget }: ResolveRoutesResult,
  request: Headers,
  { basePath, from: routedFrom, rewrite: middlewareRewrite }: Rewriting,
): void {
  if (headers === undefined) {
    return;
  }
  const inOrder = appliedRewrites(headers);
  for (const { table, rule } of inOrder) {
    headers.delete(`${REWRITE_MARK}${table}-${rule}`);
    headers.delete(`${REPEATED_MARK}${table}-${rule}`);
    headers.delete(`${ADDED_MARK}${table}-${rule}`);
  }
  // A middleware's rewrite to another origin is answered from there: nothing is said of it.
  if (
    request.get('rsc') !== '1' ||
    (middlewareRewrite !== undefined && middlewareRewrite.origin !== routedFrom.origin)
  ) {
    return;
  }
  const before = followed(
    inOrder.filter((rewrite) => rewrite.table === BEFORE_MIDDLEWARE),
    routedFrom,
    undefined,
  );
  if (before === undefined) {
    return;
  }
  // A middleware's rewrite that moves the path says its own, which stands over what came before it;
  // one of the query alone says nothing of the path, and leaves what came before it standing.
  const moved =
    middlewareRewrite !== undefined && middlewareRewrite.pathname !== before.at.pathname;
  const heldOver = moved ? undefined : before.said;
  const after = followed(
    inOrder.filter((rewrite) => rewrite.table !== BEFORE_MIDDLEWARE),
    middlewareRewrite ?? before.at,
    heldOver,
  );
  if (after?.said !== undefined) {
    const landed = invocationTarget?.pathname ?? after.said;
    headers.set(REWRITTEN_PATH_HEADER, withoutPathPrefix(landed, basePath));
  }
}

/** Where a request was, for what is said of the rewrites routing applied to it (`settleRewrites`). */
interface Rewriting {
  readonly basePath: string;
  /** The URL the client asked for. */
  readonly asked: URL;
  /** The URL routing began with. */
  readonly from: URL;
  /** The one a middleware rewrote it to. */
  readonly rewrite: URL | undefined;
}

/**
 * What routing came to, with what it says of the rewrites it applied settled
 * (`settleRewrittenPath`, `settleRewrittenQuery`), and nothing said of a request it sends to another
 * origin, whose own answer says what that origin rendered.
 */
export function settleRewrites(routed: ResolveRoutesResult, request: Headers, at: Rewriting): void {
  const { resolvedHeaders, externalRewrite } = routed;
  settleRewrittenPath(routed, request, at);
  if (externalRewrite === undefined) {
    settleRewrittenQuery(routed, request, at.asked);
  } else {
    resolvedHeaders?.delete(REWRITTEN_PATH_HEADER);
    resolvedHeaders?.delete(REWRITTEN_QUERY_HEADER);
  }
}

/**
 * The query a payload was rendered with, where a rewrite changed it, said as Next.js says it: as
 * `x-nextjs-rewritten-query` on the response to a client router's request (`RSC: 1`). The client keeps
 * a page's payload under the query it was rendered with, and takes that for the one of the URL it
 * asked for where nothing says otherwise: two links rewritten to one page, apart by a query their
 * rules add alone (`/u/bob` and `/u/alice`, of `/user?name=:name`), were then kept as one, and the
 * second showed the first's page.
 *
 * What is said is the whole query the page was rendered with, which routing ended on, and `askedFor`
 * is the URL the client asked for: a middleware's rewrite says its own query (`server/web/adapter.ts`),
 * which a rule after it may have added to. Next.js's own server says the query of the rule's
 * destination alone, so that `/u/bob?page=1` and `/u/bob?page=2` are one page to its client.
 *
 * A list is said as the one text the path held it as (`path=a/b`), which tells pages apart in every
 * version: of a key given twice, the client of Next.js 16.2 reads the last value alone, and showed
 * `/blog/a/b` for `/blog/c/b`. A parameter the path left out is not said as empty, for the page is
 * rendered with what the request's own query has under that name.
 */
function settleRewrittenQuery(routed: ResolveRoutesResult, request: Headers, askedFor: URL): void {
  const { resolvedHeaders, invocationTarget, resolvedQuery = {} } = routed;
  if (
    resolvedHeaders === undefined ||
    invocationTarget === undefined ||
    request.get('rsc') !== '1'
  ) {
    return;
  }
  const texts = Object.entries(resolvedQuery).filter(([, text]) => text !== '');
  const rendered = renderQuery({ ...invocationTarget.query, ...Object.fromEntries(texts) });
  Reflect.deleteProperty(rendered, RSC_CACHE_BUSTING_QUERY);
  const asked = new URLSearchParams(askedFor.search);
  asked.delete(RSC_CACHE_BUSTING_QUERY);
  if (resolvedHeaders.has(REWRITTEN_QUERY_HEADER) || !sameQuery(asked, rendered)) {
    resolvedHeaders.set(REWRITTEN_QUERY_HEADER, queryPairs(rendered));
  }
}
