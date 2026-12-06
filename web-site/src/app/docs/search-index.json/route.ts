import { DOCS_NAV } from '@/lib/docs/nav.ts';
import { loadAllDocsPages } from '@/lib/docs/registry.ts';
import type { SearchIndex } from '@/lib/docs/search.ts';

/**
 * The search dialog's index (`components/docs/search.tsx`): every page's title, description and
 * sections, in one file the dialog fetches the first time it opens. Prerendered.
 */

export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  const pages = await loadAllDocsPages();
  const groupOf = new Map(
    DOCS_NAV.flatMap((group) => group.pages.map((slug) => [slug, group.title.en])),
  );
  const index: SearchIndex = {
    pages: pages.map((page) => ({
      slug: page.slug,
      title: page.frontmatter.title,
      description: page.frontmatter.description,
      group: groupOf.get(page.slug) ?? '',
      sections: page.sections,
    })),
  };
  return Response.json(index);
}
