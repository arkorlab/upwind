/**
 * The path Next.js's router matches its rules on in an application with `i18n`, which is not the one
 * a request asks for: it puts the default locale in front of a path that names none before it reads
 * the first rule (`resolveRoutes`, `server/lib/router-utils/resolve-routes.ts`), and `next build`
 * writes a locale in front of every rule and every matcher to match (`/:nextInternalLocale(en|ja)/…`).
 * Matched against the path as it came, no rule holds of a request that names no locale — of a file of
 * `public/`, say: the redirect of `/report.txt` let the file through, and a middleware that guards
 * `/members.txt` was never asked.
 *
 * One reading for whatever matches a rule: the build, the edge by its manifest
 * (`ProjectManifest.localeRouting`), and the deployment's Functions.
 */

/** A domain of `i18n.domains`, as far as routing reads one. */
interface LocaleDomain {
  readonly domain: string;
  readonly defaultLocale: string;
  /** The other locales it answers for, and whether it is reached without TLS: for `localeRedirectOf`. */
  readonly locales?: readonly string[] | undefined;
  readonly http?: true | undefined;
}

/** What of `next.config` says which path a request is routed by. */
export interface LocaleRouting {
  readonly basePath: string;
  /** `assetPrefix`, as a path: Next.js leaves the locale off what it finds under `_next/` there. */
  readonly assetPrefix?: string | undefined;
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly domains?: readonly LocaleDomain[] | undefined;
  /** Whether the router keeps the slash of a path it writes anew (`maybeAddTrailingSlash`). */
  readonly trailingSlash?: boolean | undefined;
  /** Whether the root sends a visitor to the locale they prefer (`localeRedirectOf`): `localeDetection`. */
  readonly detectsLocale?: true | undefined;
}

/** What a rule is matched on: the routed path, and for one `next build` writes itself, the other. */
export interface RulePathnames {
  readonly routed: string;
  /** The routed path with the default locale taken out again (`handleRoute`, for an `internal` rule). */
  readonly internal: string;
}

