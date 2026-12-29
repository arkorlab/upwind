import { pageOfPagesData, pagesDataPathnameAtPrefix } from '../bundle/pages-data.ts';
import { localeRoutingOf } from '../bundle/ruled-paths.ts';
import type { DeploymentBundle } from '../bundle/schema.ts';
import { pagesDataPrefixOf } from '../manifest/pages-data-prefix.ts';
import type { MiddlewareMatcher, ProjectManifest } from '../manifest/schema.ts';
import { routeFlagsOf } from '../request/compiled-patterns.ts';
import {
  defaultLocaleOn,
  localeOfPath,
  type LocaleRouting,
  routedPathnameUnder,
  rulePathnamesOf,
} from '../request/locale-routing.ts';
import { asksForNoLocale, behindLocale, withoutLocaleAsked } from '../request/matcher-locale.ts';
import { middlewareApplies, middlewareAppliesAt } from './middleware.ts';

/** What of a manifest says whether the application's middleware runs for a request. */
export type MiddlewareMatching = Pick<
  ProjectManifest,
  | 'localeRouting'
  | 'middleware'
  | 'pagesDataPrefix'
  | 'routesAsWritten'
  | 'spelledPrefix'
  | 'staticFileLocales'
>;

/** What a build itself says of whether its middleware runs for a request, as its manifest will. */
export function middlewareMatchingOf(
  bundle: Pick<DeploymentBundle, 'buildId' | 'config' | 'middleware' | 'routesAsWritten'>,
): MiddlewareMatching {
  const { buildId, config, middleware, routesAsWritten } = bundle;
  return {
    localeRouting: localeRoutingOf(bundle),
    middleware,
    pagesDataPrefix: pagesDataPrefixOf(buildId, config.basePath),
    routesAsWritten: routesAsWritten === 1 ? true : undefined,
  };
}

/**
 * The path of a request for a page's data that names no locale, behind the default one of its host, as
 * Next.js's router has it before it tests a matcher (`middleware_next_data`, in `resolve-routes.ts`).
 * The matcher of an application with `i18n` asks for any segment where a locale belongs, and took the
 * page's name for one: `/_next/data/<id>/dashboard.json` was a request of the root to it. `undefined`
 * for any other request.
 */
function dataPathnameBehindLocale(
  prefix: string | undefined,
  routing: LocaleRouting,
  { hostname, pathname }: URL,
): string | undefined {
  const page = prefix === undefined ? undefined : pageOfPagesData(prefix, '', pathname, false);
  if (
    prefix === undefined ||
    page === undefined ||
    localeOfPath(page, routing.locales).locale !== undefined
  ) {
    return undefined;
  }
  const locale = defaultLocaleOn(routing, hostname);
  return pagesDataPathnameAtPrefix(prefix, page === '/' ? `/${locale}` : `/${locale}${page}`);
}

/**
 * The paths a request is matched on: its own, and in an application with `i18n` the one its router
 * routes it by, behind the default locale where it names none (`rulePathnamesOf`,
 * `dataPathnameBehindLocale`).
 *
 * A manifest from before it said how its router does that (`localeRouting`) still says which locales
 * are a default one, its own or a domain's (`staticFileLocales`), though not of which host: the
 * request is matched behind each of them. A middleware asked for a request it would have been left
 * out of on that host lets the request through, where one never asked let through what it guards.
 */
function matchedPathnames(manifest: MiddlewareMatching, url: URL): readonly string[] {
  const { localeRouting, pagesDataPrefix, spelledPrefix, staticFileLocales } = manifest;
  if (localeRouting !== undefined) {
    const data = dataPathnameBehindLocale(pagesDataPrefix, localeRouting, url);
    return [data ?? rulePathnamesOf(localeRouting, url).routed];
  }
  if (staticFileLocales === undefined) {
    return [url.pathname];
  }
  const { basePath, locales } = staticFileLocales;
  const named = spelledPrefix?.locales ?? locales;
  const behind = locales.map((locale) => {
    const routing = { basePath, locales: named, defaultLocale: locale };
    return routedPathnameUnder(routing, locale, url.pathname);
  });
  return [...new Set([url.pathname, ...behind])];
}

/** The matchers of a middleware in an application with `i18n`, by what each is matched on. */
interface ReadMatchers {
  /** Those that ask for a locale, each without what asks for it (`withoutLocaleAsked`). */
  readonly behindLocale: readonly MiddlewareMatcher[];
  /** Those that name none of their own accord (`asksForNoLocale`). */
  readonly ofNoLocale: readonly MiddlewareMatcher[];
}

/** Each list's matchers as they are read, kept for as long as the list is, which a manifest holds. */
const read = new WeakMap<readonly MiddlewareMatcher[], ReadMatchers>();

function readMatchers(matchers: readonly MiddlewareMatcher[]): ReadMatchers {
  let made = read.get(matchers);
  if (made === undefined) {
    made = {
      behindLocale: matchers.flatMap((matcher) => {
        const sourceRegex = withoutLocaleAsked(matcher.sourceRegex);
        return sourceRegex === undefined ? [] : [{ ...matcher, sourceRegex }];
      }),
      ofNoLocale: matchers.filter((matcher) => asksForNoLocale(matcher)),
    };
    read.set(matchers, made);
  }
  return made;
}

/**
 * Whether the application's middleware would run for this request (`middlewareApplies`), judged by a
 * manifest as the deployment's own router judges it: with case or without, and in an application with
 * `i18n` on the path behind its locale. A matcher `next build` wrote for one names a locale ahead of
 * the path (`/members.txt` is `/<locale>/members.txt` to it), so on the path as it came none held of a
 * file of `public/`, nor of a page of the App Router, and each went out with the middleware that
 * guards it never asked. One that names no locale is asked of the path as it came too
 * (`asksForNoLocale`).
 */
export function middlewareRuns(manifest: MiddlewareMatching, url: URL, headers: Headers): boolean {
  const { middleware } = manifest;
  if (middleware === undefined) {
    return false;
  }
  const { matchers } = middleware;
  const flags = routeFlagsOf(manifest);
  const { basePath } = manifest.localeRouting ?? manifest.staticFileLocales ?? {};
  if (basePath === undefined) {
    return middlewareApplies(matchers, flags, url, headers);
  }
  const { behindLocale: localized, ofNoLocale } = readMatchers(matchers);
  const paths = matchedPathnames(manifest, url);
  const holds = (asked: readonly MiddlewareMatcher[], pathname: string | undefined): boolean =>
    pathname !== undefined && middlewareAppliesAt(pathname, asked, flags, { url, headers });
  return (
    paths.some((pathname) => holds(localized, behindLocale(basePath, pathname))) ||
    [...new Set([url.pathname, ...paths])].some((pathname) => holds(ofNoLocale, pathname))
  );
}
