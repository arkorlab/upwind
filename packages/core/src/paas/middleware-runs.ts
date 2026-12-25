import type { ProjectManifest } from '../manifest/schema.ts';
import { routeFlagsOf } from '../request/compiled-patterns.ts';
import { routedPathnameUnder, rulePathnamesOf, urlAt } from '../request/locale-routing.ts';
import { middlewareApplies } from './middleware.ts';

/** What of a manifest says whether the application's middleware runs for a request. */
export type MiddlewareMatching = Pick<
  ProjectManifest,
  'localeRouting' | 'middleware' | 'routesAsWritten' | 'spelledPrefix' | 'staticFileLocales'
>;

/**
 * The paths a request is matched on: its own, and in an application with `i18n` the one its router
 * routes it by, behind the default locale where it names none (`rulePathnamesOf`).
 *
 * A manifest from before it said how its router does that (`localeRouting`) still says which locales
 * are a default one, its own or a domain's (`staticFileLocales`), though not of which host: the
 * request is matched behind each of them. A middleware asked for a request it would have been left
 * out of on that host lets the request through, where one never asked let through what it guards.
 */
function matchedPathnames(manifest: MiddlewareMatching, url: URL): readonly string[] {
  const { localeRouting, spelledPrefix, staticFileLocales } = manifest;
  if (localeRouting !== undefined) {
    return [rulePathnamesOf(localeRouting, url).routed];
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

/**
 * Whether the application's middleware would run for this request (`middlewareApplies`), judged by a
 * manifest as the deployment's own router judges it: with case or without, and in an application with
 * `i18n` on the path behind its locale. A matcher `next build` wrote for one names a locale ahead of
 * the path (`/members.txt` is `/<locale>/members.txt` to it), so on the path as it came none held of a
 * file of `public/`, nor of a page of the App Router, and each went out with the middleware that
 * guards it never asked.
 */
export function middlewareRuns(manifest: MiddlewareMatching, url: URL, headers: Headers): boolean {
  const { middleware } = manifest;
  if (middleware === undefined) {
    return false;
  }
  const flags = routeFlagsOf(manifest);
  return matchedPathnames(manifest, url).some((pathname) =>
    middlewareApplies(middleware.matchers, flags, urlAt(url, pathname), headers),
  );
}