/** Next.js's `pathHasPrefix`, for a pathname: `''` is the prefix of every one. */
export function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Next.js's `removePathPrefix`, for a pathname. */
export function withoutPathPrefix(pathname: string, prefix: string): string {
  if (!hasPathPrefix(pathname, prefix)) {
    return pathname;
  }
  const rest = pathname.slice(prefix.length);
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/** Next.js's `addPathPrefix`, for a pathname. */
export function withPathPrefix(pathname: string, prefix: string): string {
  return prefix !== '' && pathname.startsWith('/') ? `${prefix}${pathname}` : pathname;
}

/** Next.js's `normalizeLocalePath`: the locale a path's first segment names, of `locales`, any case. */
export function localeOfPath(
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

/** A path given the trailing slash where the application keeps one (`maybeAddTrailingSlash`). */
function slashed(routing: LocaleRouting, pathname: string): string {
  return routing.trailingSlash === true && !pathname.endsWith('/') ? `${pathname}/` : pathname;
}

/** The domain of `i18n.domains` a host is (`detectDomainLocale`, which leaves a domain's port out). */
export function domainOn(
  routing: Pick<LocaleRouting, 'domains'>,
  hostname: string,
): LocaleDomain | undefined {
  const host = hostname.toLowerCase();
  return routing.domains?.find(
    (candidate) => candidate.domain.split(':', 1)[0]?.toLowerCase() === host,
  );
}

/**
 * The locale a request that names none is routed under: its domain's own, and the application's on
 * any other host.
 */
export function defaultLocaleOn(
  routing: Pick<LocaleRouting, 'defaultLocale' | 'domains'>,
  hostname: string,
): string {
  return domainOn(routing, hostname)?.defaultLocale ?? routing.defaultLocale;
}

/**
 * The path a request for `pathname` is routed by where a request that names no locale is under
 * `locale`: the path as it came where it names a locale or is under `_next/` once the base path — or
 * else the asset prefix — is off it, and otherwise that path behind the locale, under the base path
 * it came under. So a file asked for under the asset prefix, `/assets/_next/static/x.js`, is routed
 * as it was asked for.
 *
 * The prefix Next.js takes off is the one `next.config` names, as it names it (`getAssetPrefix`):
 * a path, or a URL, which no request's path begins with. A build hands on the path of either
 * (`BundleConfig.assetPrefix`), so for a prefix given as a URL this takes off what Next.js leaves on,
 * and matches the prefixed path where Next.js would match it behind the default locale.
 */
export function routedPathnameUnder(
  routing: LocaleRouting,
  locale: string,
  pathname: string,
): string {
  const { basePath, assetPrefix } = routing;
  const underBase = hasPathPrefix(pathname, basePath);
  let bare = pathname;
  if (basePath !== '' && underBase) {
    bare = withoutPathPrefix(pathname, basePath);
  } else if (assetPrefix !== undefined && hasPathPrefix(pathname, assetPrefix)) {
    bare = withoutPathPrefix(pathname, assetPrefix);
  }
  const initial = localeOfPath(bare, routing.locales);
  if (initial.locale !== undefined || initial.pathname.startsWith('/_next/')) {
    return pathname;
  }
  const behind = initial.pathname === '/' ? `/${locale}` : `/${locale}${initial.pathname}`;
  const localized = withPathPrefix(behind, underBase ? basePath : '');
  return pathname.endsWith('/') ? slashed(routing, localized) : localized;
}

/**
 * The path a rule `next build` writes itself is matched on (`handleRoute`, for a route marked
 * `internal`): the routed path with the default locale taken out again, under the base path.
 * `/about/` and `/en-US/about/` are both `/about/`, and the root is the root.
 */
function internalPathnameUnder(routing: LocaleRouting, locale: string, routed: string): string {
  const { basePath } = routing;
  const bare = basePath === '' ? routed : withoutPathPrefix(routed, basePath);
  const underBase = bare !== routed;
  const found = localeOfPath(bare, routing.locales);
  const isDefault = found.locale === locale;
  if (!isDefault && !underBase) {
    return routed;
  }
  const rest = isDefault ? found.pathname : bare;
  let matched = rest;
  if (underBase) {
    // The root of an application under a base path is the base path itself.
    matched = rest === '/' ? basePath : `${basePath}${rest}`;
  }
  return routed.endsWith('/') ? slashed(routing, matched) : matched;
}

/** What the rules are matched on for `pathname`, where a path that names no locale is under `locale`. */
export function rulePathnamesUnder(
  routing: LocaleRouting,
  locale: string,
  pathname: string,
): RulePathnames {
  const routed = routedPathnameUnder(routing, locale, pathname);
  return { routed, internal: internalPathnameUnder(routing, locale, routed) };
}

/** What the rules are matched on for a request to `url`: its own path, in an application without `i18n`. */
export function rulePathnamesOf(
  routing: LocaleRouting | undefined,
  url: Pick<URL, 'hostname' | 'pathname'>,
): RulePathnames {
  const { hostname, pathname } = url;
  return routing === undefined
    ? { routed: pathname, internal: pathname }
    : rulePathnamesUnder(routing, defaultLocaleOn(routing, hostname), pathname);
}

/** The one of them `rule` is matched on, by whether `next build` wrote the rule itself (`internal`). */
export function rulePathname(
  rule: { readonly internal?: boolean | undefined },
  pathnames: RulePathnames,
): string {
  return rule.internal === true ? pathnames.internal : pathnames.routed;
}

/** `url` at another path of the same host, for a rule's conditions to be judged there. */
export function urlAt(url: URL, pathname: string): URL {
  if (pathname === url.pathname) {
    return url;
  }
  const moved = new URL(url.href);
  moved.pathname = pathname;
  return moved;
}
