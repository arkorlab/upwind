import { locales } from '@/i18n/locales.ts';
import { docsMarkdownPath } from '@/lib/docs/paths.ts';
import { docsSlugs, loadDocsPage } from '@/lib/docs/registry.ts';

/**
 * The proxy leaves dotted paths alone. Prerender both `/docs/<page>.md` and `/docs/<page>.ja.md`
 * and look up the requested file by that same path, independently of the reader's locale cookie.
 */

export const dynamic = 'force-static';
export const dynamicParams = false;

const files = new Map(
  locales.flatMap((locale) =>
    docsSlugs().map((slug) => [docsMarkdownPath(slug, locale), { slug, locale }] as const),
  ),
);

export function generateStaticParams(): { path: string[] }[] {
  return Array.from(files.keys(), (path) => ({ path: path.slice('/docs/'.length).split('/') }));
}

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly path: readonly string[] }> },
): Promise<Response> {
  const file = files.get(`/docs/${(await context.params).path.join('/')}`);
  const page = file && (await loadDocsPage(file.slug, file.locale));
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
