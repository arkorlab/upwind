import type { PageSlash } from '../paas/middleware.ts';
import { compiledRules, patternOf, routeFlagsOf } from '../request/compiled-patterns.ts';
import { testWithin } from '../request/pattern-budget.ts';
import { builtNameOf, isPagePath } from './built-names.ts';
import { literalDocumentPath } from './rewrite-path.ts';
import type { DynamicRoute, ProjectManifest, RouteEntry } from './schema.ts';
import { spellsPrefixOf } from './spelled-prefix.ts';
import { namesNoFile, withoutTrailingSlash } from './trailing-slash.ts';

/**
 * What of a manifest tells a page of its own from a member of a dynamic route, and what its router
 * reads of a path as written.
 */
export type PagesOfTheirOwn = Pick<
  ProjectManifest,
  | 'dynamicRoutes'
  | 'filesystemPages'
  | 'routesAsWritten'
  | 'spelledPrefix'
  | 'staticFileTrailingSlash'
>;

/**
 * Finding a page Next.js built by the path a request asks for it by, as Next.js finds it: in the
 * records of what it built that the edge reads — its routes, the pathnames it resolves exactly,
 * the Functions those are in.
 */

/**
 * How the deployment's Functions find a page by the slash after its path, for the edge to look for
 * the one a middleware rewrites to by its name (`spelledRewrite`). `undefined` for a deployment from
 * before they read a path as Next.js does (`routesAsWritten`), which routes the path as the
 * middleware wrote it.
 */
export function pageSlashOf(
  manifest: Pick<ProjectManifest, 'routesAsWritten' | 'staticFileTrailingSlash' | 'trailingSlash'>,
): PageSlash | undefined {
  return manifest.routesAsWritten === true
    ? {
        kept: manifest.trailingSlash === true,
        either: manifest.staticFileTrailingSlash === true,
      }
    : undefined;
}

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
 * not, as the router matches them (`routeFlagsOf`): what of the two is written otherwise is a value
 * in each, and the router tries the same routes for both.
 */
export function matchedAlike(
  manifest: Pick<ProjectManifest, 'dynamicRoutes' | 'routesAsWritten'>,
  pathname: string,
  key: string,
): boolean {
  return compiledRules(manifest.dynamicRoutes ?? [], routeFlagsOf(manifest)).every((compiled) => {
    const pattern = patternOf(compiled);
    return testWithin(pattern, pathname) === testWithin(pattern, key);
  });
}

/**
 * The key `record` holds a pathname under, as the deployment's Functions find the page it asks for.
 *
 * They find it as Next.js does (`routesAsWritten`): a page as spelled, or at the one path a URL writes
 * its name as (`isPagePath`); and a member of a dynamic route by its built name (`builtNameOf`) as
 * well, where the path writes the segments the route itself writes as a URL writes them
 * (`memberSpelledBy`) — the route's pattern is matched with the path as it came, and only what it
 * takes for a parameter is decoded. `/%61bout` is no page, whatever `/about` is, and
 * `/docs/h%65llo` the member `/docs/hello`, unless `/docs/hello` is a page of its own.
 *
 * A deployment an earlier adapter built is read as the Functions of 0.9.0 read a path, which find a
 * page wherever those of 0.10.0 and 0.11.0 do. Where no delimiter is escaped, the path is read as
 * spelled and then decoded. Where one is, the readings differ, and the order is Next.js's: its
 * filesystem check finds a page of its own (`isOwnPage`) as spelled and then decoded whole, ahead of
 * any dynamic route (`getItem`, `server/lib/router-utils/filesystem.ts`); a dynamic route then finds
 * a member as spelled, or by its built name (`builtNameOf`), reading an escaped slash as part of the
 * value it is in.
 * `/docs/a%2fb` is the member `/docs/a%2Fb` (the value `a/b`), `/docs/c%2Fd` no member of a route
 * at `/docs/c/d`, and `/docs/a%2Fb` the page `/docs/a/b` where that is a page of its own. Decoded
 * whole for a member, an escaped slash was a separator, and the request was answered as another
 * page. Only a pathname with an escaped delimiter asks the dynamic routes' patterns anything.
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
  return spelledKeyOf(record, pathname, manifest) ?? slashedKeyOf(record, pathname, manifest);
}

/**
 * The key of a page whose name reads as a file's, by that name with a slash after it: `/notes/v1.2/`
 * for `/notes/v1.2`, in an application that keeps its pages behind a slash, or has no redirect take
 * one off (`staticFileTrailingSlash`). Next.js takes one slash off whatever it looks for (`getItem`),
 * and a record lists the spelling with one of the other names alone (`routerSpellings`). Not of a
 * deployment from before its Functions read a path as Next.js does (`routesAsWritten`), which find
 * none so. A redirect that takes the slash off claims a visitor's own path before any page is looked
 * for.
 */
