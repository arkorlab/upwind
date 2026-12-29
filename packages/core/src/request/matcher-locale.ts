/**
 * The locale a middleware's matcher asks for in an application with `i18n`.
 *
 * Next.js has a matcher ask for one in front of the path it names: `/dashboard` is compiled as
 * `/:nextInternalLocale((?!_next/)[^/.]{1,})/dashboard`, unless it says `locale: false`
 * (`getMiddlewareMatchers`, `build/analysis/get-page-static-info.ts`). Its router has put one in front
 * of every path but those under `_next/` by the time it asks (`rulePathnamesOf`).
 */

/** The data prefix every matcher begins with, behind the base path (`MIDDLEWARE_NEXT_DATA_PREFIX`). */
const DATA_PREFIX = String.raw`(?:\/(_next\/data\/[^/]{1,}))?`;
/** The group that asks for a locale, as the pattern is compiled: written so since before 16.2. */
const ANY_LOCALE = String.raw`(?:\/((?!_next\/)[^/.]{1,}))`;

/**
 * A matcher's pattern without what it asks ahead of the path it names, the data prefix and the
 * locale, to be tested on a path without them (`behindLocale`); `undefined` for a matcher that asks
 * for no locale (`asksForNoLocale`).
 *
 * The locale's group takes one segment whatever it says, so the two answer alike, and what is left
 * the edge can afford. With the group's look-ahead it could split no matcher of Next.js 16.4 or later
 * from the payloads it ends with (`matcherHolds`): each request one covered was past what a test is
 * allowed, and went to the application's Function whole.
 */
export function withoutLocaleAsked(sourceRegex: string): string | undefined {
  const ahead = `${DATA_PREFIX}${ANY_LOCALE}`;
  const at = sourceRegex.indexOf(ahead);
  return at === -1
    ? undefined
    : `${sourceRegex.slice(0, at)}${sourceRegex.slice(at + ahead.length)}`;
}

/** What a matcher's data prefix and locale take of a path behind the base path. */
const AHEAD = /^(?:\/_next\/data\/[^/]+)?\/(?!_next\/)[^/.]+/u;

/**
 * A path as a matcher that asks for a locale has it past the locale (`withoutLocaleAsked`): without
 * its first segment, and for a page's data without the prefix ahead of that. `undefined` for a path
 * no such matcher holds of: one under `_next/`, and one whose first segment is no name.
 */
export function behindLocale(basePath: string, pathname: string): string | undefined {
  const underBase = pathname === basePath || pathname.startsWith(`${basePath}/`);
  const base = basePath !== '' && underBase ? basePath : '';
  const own = pathname.slice(base.length);
  const ahead = AHEAD.exec(own)?.[0];
  return ahead === undefined ? undefined : `${base}${own.slice(ahead.length)}`;
}

/**
 * Whether a matcher names no locale of its own accord (`locale: false`), in an application with
 * `i18n`. Such a one is asked of a request's path as it came as well as of the one behind its locale.
 *
 * Next.js documents it as a matcher that leaves the locale out of what it matches, over an API:
 * `{ source: '/api/:path*', locale: false }`. Its server never runs that one: it has put the default
 * locale in front of `/api/items` by the time it asks (`resolve-routes.ts`). `@next/routing`, which a
 * deployment routed by, puts none there, and the edge asked every matcher of the path as it came: what
 * such a matcher guards was guarded. A middleware asked for a request more lets it through, where one
 * no longer asked leaves the guarded open with nothing to say so.
 */
export function asksForNoLocale({ sourceRegex }: { readonly sourceRegex: string }): boolean {
  return withoutLocaleAsked(sourceRegex) === undefined;
}
