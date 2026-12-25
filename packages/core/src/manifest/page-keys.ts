import { compiledRules, patternOf } from '../request/compiled-patterns.ts';
import { testWithin } from '../request/pattern-budget.ts';
import { asksForName } from './asked-names.ts';
import { builtNameOf } from './built-names.ts';
import { literalDocumentPath } from './rewrite-path.ts';
import type { DynamicRoute, ProjectManifest, RouteEntry } from './schema.ts';
import { spellsPrefixOf } from './spelled-prefix.ts';

/**
 * What of a manifest tells a page of its own from a member of a dynamic route, and what its router
 * reads of a path as written.
 */
export type PagesOfTheirOwn = Pick<
  ProjectManifest,
  'dynamicRoutes' | 'filesystemPages' | 'spelledPrefix' | 'spelledSegments'
>;

/**
 * Finding a page Next.js built by the path a request asks for it by, as Next.js finds it: in the
 * records of what it built that the edge reads — its routes, the pathnames it resolves exactly,
 * the Functions those are in.
 */

/** `pathname` decoded whole, or `undefined` where an escape in it is no escape. */
function decodedWhole(pathname: string): string | undefined {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
}

/**
 * Whether a pathname may be a member of a dynamic route: one of the routes' patterns matches it. A
 * pattern that cannot be asked — one that does not compile, or would cost more than a test is
 * allowed — is taken to match, so that a member is never taken for a page of its own.
 */
function mayBeMember(
  dynamicRoutes: readonly DynamicRoute[] | undefined,
  pathname: string,
): boolean {
  if (dynamicRoutes === undefined) {
    return false;
  }
  return compiledRules(dynamicRoutes).some((compiled) => {
    try {
      return testWithin(patternOf(compiled), pathname);
    } catch {
      return true;
    }
  });
}

/**
 * Whether a key is a page of its own: one the manifest lists as such (`filesystemPages`), or one no
 * dynamic route's pattern matches, and so no member of one.
 */
export function isOwnPage(manifest: PagesOfTheirOwn, key: string): boolean {
  return (
    (manifest.filesystemPages !== undefined && Object.hasOwn(manifest.filesystemPages, key)) ||
    !mayBeMember(manifest.dynamicRoutes, key)
  );
}

/**
 * Whether every dynamic route's pattern takes `pathname` where it takes `key`, and none where it does
 * not, as the router matches them, without regard to case: what of the two is written otherwise is a
 * value in each, and the router tries the same routes for both.
 */
export function matchedAlike(
  dynamicRoutes: readonly DynamicRoute[] | undefined,
  pathname: string,
  key: string,
): boolean {
  return compiledRules(dynamicRoutes ?? [], 'i').every((compiled) => {
    const pattern = patternOf(compiled);
    return testWithin(pattern, pathname) === testWithin(pattern, key);
  });
}

/**
 * The key `record` holds a pathname under, however the path spells it. Where no delimiter is
 * escaped, the path is read as spelled and then decoded, as it always was. Where one is, the
 * readings differ, and the order is that of Next.js's filesystem check, which finds a page of its
 * own (`isOwnPage`) as spelled and then decoded whole, ahead of any dynamic route (`getItem`,
 * `server/lib/router-utils/filesystem.ts`); a dynamic route then finds a member as spelled, or by
 * its built name (`builtNameOf`), reading an escaped slash as part of the value it is in.
 * `/docs/a%2fb` is the member `/docs/a%2Fb` (the value `a/b`), `/docs/c%2Fd` no member of a route
 * at `/docs/c/d`, and `/docs/a%2Fb` the page `/docs/a/b` where that is a page of its own. Decoded
 * whole for a member, an escaped slash was a separator, and the request was answered as another
 * page. Only a pathname with an escaped delimiter asks the dynamic routes' patterns anything.
 *
 * What the check finds decoded, Next.js's server renders by the path as it is written alone: which
 * page a path asks for is `servedPageKey`'s to say.
 *
 * A manifest from before the pages of their own were listed is read as it was then, as spelled and
 * then decoded whole: it is a build whose Functions find a page so.
 *
 * Whichever reading finds it, a page found by decoding the path is the request's only where the
 * path writes the base path and the locale in front of the page as the router reads them, as
 * written (`spellsPrefixOf`): the router finds no locale in front of `/%65n/about`, and no page
 * `/en/about` for it.
 */
export function pageKeyOf(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  if (!pathname.includes('%')) {
    return Object.hasOwn(record, pathname) ? pathname : undefined;
  }
  const key = decodedPageKey(record, pathname, manifest);
  return key === undefined ||
    key === pathname ||
    spellsPrefixOf(manifest.spelledPrefix, pathname, key)
    ? key
    : undefined;
}

