import { detectDomainLocale, normalizeLocalePath, type ResolveRoutesParams } from '@next/routing';

import type { Store } from './store.ts';

/**
 * The paths of an application with `i18n`: the one its router routes a request by, with a locale in
 * front of it, and the one it matches its own rules against, without.
 */

export type RoutingI18n = NonNullable<ResolveRoutesParams['i18n']>;

export function routingI18n(i18n: NonNullable<Store['manifest']['config']['i18n']>): RoutingI18n {
  const out: RoutingI18n = { defaultLocale: i18n.defaultLocale, locales: i18n.locales };
  if (i18n.localeDetection === false) out.localeDetection = false;
  if (i18n.domains !== undefined) {
    out.domains = i18n.domains.map((domain) => {
      const entry: NonNullable<RoutingI18n['domains']>[number] = {
        defaultLocale: domain.defaultLocale,
        domain: domain.domain,
      };
      if (domain.http === true) entry.http = true;
      if (domain.locales !== undefined) entry.locales = domain.locales;
      return entry;
    });
  }
  return out;
}

type Config = Store['manifest']['config'];

/** Next.js's `pathHasPrefix`, for a pathname. */
function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Next.js's `removePathPrefix`, for a pathname. */
export function withoutPrefix(pathname: string, prefix: string): string {
  if (!hasPrefix(pathname, prefix)) {
    return pathname;
  }
  const rest = pathname.slice(prefix.length);
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/** Next.js's `addPathPrefix`, for a pathname. */
export function withPrefix(pathname: string, prefix: string): string {
  return prefix !== '' && pathname.startsWith('/') ? `${prefix}${pathname}` : pathname;
}

/** A path given the trailing slash where the application keeps one (`maybeAddTrailingSlash`). */
function slashed(config: Config, pathname: string): string {
  return config.trailingSlash && config.skipProxyUrlNormalize !== true && !pathname.endsWith('/')
    ? `${pathname}/`
    : pathname;
}

/**
 * The path Next.js's router routes in an application with `i18n`: the path asked for, with the
 * default locale put in front of it when it names no locale (`resolve-routes.ts`).
 */
function localizedPathname(
  config: Config,
  locales: string[],
  defaultLocale: string,
  path: string,
): string {
  const { basePath } = config;
  const underBase = hasPrefix(path, basePath);
  const initial = normalizeLocalePath(
    basePath !== '' && underBase ? withoutPrefix(path, basePath) : path,
    locales,
  );
  if (initial.detectedLocale !== undefined || initial.pathname.startsWith('/_next/')) {
    return path;
  }
  const locale = `/${defaultLocale}`;
  const localized = withPrefix(
    initial.pathname === '/' ? locale : `${locale}${initial.pathname}`,
    underBase ? basePath : '',
  );
  return path.endsWith('/') ? slashed(config, localized) : localized;
}

/** The path a request is routed by: its own, behind the default locale of its host where `i18n` has it. */
export function routedPathname(config: Config, url: URL): string {
  if (config.i18n === null || config.i18n === undefined) {
    return url.pathname;
  }
  const i18n = routingI18n(config.i18n);
  return localizedPathname(config, i18n.locales, defaultLocaleOf(i18n, url), url.pathname);
}

function defaultLocaleOf(i18n: RoutingI18n, url: URL): string {
  return detectDomainLocale(i18n.domains, url.hostname)?.defaultLocale ?? i18n.defaultLocale;
}

/**
 * The path Next.js's router matches a rule it marks `internal` against, in an application with
 * `i18n` (`handleRoute`): the path it routes, with the default locale taken out again. `/about/`
 * and `/en-US/about/` are both `/about/`, and the root is the root.
 */
export function internalPathname(config: Config, i18n: RoutingI18n, url: URL): string {
  const { basePath } = config;
  const defaultLocale = defaultLocaleOf(i18n, url);
  const routed = localizedPathname(config, i18n.locales, defaultLocale, url.pathname);
  const bare = basePath === '' ? routed : withoutPrefix(routed, basePath);
  // The base path the routed path was under, which comes back once the locale is out.
  const base = bare === routed ? '' : basePath;
  const { pathname, detectedLocale } = normalizeLocalePath(bare, i18n.locales);
  const isDefault = detectedLocale === defaultLocale;
  if (!isDefault && base === '') {
    return routed;
  }
  const rest = isDefault ? pathname : bare;
  const matched = rest === '/' && base !== '' ? base : withPrefix(rest, base);
  return routed.endsWith('/') ? slashed(config, matched) : matched;
}
