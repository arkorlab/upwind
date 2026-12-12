import { DOCS_NAV } from './nav.ts';
import { docsMarkdownUrl } from './paths.ts';
import { loadAllDocsPages } from './registry.ts';
import type { DocsPage } from './types.ts';

/**
 * The documentation as an agent reads it: `/llms.txt`, an index of every page's Markdown in the
 * format llmstxt.org describes, and `/llms-full.txt`, every page's Markdown in one file.
 */

const SUMMARY =
  "Upwind is the open-source deployment adapter and runtime for Next.js: your own `next build`, through Next.js's official Adapter API, writes one deployment bundle (`.arkor/`) that runs on Cloudflare Workers, on a plain Node.js server, or on any host that implements the bundle's documented schema. No fork, no rewrite: the app stays plain Next.js.";

const NOTES = [
  'Every page below is plain Markdown; the same page with navigation is at the URL without `.md`.',
  'Features marked "Next release" are in the repository but not in the npm release (Upwind 0.5.0) yet.',
  'Commands use pnpm. With npm, Yarn or Bun, see the package-manager notes on each page.',
];

async function pagesBySlug(): Promise<Map<string, DocsPage>> {
  const pages = await loadAllDocsPages();
  return new Map(pages.map((page) => [page.slug, page]));
}

export async function llmsTxt(): Promise<string> {
  const pages = await pagesBySlug();
  const lines = ['# Upwind', '', `> ${SUMMARY}`, '', ...NOTES.map((note) => `- ${note}`), ''];
  for (const group of DOCS_NAV) {
    lines.push(`## ${group.title.en}`, '');
    for (const slug of group.pages) {
      const page = pages.get(slug);
      if (page !== undefined) {
        const status = page.frontmatter.status === 'next-release' ? ' (next release)' : '';
        lines.push(
          `- [${page.frontmatter.title}](${docsMarkdownUrl(slug)})${status}: ${page.frontmatter.description}`,
        );
      }
    }
    lines.push('');
  }
  lines.push(
    '## Optional',
    '',
    `- [Every page in one file](https://www.stayingupwind.com/llms-full.txt): the whole documentation as one Markdown file.`,
    '',
  );
  return lines.join('\n');
}

export async function llmsFullTxt(): Promise<string> {
  const pages = await pagesBySlug();
  const parts = ['# Upwind documentation', '', `> ${SUMMARY}`, ''];
  for (const group of DOCS_NAV) {
    for (const slug of group.pages) {
      const page = pages.get(slug);
      if (page !== undefined) {
        parts.push('---', '', `<!-- ${docsMarkdownUrl(slug)} -->`, '', page.markdown.trim(), '');
      }
    }
  }
  return parts.join('\n');
}
