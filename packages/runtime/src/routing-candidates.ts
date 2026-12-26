import type { ResolveRoutesParams, Route } from '@next/routing';
import { isPagesDataPathname } from '@stayingupwind/core/bundle';
import { encodedNameOf } from '@stayingupwind/core/manifest';

import { escapedNameOf, hasPathname, namesWithSpellings } from './name-spellings.ts';
import { isPattern } from './routing-routes.ts';
import type { RoutingTables } from './routing-tables.ts';
import type { Store } from './store.ts';

type Candidates = Pick<ResolveRoutesParams, 'pathnames' | 'routes'>;

/** A whole literal path with an optional trailing slash as Next.js writes it. A bare dot is a wildcard. */
const LITERAL = /^\^(?<path>(?:[\w/~-]|\\[./-])+)(?<slash>\(\?:\\?\/\)\?|\\?\/\?)?\$$/u;
/** A mandatory first segment and slash before a group, as in ^/blog/([^/]+?)(?:/)?$. */
const SEGMENT = /^\^\\?\/(?<segment>(?:[\w~-]|\\[.-])+)\\?\/\(/u;
const UNESCAPE = /\\([./-])/gu;
const DIRECT = /^\/[\w./~-]*$/u;
const DOT_SEGMENT = /\/\.{1,2}(?:\/|$)/u;

interface RuleIndex {
  readonly literals: Map<string, number[]>;
  readonly segments: Map<string, number[]>;
  readonly patterns: number[];
  readonly otherRules: Route[];
}

const indexes = new WeakMap<Route[], RuleIndex>();

function add(index: Map<string, number[]>, path: string, position: number): void {
  const list = index.get(path);
  if (list === undefined) index.set(path, [position]);
  else list.push(position);
}

/**
 * A top-level alternative can bypass the prefix. Leave any alternation to the router, and
 * malformed patterns as well, so an invalid rule still fails at the same point in routing.
 */
function firstSegment(source: string): string | undefined {
  const segment = SEGMENT.exec(source)?.groups?.['segment'];
  return segment !== undefined && !source.includes('|') && isPattern(source)
    ? segment.replaceAll(UNESCAPE, '$1').toLowerCase()
    : undefined;
}

/** The router matches sources case-insensitively. Only the build's ASCII literals become keys. */
function indexOf(rules: Route[]): RuleIndex {
  let index = indexes.get(rules);
  if (index !== undefined) return index;
  index = { literals: new Map(), segments: new Map(), patterns: [], otherRules: [] };
  for (const [position, rule] of rules.entries()) {
    const groups = LITERAL.exec(rule.sourceRegex)?.groups;
    const path = groups?.['path']?.replaceAll(UNESCAPE, '$1').toLowerCase();
    if (path !== undefined) {
      add(index.literals, path, position);
      if (groups?.['slash'] !== undefined) add(index.literals, `${path}/`, position);
      continue;
    }
    const segment = firstSegment(rule.sourceRegex);
    if (segment === undefined) {
      index.patterns.push(position);
      index.otherRules.push(rule);
    } else {
      add(index.segments, segment, position);
    }
  }
  indexes.set(rules, index);
  return index;
}

function segmentPositions(segments: RuleIndex['segments'], key: string): number[] {
  if (segments.size === 0) return [];
  const end = key.indexOf('/', 1);
  return end === -1 ? [] : (segments.get(key.slice(1, end)) ?? []);
}

/**
 * Keep every general pattern interleaved with the literals for the requested path. The router
 * still judges their expressions and conditions. The marks stay on the original rule objects.
 */
function candidatesFor(rules: Route[], key: string): Route[] {
  if (rules.length === 0) return rules;
  const { literals, segments, patterns, otherRules } = indexOf(rules);
  const grouped = segmentPositions(segments, key);
  const general = patterns.length + grouped.length;
  // If general patterns dominate, rebuilding most of the table would cost another scan.
  if (general > rules.length - general) return rules;
  const positions = literals.get(key) ?? [];
  if (positions.length === 0 && grouped.length === 0) return otherRules;
  const ordered =
    general === 0 ? positions : [...patterns, ...grouped, ...positions].toSorted((a, b) => a - b);
  const candidates: Route[] = [];
  for (const position of ordered) {
    const rule = rules[position];
    if (rule !== undefined) candidates.push(rule);
  }
  return candidates;
}

/**
 * A rewrite to an unknown path can keep going under that new name, so neither this list nor
 * the next can be narrowed in that case. A known, fixed path will resolve immediately when
 * the rule matches. Substitutions in the query cannot change that path.
 */
function directTargets(store: Store, rules: Route[], names: string[]): boolean {
  for (const { destination } of rules) {
    if (destination === undefined) continue;
    const query = destination.indexOf('?');
    const target = query === -1 ? destination : destination.slice(0, query);
    if (!DIRECT.test(target) || DOT_SEGMENT.test(target) || !hasPathname(store.pathnames, target)) {
      return false;
    }
    names.push(target);
  }
  return true;
}

/** Rules ahead of the filesystem check may rewrite the URL for every rule that follows. */
function aheadFor(routes: RoutingTables, key: string): RoutingTables | undefined {
  const beforeMiddleware = candidatesFor(routes.beforeMiddleware, key);
  const beforeFiles = candidatesFor(routes.beforeFiles, key);
  if (
    beforeMiddleware.some((rule) => rule.destination !== undefined) ||
    beforeFiles.some((rule) => rule.destination !== undefined)
  ) {
    return undefined;
  }
  if (beforeMiddleware === routes.beforeMiddleware && beforeFiles === routes.beforeFiles) {
    return routes;
  }
  return { ...routes, beforeMiddleware, beforeFiles };
}

/**
 * Only shorten the lookup when the path cannot change before the filesystem check. The router
 * still judges headers and redirects. An escaped page needs the ordinary spelling lookup.
 */
function checksOriginalPath(store: Store, pathname: string, routes: RoutingTables): boolean {
  const { basePath, i18n } = store.manifest.config;
  return (
    routes.middlewareMatchers?.length === 0 &&
    (i18n === undefined || i18n === null) &&
    !pathname.includes('%') &&
    !isPagesDataPathname(basePath, pathname)
  );
}

/**
 * The pathnames the router resolves by name for a request: the store's, each with its escaped
 * spellings (`namesWithSpellings`), and the request's own spelling of one of them escaped
 * (`escapedNameOf`); a spelling resolves to the name it spells (`resolvedOf`). Next.js's
 * filesystem check looks a path up as it came and then decoded (`getItem`); `@next/routing`
 * matches the names it is handed as they are, so a member of a route built with
 * `dynamicParams = false`, which resolves by its own name alone, asked for escaped —
 * `/sticks%20%26%20stones`, `/%E8%A8%98%E4%BA%8B` — answered 404 (`prerender-encoding`).
 */
export function pathnamesFor(store: Store, url: URL): string[] {
  const { pathname } = url;
  const names = namesWithSpellings(store);
  return escapedNameOf(store, pathname) === undefined || hasPathname(names, pathname)
    ? names
    : [...names, pathname];
}

/** Dynamic routes can also match an exact page. Keep every template if any can match. */
function withoutRewrite(
  store: Store,
  url: URL,
  routes: RoutingTables,
  pathnames: string[],
): Candidates {
  if (routes.dynamicRoutes.length === 0) return { routes, pathnames };
  const dynamicRoutes = candidatesFor(routes.dynamicRoutes, url.pathname.toLowerCase());
  return {
    routes: dynamicRoutes === routes.dynamicRoutes ? routes : { ...routes, dynamicRoutes },
    pathnames: dynamicRoutes.length === 0 ? pathnames : pathnamesFor(store, url),
  };
}

/** An unfiltered phase is already a full scan. Avoid walking it twice to collect destinations. */
function laterRules(
  store: Store,
  rules: Route[],
  key: string,
  targets: string[],
): Route[] | undefined {
  if (rules.length === 0) return rules;
  const selected = candidatesFor(rules, key);
  return selected !== rules && directTargets(store, selected, targets) ? selected : undefined;
}

/**
 * A miss can reach either later phase. A fallback that can continue on a different path only
 * needs its own table in full. A rewrite in afterFiles can change the path for both phases.
 */
function afterMiss(store: Store, url: URL, routes: RoutingTables): Candidates {
  const key = url.pathname.toLowerCase();
  const targets: string[] = [];
  const afterFiles = laterRules(store, routes.afterFiles, key, targets);
  if (afterFiles === undefined) return { routes, pathnames: pathnamesFor(store, url) };
  const fallback = laterRules(store, routes.fallback, key, targets);
  if (fallback === undefined) {
    return { routes: { ...routes, afterFiles }, pathnames: pathnamesFor(store, url) };
  }
  const narrowed = { ...routes, afterFiles, fallback };
  if (targets.length === 0) return withoutRewrite(store, url, narrowed, []);
  // The router also checks dynamic routes against the rewritten path.
  return {
    routes: narrowed,
    pathnames: routes.dynamicRoutes.length === 0 ? targets : pathnamesFor(store, url),
  };
}

/** The router scans its lists in order. Offer only the names and rules it can reach. */
export function routingCandidates(store: Store, url: URL, routes: RoutingTables): Candidates {
  const { pathname } = url;
  if (!checksOriginalPath(store, pathname, routes)) {
    return { routes, pathnames: pathnamesFor(store, url) };
  }
  const earlier =
    routes.beforeMiddleware.length === 0 && routes.beforeFiles.length === 0
      ? routes
      : aheadFor(routes, pathname.toLowerCase());
  if (earlier === undefined) return { routes, pathnames: pathnamesFor(store, url) };
  if (hasPathname(store.pathnames, pathname)) {
    return withoutRewrite(store, url, earlier, [pathname]);
  }
  // Only a miss can name a public file by its unescaped spelling, such as /icon@2x.png
  // for /icon%402x.png. A page actually named /icon@2x.png takes precedence.
  if (encodedNameOf(pathname, store.manifest.config.basePath) !== undefined) {
    return { routes: earlier, pathnames: pathnamesFor(store, url) };
  }
  if (routes.afterFiles.length === 0 && routes.fallback.length === 0) {
    return withoutRewrite(store, url, earlier, []);
  }
  return afterMiss(store, url, earlier);
}
