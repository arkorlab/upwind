import type { ManifestI18n, ProjectManifest } from './schema.ts';

/**
 * The paths Next.js's router tries the rules of `next.config` on in an application with `i18n`,
 * which are not the one a request asks for.
 *
 * `next build` has a rule ask for a locale in front of the path it names: `source: '/private'` is
 * compiled as `/:nextInternalLocale(en|fr)/private`, unless it says `locale: false`. The router then
 * puts the default locale — the domain's, where the domain has one — in front of a path that names
 * none, before it tries any rule (`resolveRoutes`, in `resolve-routes.js`): `/private` meets the
 * rule as `/en/private`. Tried on the path as it was asked for, the rule holds for no request that
 * leaves the default locale out, and what an application's redirect, rewrite or header is written
 * for is answered without it. A rule `next build` writes itself, such as the redirect that takes a
 * trailing slash off, the router tries with that default locale taken out again (`handleRoute`, for
 * a route it marks `internal`).
 *
 * One reading of both, for a deploy, which judges a build's rules on the paths of its pages and
 * files, and for the edge, which judges them on each request's.
 */

/** What says which path the router of an application with `i18n` reads a request's as. */
export interface LocalizedApp {
  readonly i18n: ManifestI18n;
  /** The path the application's `_next` files are served under as well. */
  readonly assetPrefix?: string | undefined;
}

/** The paths the rules are tried on for one request. */
export interface RoutedPaths {
  /** For a rule `next.config` names: behind the default locale, where the path names none. */
  readonly routed: string;
  /** For one `next build` writes itself (`internal`): the same, with the default locale taken off. */
  readonly internal: string;
}

