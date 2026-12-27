import type { BundleConfig } from '../bundle/schema.ts';
import type { LocaleDomain, ManifestI18n, ProjectManifest } from '../manifest/schema.ts';

/**
 * The paths a middleware's matchers are tried on, which in an application with `i18n` are not the
 * one a request asks for.
 *
 * Next.js has a matcher ask for a locale in front of the path it names: `/dashboard` is compiled as
 * `/:nextInternalLocale((?!_next/)[^/.]{1,})/dashboard`, unless it says `locale: false`
 * (`getMiddlewareMatchers`, `build/analysis/get-page-static-info.ts`). Its router then puts the
 * default locale — the domain's, where the domain has one — in front of a path that names none, an
 * `/api` route's included, before it tries any matcher (`server/lib/router-utils/resolve-routes.ts`):
 * `/dashboard` meets the matcher as `/en/dashboard`. Tried on the path as it was asked for, that
 * matcher holds for no request that leaves the default locale out, and what it guards would be
 * answered with the middleware never run. `@next/routing` puts the locale in front of a page's path
 * and never of an `/api` route's, which would go unguarded the same way.
 *
 * A matcher that asks for any locale is tried without that group (`anyLocalePattern`), on the path
 * without the locale it names: the group takes one segment whatever it says, so the two answer
 * alike. What is left is the matcher as Next.js compiles it for an application without `i18n`, which
 * the edge can split where it cannot afford it whole (`matcherHolds`). With the group's look-ahead
 * it cannot, and every path past a few characters would go to the application's Function.
 */

/** The data prefix every matcher begins with, behind the base path (`MIDDLEWARE_NEXT_DATA_PREFIX`). */
const MATCHER_DATA_PREFIX = String.raw`(?:\/(_next\/data\/[^/]{1,}))?`;
/** The group that asks for a locale, right behind it. Written so since before Next.js 16.2. */
const MATCHER_LOCALE = String.raw`(?:\/((?!_next\/)[^/.]{1,}))`;
const NEXT_SEGMENT = '/_next/';
/** The name the build gives the root, and puts in front of a page that begins with it. */
const INDEX = '/index';
/** A Pages Router data request's path, behind the base path, with the page it names. */
const DATA_REQUEST = /^\/_next\/data\/[^/]+(?<page>\/.+)\.json$/u;

/** What of an application with `i18n` says which paths its middleware's matchers are tried on. */
export interface MatcherLocales {
  readonly basePath: string;
  /** Every locale a path may name; absent where a manifest from before it was recorded says none. */
  readonly locales?: readonly string[] | undefined;
  /** The application's default locale, and then each domain's. */
  readonly defaults: readonly string[];
  /** Each domain's default locale; absent where nothing says which domain has which. */
  readonly domains?: readonly LocaleDomain[] | undefined;
  /** The path the application's `_next` files are served under as well (`BundleConfig.assetPrefix`). */
  readonly assetPrefix?: string | undefined;
}

/** The paths the matchers are tried on for one spelling of a request's path. */
export interface MatcherPaths {
  /** For a matcher tried as it is written. */
  readonly asWritten: readonly string[];
  /** For one that asks for any locale, tried without that group (`anyLocalePattern`). */
  readonly anyLocale: readonly string[];
}

const NO_PATHS: readonly string[] = [];

/**
 * A matcher's pattern without the group that asks for a locale; `undefined` for a matcher that asks
 * for none: one that says `locale: false`, or one of an application without `i18n`.
 */
export function anyLocalePattern(sourceRegex: string): string | undefined {
  const group = `${MATCHER_DATA_PREFIX}${MATCHER_LOCALE}`;
  const at = sourceRegex.indexOf(group);
  return at === -1
    ? undefined
    : `${sourceRegex.slice(0, at)}${MATCHER_DATA_PREFIX}${sourceRegex.slice(at + group.length)}`;
}

/** Next.js's `pathHasPrefix`, for a pathname. */
function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** A path's first segment; empty for the root, and for a path that begins with two slashes. */
function firstSegment(path: string): string {
  return path.slice(1).split('/', 1)[0] ?? '';
}

const folded = new WeakMap<readonly string[], ReadonlySet<string>>();

/** Whether a segment is one of `locales`, case aside, as Next.js reads one (`normalizeLocalePath`). */
function isLocale(locales: readonly string[], segment: string): boolean {
  let names = folded.get(locales);
  if (names === undefined) {
    names = new Set(locales.map((locale) => locale.toLowerCase()));
    folded.set(locales, names);
  }
  return names.has(segment.toLowerCase());
}

/**
 * The default locales a path that names none may be under: its host's (`detectDomainLocale`), or
 * every one where the host, or which domain has which, is not known.
 */
function defaultsFor(locales: MatcherLocales, hostname: string | undefined): readonly string[] {
  const { defaults, domains } = locales;
  if (domains === undefined || hostname === undefined || defaults.length < 2) {
    return defaults;
  }
  const host = hostname.toLowerCase();
  const own = domains.find(({ domain }) => domain.split(':', 1)[0]?.toLowerCase() === host);
  return own === undefined ? defaults.slice(0, 1) : [own.defaultLocale];
}

/**
 * What a matcher that asks for any locale is tried on for `path`, which is under `base`: the path
 * without the locale it names, and as it is where it names none. The root is tried without its
 * slash, as Next.js's router has it (`/en`), and with it, as `@next/routing` has it (`/en/`):
 * `/((?!api).*)` holds for the second alone, and the middleware runs wherever either has it run.
 */
