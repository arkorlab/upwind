import type { Locale } from '@/i18n/locales.ts';
import { localePath } from '@/lib/routes.ts';
import { REPOSITORY_URL, SITE_URL } from '@/lib/site.ts';

/**
 * Where a documentation page lives, in each of the forms a reader or an agent asks for it.
 *
 * HTML uses the locale prefix. Files bypass locale negotiation, so Japanese files carry
 * an explicit .ja suffix and existing English URLs keep their original spelling.
 */

/** `/docs` for the overview, `/docs/<slug>` for the rest: the path without a locale. */
export function docsPath(slug: string): string {
  return slug === '' ? '/docs' : `/docs/${slug}`;
}

export function docsHref(locale: Locale, slug: string): string {
  return localePath(locale, docsPath(slug));
}

/** The page as Markdown. The overview's is `index.md`, since `/docs.md` would sit outside `/docs/`. */
export function docsMarkdownPath(slug: string, locale: Locale): string {
  return `/docs/${slug === '' ? 'index' : slug}${locale === 'ja' ? '.ja' : ''}.md`;
}

export function docsMarkdownUrl(slug: string, locale: Locale): string {
  return `${SITE_URL}${docsMarkdownPath(slug, locale)}`;
}

export function docsPageUrl(slug: string, locale: Locale): string {
  return `${SITE_URL}${docsHref(locale, slug)}`;
}

/** The file's "Edit" page on GitHub, from the repository path the loader recorded. */
export function docsEditUrl(source: string): string {
  return `${REPOSITORY_URL}/edit/main/${source}`;
}

/**
 * A link written in a page, for the locale it is shown in.
 *
 * Pages link to one another as `/docs/…`, the English address; on the Japanese side the same link
 * goes to the Japanese translation, so a reader who chose Japanese stays there. Anything else
 * — an anchor, another site, a `.md` file — is left as written.
 */
export function localizeDocsLink(href: string, locale: Locale): string {
  if (locale === 'en' || !/^\/docs(?:[/?#]|$)/u.test(href) || /\.md(?:[?#]|$)/u.test(href)) {
    return href;
  }
  return `/ja${href}`;
}

export function llmsTxtPath(locale: Locale): string {
  return locale === 'ja' ? '/llms.ja.txt' : '/llms.txt';
}

export function llmsFullTxtPath(locale: Locale): string {
  return locale === 'ja' ? '/llms-full.ja.txt' : '/llms-full.txt';
}

export function searchIndexPath(locale: Locale): string {
  return locale === 'ja' ? '/docs/search-index.ja.json' : '/docs/search-index.json';
}