/** Next.js's `pathHasPrefix`, for a pathname: `''` is the prefix of every one. */
function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Next.js's `removePathPrefix`, for a pathname. */
function withoutPrefix(pathname: string, prefix: string): string {
  if (!hasPrefix(pathname, prefix)) {
    return pathname;
  }
  const rest = pathname.slice(prefix.length);
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/** Next.js's `addPathPrefix`, for a pathname. */
function withPrefix(pathname: string, prefix: string): string {
  return prefix !== '' && pathname.startsWith('/') ? `${prefix}${pathname}` : pathname;
}

/** Next.js's `normalizeLocalePath`: the locale a path's first segment names, of `locales`, any case. */
function localeOf(
  pathname: string,
  locales: readonly string[],
): { readonly pathname: string; readonly locale?: string } {
  const segment = pathname.split('/', 2)[1]?.toLowerCase();
  const locale =
    segment === undefined || segment === ''
      ? undefined
      : locales.find((candidate) => candidate.toLowerCase() === segment);
  return locale === undefined
    ? { pathname }
    : { pathname: pathname.slice(locale.length + 1) || '/', locale };
}

/** A path given the trailing slash where the router keeps one (`maybeAddTrailingSlash`). */
function slashed(i18n: ManifestI18n, pathname: string): string {
  return i18n.trailingSlash === true && !pathname.endsWith('/') ? `${pathname}/` : pathname;
}

/**
 * The path the router matches the rules against for a request of `pathname` on a host whose default
 * locale is `locale` (`resolveRoutes`): the path as it came where it names a locale or is under
 * `_next/` once the base path — or else the asset prefix — is off it, and otherwise that path behind
 * the locale, under the base path it came under. So a file asked for under the asset prefix,
 * `/assets/_next/static/x.js`, is matched as it was asked for.
 *
 * The prefix Next.js takes off is the one `next.config` names, as it names it (`getAssetPrefix`):
 * a path, or a URL, which no request's path begins with. A build hands on the path of either
 * (`BundleConfig.assetPrefix`), so for a prefix given as a URL this takes off what Next.js leaves on,
 * and matches the prefixed path where Next.js would match it behind the default locale.
 */
function routedPathname(app: LocalizedApp, locale: string, pathname: string): string {
  const { assetPrefix, i18n } = app;
  const { basePath } = i18n;
  const underBase = hasPrefix(pathname, basePath);
  let bare = pathname;
  if (basePath !== '' && underBase) {
    bare = withoutPrefix(pathname, basePath);
  } else if (assetPrefix !== undefined && hasPrefix(pathname, assetPrefix)) {
    bare = withoutPrefix(pathname, assetPrefix);
  }
  const initial = localeOf(bare, i18n.locales);
  if (initial.locale !== undefined || initial.pathname.startsWith('/_next/')) {
    return pathname;
  }
  const behind = initial.pathname === '/' ? `/${locale}` : `/${locale}${initial.pathname}`;
  const localized = withPrefix(behind, underBase ? basePath : '');
  return pathname.endsWith('/') ? slashed(i18n, localized) : localized;
}

/**
 * The path a rule `next build` writes itself is matched against (`handleRoute`, for a route marked
 * `internal`): the routed path with the host's default locale taken out again, under the base path.
 */
function internalPathname(i18n: ManifestI18n, locale: string, routed: string): string {
  const { basePath } = i18n;
  const bare = basePath === '' ? routed : withoutPrefix(routed, basePath);
  const underBase = bare !== routed;
  const found = localeOf(bare, i18n.locales);
  const isDefault = found.locale === locale;
  let matched = bare;
  if (isDefault) {
    const prefix = underBase ? basePath : '';
    matched = underBase && found.pathname === '/' ? basePath : withPrefix(found.pathname, prefix);
  } else if (underBase) {
    matched = bare === '/' ? basePath : withPrefix(bare, basePath);
  }
  return (isDefault || underBase) && routed.endsWith('/') ? slashed(i18n, matched) : matched;
}

/** What the rules are tried on for a request of `pathname` where the default locale is `locale`. */
export function routedPaths(app: LocalizedApp, locale: string, pathname: string): RoutedPaths {
  const routed = routedPathname(app, locale, pathname);
  return { routed, internal: internalPathname(app.i18n, locale, routed) };
}

/** What the rules are tried on where the router puts no locale in front of a path: the path itself. */
export function pathsAsAsked(pathname: string): RoutedPaths {
  return { routed: pathname, internal: pathname };
}

/** The path a rule is tried on: a rule says which where the application has `i18n`. */
export function pathForRule(
  rule: { readonly internal?: true | undefined },
  paths: RoutedPaths,
): string {
  return rule.internal === true ? paths.internal : paths.routed;
}

/** The locale a path that names none is under at `hostname`, the application's own where no domain is its. */
function defaultLocaleAt(i18n: ManifestI18n, hostname: string | undefined): string {
  const host = hostname?.toLowerCase();
  const own = i18n.domains?.find(({ domain }) => domain.split(':', 1)[0]?.toLowerCase() === host);
  return own?.defaultLocale ?? i18n.defaultLocale;
}

/** What of a manifest says which path its rules are tried on. */
export type RoutedManifest = Pick<ProjectManifest, 'i18n' | 'staticFileAssetPrefix'>;

/**
 * What a manifest's rules are tried on for a request of `pathname`, asked for at `hostname` — behind
 * the application's own default locale where none is given, or where no domain is the host's
 * (`detectDomainLocale`). The path itself for an application without `i18n`, and for a manifest that
 * does not say it has one: published before it did, its rules are the ones `next build` writes
 * itself, tried as they were.
 *
 * A few comparisons of the path's first segments, for an application with `i18n` alone: nothing is
 * read for it, and nothing waited on.
 */
export function routedPathsOf(
  manifest: RoutedManifest,
  pathname: string,
  hostname?: string,
): RoutedPaths {
  const { i18n, staticFileAssetPrefix } = manifest;
  return i18n === undefined
    ? pathsAsAsked(pathname)
    : routedPaths(
        { i18n, assetPrefix: staticFileAssetPrefix?.assetPrefix },
        defaultLocaleAt(i18n, hostname),
        pathname,
      );
}

/**
 * Whether the edge judges every rule of `next.config` that sets a header on each request: a manifest
 * of an application without `i18n` carries them all, and its dynamic routes, an empty list included,
 * and so does one that says its application has `i18n`. One from before it said so carries the rules
 * `next build` writes itself, and has the others that no condition limits folded into its routes'
 * headers, apart (`foldedHeaderRules`) or in the routes' own alone, and stored on its files' entries
 * (`StaticFileEntry.headers`) — which a manifest that says `i18n` still carries for an edge that
 * does not read the field, and which nobody else is to lay over what the rules say of the request.
 */
export function judgesEveryHeaderRule(
  manifest: Pick<ProjectManifest, 'dynamicRoutes' | 'foldedHeaderRules' | 'i18n'>,
): boolean {
  return (
    manifest.i18n !== undefined ||
    (manifest.dynamicRoutes !== undefined && manifest.foldedHeaderRules === undefined)
  );
}
