import type { Locale } from '@/i18n/locales.ts';

import { docsGroupOf } from './nav.ts';
import { loadAllDocsPages } from './registry.ts';
import type { SearchIndex } from './search.ts';

/** Each locale has its own prerendered index, with the same headings and anchors as its pages. */
export async function searchIndex(locale: Locale): Promise<SearchIndex> {
  const pages = await loadAllDocsPages(locale);
  return {
    pages: pages.map((page) => ({
      slug: page.slug,
      title: page.frontmatter.title,
      description: page.frontmatter.description,
      group: docsGroupOf(page.slug)?.title[locale] ?? '',
      sections: page.sections,
    })),
  };
}
