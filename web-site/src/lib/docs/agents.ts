import { defaultLocale, type Locale } from '@/i18n/locales.ts';
import { SITE_URL, SUPPORTED_NEXT_RANGE } from '@/lib/site.ts';

import { DOCS_NAV } from './nav.ts';
import { docsMarkdownUrl, llmsFullTxtPath } from './paths.ts';
import { loadAllDocsPages } from './registry.ts';
import type { DocsPage } from './types.ts';

/**
 * The documentation as an agent reads it: `/llms.txt`, an index of every page's Markdown in the
 * format llmstxt.org describes, and `/llms-full.txt`, every page's Markdown in one file.
 */

const copy = {
  en: {
    title: 'Upwind documentation',
    summary:
      "Upwind is an open-source Next.js deployment adapter by Arkor: your own `next build`, through the Next.js Adapter API, writes one deployment bundle (`.arkor/`) that runs on Cloudflare Workers, on a plain Node.js server, or on any host that implements the bundle's documented schema. No fork, no rewrite: the app stays plain Next.js.",
    notes: [
      `To try Upwind on an existing Next.js app, follow ${SITE_URL}/SKILL.md: a read-only diagnosis first, then a build of a disposable copy.`,
      'Every page below is plain Markdown; the same page with navigation is at the URL without `.md`.',
      'Features marked "Next release" are in the repository but not in the npm release (Upwind 0.8.0) yet.',
      `It needs Next.js ${SUPPORTED_NEXT_RANGE}, is before 1.0, and is not on Next.js's list of verified adapters. When another tool fits better: ${docsMarkdownUrl('resources/comparison', 'en')}`,
      'Commands use pnpm. With npm, Yarn or Bun, see the package-manager notes on each page.',
    ],
    nextRelease: ' (next release)',
    fullLink: 'Every page in one file',
    fullDescription: 'the whole documentation as one Markdown file.',
  },
  ja: {
    title: 'Upwind ドキュメント',
    summary:
      'Upwind は、Arkor が開発するオープンソースの Next.js デプロイアダプターです。いつもの `next build` が Next.js の Adapter API を通じて 1 つのデプロイ用バンドル（`.arkor/`）を生成します。Cloudflare Workers、通常の Node.js サーバー、または公開されているバンドルのスキーマを実装したホストで動作します。フォークも書き換えも不要で、アプリは通常の Next.js のままです。',
    notes: [
      `既存の Next.js アプリで Upwind を試すには、${SITE_URL}/SKILL.md（英語）に従ってください。最初の診断は何も書き込まず、その後は使い捨てのコピーをビルドします。`,
      '以下の各ページはプレーンな Markdown です。ナビゲーション付きで開くには、URL の `/docs/` を `/ja/docs/` に置き換え、末尾の `.ja.md` を外してください。概要は `/ja/docs` です。',
      '「次のリリース」とある機能はリポジトリーにありますが、npm のリリース（Upwind 0.8.0）にはまだ含まれていません。',
      `Next.js ${SUPPORTED_NEXT_RANGE} が必要です。1.0 より前のソフトウェアで、Next.js の verified adapter の一覧には含まれていません。ほかのツールが適する場合: ${docsMarkdownUrl('resources/comparison', 'ja')}`,
      'コマンド例は pnpm を使います。npm、Yarn、Bun を使う場合は各ページのパッケージマネージャーに関する注記をご覧ください。',
    ],
    nextRelease: '（次のリリース）',
    fullLink: '全ページをまとめて読む',
    fullDescription: 'ドキュメント全体を 1 つの Markdown ファイルにまとめています。',
  },
};

async function pagesBySlug(locale: Locale): Promise<Map<string, DocsPage>> {
  const pages = await loadAllDocsPages(locale);
  return new Map(pages.map((page) => [page.slug, page]));
}

export async function llmsTxt(locale: Locale = defaultLocale): Promise<string> {
  const pages = await pagesBySlug(locale);
  const text = copy[locale];
  const lines = [
    '# Upwind',
    '',
    `> ${text.summary}`,
    '',
    ...text.notes.map((note) => `- ${note}`),
    '',
  ];
  for (const group of DOCS_NAV) {
    lines.push(`## ${group.title[locale]}`, '');
    for (const slug of group.pages) {
      const page = pages.get(slug);
      if (page !== undefined) {
        const status = page.frontmatter.status === 'next-release' ? text.nextRelease : '';
        lines.push(
          `- [${page.frontmatter.title}](${docsMarkdownUrl(slug, locale)})${status}: ${page.frontmatter.description}`,
        );
      }
    }
    lines.push('');
  }
  lines.push(
    // llmstxt.org reserves this exact heading for links a client may skip.
    '## Optional',
    '',
    `- [${text.fullLink}](${SITE_URL}${llmsFullTxtPath(locale)}): ${text.fullDescription}`,
    '',
  );
  return lines.join('\n');
}

export async function llmsFullTxt(locale: Locale = defaultLocale): Promise<string> {
  const pages = await pagesBySlug(locale);
  const text = copy[locale];
  const parts = [`# ${text.title}`, '', `> ${text.summary}`, ''];
  for (const group of DOCS_NAV) {
    for (const slug of group.pages) {
      const page = pages.get(slug);
      if (page !== undefined) {
        parts.push(
          '---',
          '',
          `<!-- ${docsMarkdownUrl(slug, locale)} -->`,
          '',
          page.markdown.trim(),
          '',
        );
      }
    }
  }
  return parts.join('\n');
}