function slashedKeyOf(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  if (manifest.routesAsWritten !== true || manifest.staticFileTrailingSlash !== true) {
    return undefined;
  }
  const bare = withoutTrailingSlash(pathname);
  const key = bare === pathname ? undefined : spelledKeyOf(record, bare, manifest);
  return key === undefined || namesNoFile(key) || key.endsWith('/') ? undefined : key;
}

/** The key `pageKeyOf` finds a pathname under as it stands, its slash with it. */
function spelledKeyOf(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  if (!pathname.includes('%')) {
    return Object.hasOwn(record, pathname) ? pathname : undefined;
  }
  const key =
    manifest.routesAsWritten === true
      ? writtenPageKey(record, pathname, manifest)
      : decodedPageKey(record, pathname, manifest);
  return key === undefined ||
    key === pathname ||
    spellsPrefixOf(manifest.spelledPrefix, pathname, key)
    ? key
    : undefined;
}

/** The same, of a deployment whose Functions read a path as it is written (`routesAsWritten`). */
function writtenPageKey(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  if (Object.hasOwn(record, pathname)) {
    return pathname;
  }
  const decoded = decodedWhole(pathname);
  if (decoded !== undefined && Object.hasOwn(record, decoded) && isPagePath(pathname, decoded)) {
    return decoded;
  }
  const built = builtNameOf(pathname);
  return built !== undefined &&
    Object.hasOwn(record, built) &&
    memberSpelledBy(manifest, pathname, built)
    ? built
    : undefined;
}

/** The first of the dynamic routes whose pattern matches a path, whatever its conditions. */
function firstMatching(
  dynamicRoutes: readonly DynamicRoute[],
  pathname: string,
): DynamicRoute | undefined {
  return compiledRules(dynamicRoutes).find((compiled) => testWithin(patternOf(compiled), pathname))
    ?.rule;
}

/**
 * Whether a path asks for `name`, which its segments decode to, as a member of a dynamic route: the
 * route that name is a member of is the one the path itself is matched by. A segment the path writes
 * as a URL writes it is read as the name's, since a pattern is of the route's own text
 * (`/%E6%97%A5%E6%9C%AC/…` for a route at `/日本/[slug]`). Not a page of its own, nor a path no pattern
 * can be asked of here, which is the Function's to route; a pattern that would cost more than a
 * request is allowed is refused, as the class of the path is then too.
 */
function memberSpelledBy(manifest: PagesOfTheirOwn, pathname: string, name: string): boolean {
  const { dynamicRoutes, filesystemPages } = manifest;
  if (
    dynamicRoutes === undefined ||
    filesystemPages === undefined ||
    Object.hasOwn(filesystemPages, name)
  ) {
    return false;
  }
  const named = name.split('/');
  const asked = pathname
    .split('/')
    .map((segment, at) => {
      const own = named[at] ?? '';
      return own !== '' && isPagePath(`/${segment}`, `/${own}`) ? own : segment;
    })
    .join('/');
  const route = firstMatching(dynamicRoutes, asked);
  return route !== undefined && route === firstMatching(dynamicRoutes, name);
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
 * The key `record` holds the page under that the edge answers a path with itself: the one
 * `pageKeyOf` finds, where the path writes it as Next.js finds a page. The Functions of the earlier
 * adapters do not agree on any other spelling: those of 0.9.0 answer `/%61bout` with `/about`,
 * those of 0.10.0 and 0.11.0 answer it 404, and no manifest says which it has. So the page is left
 * to them there. Which Function is asked, and which gate ahead of it, goes by `pageKeyOf`, which
 * finds a page for every spelling one of them does.
 */
export function servedPageKey(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  manifest: PagesOfTheirOwn,
): string | undefined {
  const key = pageKeyOf(record, pathname, manifest);
  return key === undefined ||
    key === pathname ||
    manifest.routesAsWritten === true ||
    writtenPageKey(record, pathname, manifest) === key
    ? key
    : undefined;
}

/** The names of the pages a manifest finds ahead of any dynamic route. */
function namedPages(manifest: ProjectManifest): Readonly<Record<string, unknown>> | undefined {
  return manifest.routeBodies === undefined && manifest.staticPages === undefined
    ? manifest.routes
    : manifest.exactPathnames;
}

/** The exact page key the router would select before dynamic route matching. */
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
