import type { Locale } from '@/i18n/locales.ts';
import { localePath } from '@/lib/routes.ts';
import { REPOSITORY_URL, SITE_URL } from '@/lib/site.ts';

/**
 * Where a documentation page lives, in each of the forms a reader or an agent asks for it.
 *
 * The page itself is `/docs/<slug>` in English and `/ja/docs/<slug>` with Japanese around it (the
 * text is English in both). Its Markdown is one address for both, `/docs/<slug>.md` — a path with a
 * dot, which the proxy's matcher leaves alone, so it is served as the file it is.
 */

/** `/docs` for the overview, `/docs/<slug>` for the rest: the path without a locale. */
export function docsPath(slug: string): string {
  return slug === '' ? '/docs' : `/docs/${slug}`;
}

export function docsHref(locale: Locale, slug: string): string {
  return localePath(locale, docsPath(slug));
}

/** The page as Markdown. The overview's is `index.md`, since `/docs.md` would sit outside `/docs/`. */
export function docsMarkdownPath(slug: string): string {
  return `/docs/${slug === '' ? 'index' : slug}.md`;
}

export function docsMarkdownUrl(slug: string): string {
  return `${SITE_URL}${docsMarkdownPath(slug)}`;
}

export function docsPageUrl(slug: string): string {
  return `${SITE_URL}${docsPath(slug)}`;
}

/** The file's "Edit" page on GitHub, from the repository path the loader recorded. */
export function docsEditUrl(source: string): string {
  return `${REPOSITORY_URL}/edit/main/${source}`;
}

/**
 * A link written in a page, for the locale it is shown in.
 *
 * Pages link to one another as `/docs/…`, the English address; on the Japanese side the same link
 * goes to the Japanese frame of that page, so a reader who chose Japanese stays there. Anything else
 * — an anchor, another site, a `.md` file — is left as written.
 */
export function localizeDocsLink(href: string, locale: Locale): string {
  if (locale === 'en' || !/^\/docs(?:[/?#]|$)/u.test(href) || /\.md(?:[?#]|$)/u.test(href)) {
    return href;
  }
  return `/ja${href}`;
}

export const LLMS_TXT_PATH = '/llms.txt';
export const LLMS_FULL_TXT_PATH = '/llms-full.txt';
export const SEARCH_INDEX_PATH = '/docs/search-index.json';
