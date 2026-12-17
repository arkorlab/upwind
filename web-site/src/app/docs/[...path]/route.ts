import { docsSlugs, loadDocsPage } from '@/lib/docs/registry.ts';

/**
 * `/docs/<page>.md`: a page as plain Markdown, for "Copy page", for "View as Markdown", and for an
 * agent that was handed the link by a prompt. The overview is `/docs/index.md`.
 *
 * A path with a dot in it, which the proxy's matcher leaves alone: it is one file in one language,
 * served as it stands rather than rewritten under a locale. Prerendered, like the pages.
 */

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams(): { path: string[] }[] {
  return docsSlugs().map((slug) => {
    const segments = (slug === '' ? 'index' : slug).split('/');
    const last = segments.pop() ?? 'index';
    return { path: [...segments, `${last}.md`] };
  });
}

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly path: readonly string[] }> },
): Promise<Response> {
  const joined = (await context.params).path.join('/');
  const slug = joined.endsWith('.md') ? joined.slice(0, -'.md'.length) : undefined;
  const page = slug === undefined ? undefined : await loadDocsPage(slug === 'index' ? '' : slug);
  if (page === undefined) {
    return new Response('Not found\n', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response(page.markdown, {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  });
}
