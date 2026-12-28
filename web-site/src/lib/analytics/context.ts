/**
 * What part of the site an event happened on, added to every event before it is sent — PostHog's
 * own `$pageview`, `$autocapture` and `$web_vitals` as much as this site's — so that any insight
 * can be broken down by it without a regular expression over `$pathname`.
 *
 * - `site_area`: `landing` (`/`, `/ja`), `community` (`/community`, `/ja/community`),
 *   `docs` (`/docs/…`, `/ja/docs/…`), or `other`.
 * - `site_locale`: the language the page was in, from its path: `ja` under `/ja`, else `en`.
 * - `docs_slug`: on a documentation page, which one — `index` for the overview,
 *   `get-started/quick-start` for a page, `(unknown)` for one that does not exist (`sanitize.ts`) —
 *   the same in both languages, which share the text.
 */

import type { Locale } from '@/i18n/locales.ts';

export interface SiteContext {
  readonly site_area: 'landing' | 'community' | 'docs' | 'other';
  readonly site_locale: Locale;
  readonly docs_slug?: string;
}

export function siteContext(pathname: string): SiteContext {
  const segments = pathname.split('/').filter((segment) => segment !== '');
  const site_locale: Locale = segments[0] === 'ja' ? 'ja' : 'en';
  const rest = site_locale === 'ja' ? segments.slice(1) : segments;
  if (rest.length === 0) {
    return { site_area: 'landing', site_locale };
  }
  if (rest.length === 1 && rest[0] === 'community') {
    return { site_area: 'community', site_locale };
  }
  if (rest[0] === 'docs') {
    const slug = rest.slice(1).join('/');
    return { site_area: 'docs', site_locale, docs_slug: slug === '' ? 'index' : slug };
  }
  return { site_area: 'other', site_locale };
}