function withoutLocale(locales: MatcherLocales, base: string, path: string): readonly string[] {
  if (path === '/') {
    return [base, `${base}/`];
  }
  const segment = firstSegment(path);
  const rest = `${base}${path.slice(segment.length + 1)}`;
  if (locales.locales === undefined) {
    return [`${base}${path}`, rest];
  }
  return [isLocale(locales.locales, segment) ? rest : `${base}${path}`];
}

/**
 * What a matcher that asks for any locale is tried on for a data request, by the page it names:
 * without the locale the client names there, and without the `index/` the build may have written in
 * front of it (`NextDataPathnameNormalizer`) as well as with it, which `@next/routing` leaves on.
 */
function dataPagePaths(locales: MatcherLocales, base: string, page: string): readonly string[] {
  if (page === INDEX) {
    return [base];
  }
  const paths = withoutLocale(locales, base, page);
  return page.startsWith(`${INDEX}/`)
    ? [...paths, ...withoutLocale(locales, base, page.slice(INDEX.length))]
    : paths;
}

/**
 * What a matcher that asks for any locale is tried on for a path Next.js puts no locale in front of:
 * one under `_next/`, by the base path or the asset prefix. The group takes the prefix's own first
 * segment for a locale, and `_next` for none.
 */
function withoutLocaleAhead(
  locales: MatcherLocales,
  base: string,
  path: string,
): readonly string[] | undefined {
  if (path.startsWith(NEXT_SEGMENT)) {
    const page = DATA_REQUEST.exec(path)?.groups?.['page'];
    return page === undefined ? NO_PATHS : dataPagePaths(locales, base, page);
  }
  const { assetPrefix } = locales;
  // The asset prefix is taken off only a path the base path is not (`resolve-routes.ts`).
  return base === '' &&
    assetPrefix !== undefined &&
    path.startsWith(`${assetPrefix}${NEXT_SEGMENT}`)
    ? [path.slice(firstSegment(path).length + 1)]
    : undefined;
}

/**
 * The paths the matchers are tried on for one spelling of a request's path (`MatcherPaths`), asked
 * for at `hostname`.
 *
 * A matcher that asks for no locale is tried on the path as it was asked for as well as under the
 * default locale: Next.js's own server tries the second alone, and `@next/routing` the first, for an
 * `/api` route.
 */
export function matcherPaths(
  locales: MatcherLocales | undefined,
  hostname: string | undefined,
  pathname: string,
): MatcherPaths {
  if (locales === undefined) {
    return { asWritten: [pathname], anyLocale: NO_PATHS };
  }
  const { basePath } = locales;
  const base = basePath !== '' && under(pathname, basePath) ? basePath : '';
  const path = pathname.slice(base.length) || '/';
  const ahead = withoutLocaleAhead(locales, base, path);
  if (ahead !== undefined) {
    return { asWritten: [pathname], anyLocale: ahead };
  }
  const anyLocale = withoutLocale(locales, base, path);
  if (locales.locales !== undefined && isLocale(locales.locales, firstSegment(path))) {
    return { asWritten: [pathname], anyLocale };
  }
  const localized = defaultsFor(locales, hostname).map(
    (locale) => `${base}/${locale}${path === '/' ? '' : path}`,
  );
  return { asWritten: [pathname, ...localized], anyLocale };
}

/** The locales the matchers of an application with `i18n` are tried by (`MatcherLocales`). */
function localesOf(
  i18n: Pick<ManifestI18n, 'basePath' | 'defaultLocale' | 'domains' | 'locales'>,
  assetPrefix: string | undefined,
): MatcherLocales {
  const { basePath, defaultLocale, domains = [], locales } = i18n;
  const defaults = new Set([defaultLocale, ...domains.map((domain) => domain.defaultLocale)]);
  return { basePath, locales, defaults: [...defaults], domains, assetPrefix };
}

/** What a build's configuration says of its locales (`MatcherLocales`); `undefined` without `i18n`. */
export function matcherLocalesOfConfig(
  config: Pick<BundleConfig, 'assetPrefix' | 'basePath' | 'i18n'>,
): MatcherLocales | undefined {
  const { assetPrefix, basePath, i18n } = config;
  return i18n === null || i18n === undefined
    ? undefined
    : localesOf({ ...i18n, basePath }, assetPrefix);
}

/**
 * What a manifest says of its application's locales (`MatcherLocales`); `undefined` without `i18n`.
 * Where it says nothing of its `i18n`, read off the fields a manifest named the locales in before,
 * so that a deployment published then has its matchers tried by them as one published today does.
 */
export function matcherLocalesOf(
  manifest: Pick<
    ProjectManifest,
    'i18n' | 'spelledPrefix' | 'staticFileAssetPrefix' | 'staticFileLocales'
  >,
): MatcherLocales | undefined {
  const { i18n, spelledPrefix, staticFileAssetPrefix, staticFileLocales } = manifest;
  const assetPrefix = staticFileAssetPrefix?.assetPrefix;
  if (i18n !== undefined) {
    return localesOf(i18n, assetPrefix);
  }
  return staticFileLocales === undefined
    ? undefined
    : {
        basePath: staticFileLocales.basePath,
        locales: spelledPrefix?.locales,
        defaults: staticFileLocales.locales,
        assetPrefix,
      };
}