/** The key `pageKeyOf` finds a pathname with an escape in it under, before the prefix is asked. */
function decodedPageKey(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  const decoded = decodedWhole(pathname);
  if (manifest.filesystemPages === undefined) {
    return memberKey(record, pathname, decoded);
  }
  const built = builtNameOf(pathname);
  if (decoded !== built) {
    const own = [pathname, decoded].find(
      (key) => key !== undefined && Object.hasOwn(record, key) && isOwnPage(manifest, key),
    );
    if (own !== undefined) {
      return own;
    }
  }
  return memberKey(record, pathname, built);
}

/** The key of a member, or of a page where the readings agree: as spelled, or by its other name. */
function memberKey(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  other: string | undefined,
): string | undefined {
  if (Object.hasOwn(record, pathname)) {
    return pathname;
  }
  return other !== undefined && Object.hasOwn(record, other) ? other : undefined;
}

/**
 * The key `record` holds the page a pathname asks for under: the one `pageKeyOf` finds, where the
 * path is a spelling the router finds that page by (`asksForName`). What the edge answers a request
 * with itself is found so, and a page found by any other spelling is left to the deployment's
 * Function, which knows its routes, to answer or to refuse.
 *
 * What tells which Function a request goes to reads a path by `pageKeyOf` alone, and which gate it
 * is asked of by every reading there is (`gateFor`): a Function built before its own reading told the
 * spellings apart answers each of them.
 */
export function servedPageKey(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  const key = pageKeyOf(record, pathname, manifest);
  return key === undefined ||
    key === pathname ||
    manifest.spelledSegments === undefined ||
    asksForName(pathname, key, manifest.spelledSegments)
    ? key
    : undefined;
}

/** The names of the pages a manifest finds before it matches a dynamic route. */
function namedPages(manifest: ProjectManifest): Readonly<Record<string, unknown>> | undefined {
  return manifest.routeBodies === undefined && manifest.staticPages === undefined
    ? manifest.routes
    : manifest.exactPathnames;
}

/** The exact page key the router would select before dynamic route matching, by any spelling. */
export function exactRouteKey(manifest: ProjectManifest, pathname: string): string | undefined {
  const named = namedPages(manifest);
  return named === undefined ? undefined : pageKeyOf(named, pathname, manifest);
}

/** The same, of a page the edge answers with itself (`servedPageKey`). */
function servedRouteKey(manifest: ProjectManifest, pathname: string): string | undefined {
  const named = namedPages(manifest);
  return named === undefined ? undefined : servedPageKey(named, pathname, manifest);
}

/**
 * Whether a pathname Next.js resolves exactly, with no shell, is what was asked for, found as a
 * route is (`pageKeyOf`). Read as spelled alone, an escaped request for such a page passed this
 * guard to a dynamic class that matched the escapes, and the class's shell was served where
 * Next.js serves the page.
 *
 * So is a page with a shell of its own, where a path reads as it by a spelling the edge answers
 * nothing by (`servedPageKey`): which of the two a path like that asks for, the page or a member of
 * the class, is the Function's to say, and it resumes the member `/blog/%6Fne` from the page `one`
 * the build made.
 */
export function isExactPathname(manifest: ProjectManifest, pathname: string): boolean {
  const { exactPathnames, routes, spelledSegments } = manifest;
  return (
    (exactPathnames !== undefined && pageKeyOf(exactPathnames, pathname, manifest) !== undefined) ||
    (spelledSegments !== undefined &&
      pathname.includes('%') &&
      pageKeyOf(routes, pathname, manifest) !== undefined)
  );
}

/**
 * Exact-match route lookup (case-sensitive, no trailing-slash normalization), of the pathname as
 * the request spelled it and then as Next.js finds the page it asks for (`servedPageKey`). A route is
 * named by the spelling a request asks for it by — behind the slash, for an application that
 * keeps its pages there — so the other spelling finds nothing, and is Next.js's to redirect.
 */
export function findRouteEntry(
  manifest: ProjectManifest,
  pathname: string,
): RouteEntry | undefined {
  const key = servedRouteKey(manifest, pathname);
  return key === undefined ? undefined : manifest.routes[key];
}

/** The concrete resumable page a literal prefix substitution names, including an escaped UTF-8 name. */
export function documentRewriteEntry(
  manifest: ProjectManifest,
  pathname: string,
): RouteEntry | undefined {
  // Reject escaped separators before pageKeyOf: the literal and built names cannot disagree on
  // segment boundaries, so the lookup never has to consult dynamic patterns to choose between them.
  if (!literalDocumentPath(pathname)) return undefined;
  const key = servedRouteKey(manifest, pathname);
  if (key === undefined || !Object.hasOwn(manifest.routes, key)) return undefined;
  const entry = manifest.routes[key];
  return entry?.pathname === key && entry.cache?.delivery === 'resume' ? entry : undefined;
}

/** The concrete, proved page configured as the likely destination of middleware at the root. */
export function rootRewriteEntry(manifest: ProjectManifest): RouteEntry | undefined {
  const pathname = manifest.rootRewriteHint;
  if (pathname === undefined || !Object.hasOwn(manifest.routes, pathname)) return undefined;
  const entry = manifest.routes[pathname];
  return entry?.pathname === pathname ? entry : undefined;
}
