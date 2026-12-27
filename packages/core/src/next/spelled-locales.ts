import { order, releaseOf } from './releases.ts';

/** The first release that keeps a locale a request spells in the path of an App Router route. */
const KEPT_RELEASE = '16.5.0';

/**
 * Whether a Next.js version, in an application with `i18n`, looks an App Router route up by the
 * path as a request spells it, a locale in front of it included: `/fr/blog/one` is a page of
 * `app/[locale]/blog/[slug]`, and none of `app/blog/[slug]`, whose pages have no locale.
 *
 * Its router puts the default locale in front of a path that names none, and takes it off again
 * for the App Router. From 16.5 it keeps whether the locale is one it put there itself
 * (`localePathWasInferred`, `server/lib/router-utils/resolve-routes.ts`) and takes no other off. The
 * releases before take off whichever locale is there by then, a rewrite's too, and match no dynamic
 * route of the App Router for a request that spelled one: `/fr/blog/one` is no page of either there,
 * and one of `app/[locale]` that a locale of `i18n` would name is never found.
 *
 * A prerelease is judged by the release it is numbered as, and a version that cannot be read is
 * taken for a later one.
 */
export function keepsSpelledLocales(version: string): boolean {
  const asked = releaseOf(version);
  const kept = releaseOf(KEPT_RELEASE);
  return asked === undefined || kept === undefined || order(asked, kept) >= 0;
}
