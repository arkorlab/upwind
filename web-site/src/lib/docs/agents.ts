import { defaultLocale, type Locale } from '@/i18n/locales.ts';
import { PROOF_REPORT, PROOF_ROWS, PROOF_SUBJECT } from '@/lib/landing.ts';
import { SITE_URL, SUPPORTED_NEXT_RANGE } from '@/lib/site.ts';

import { DOCS_NAV } from './nav.ts';
import { docsMarkdownUrl, llmsFullTxtPath } from './paths.ts';
import { loadAllDocsPages } from './registry.ts';
import type { DocsPage } from './types.ts';

/**
 * The documentation as an agent reads it: `/llms.txt`, an index of every page's Markdown in the
 * format llmstxt.org describes, and `/llms-full.txt`, every page's Markdown in one file.
 */

/** Next.js's own deployment tests, by how many of them failed: the first row of the landing page's table. */
const [upwindFailed, openNextFailed, vinextFailed] = PROOF_ROWS[0].figures;

const copy = {
  en: {
    title: 'Upwind documentation',
    summary:
      "Upwind is an open-source Next.js deployment adapter by Arkor: your own `next build`, through the Next.js Adapter API, writes one deployment bundle (`.arkor/`) that runs on Cloudflare Workers, on a plain Node.js server, or on any host that implements the bundle's documented schema. No fork, no rewrite: the app stays plain Next.js.",
    notes: [
      `Why Upwind: an app behaves on it much as with \`next start\`. Of the 4,778 of Next.js's own deployment tests that \`next start\` passes, Upwind fails ${upwindFailed}, OpenNext ${openNextFailed} and vinext ${vinextFailed}, each in its local preview (${PROOF_SUBJECT.versions}). We develop Upwind against these tests. All three compared, and how each was measured: ${docsMarkdownUrl(PROOF_REPORT, 'en')}`,
      `To try Upwind on an existing Next.js app, follow ${SITE_URL}/SKILL.md: \`upwind try\` builds and checks a temporary copy, and changes nothing in the app.`,
      `It takes Next.js ${SUPPORTED_NEXT_RANGE}, and Node.js 24.10 or later to build. \`upwind deploy\` needs a Cloudflare account on Workers Paid, which starts at $5 a month with no charge for data transfer; Vercel Pro starts at $20. A Node.js server needs no account.`,
      'Every page below is plain Markdown; the same page with navigation is at the URL without `.md`.',
      'The pages describe Upwind 0.9.0, the release on npm. What is marked "Next release" comes with the one after it.',
      'Commands use pnpm. With npm, Yarn or Bun, see the package-manager notes on each page.',
    ],
    nextRelease: ' (next release)',
    fullLink: 'Every page in one file',
    fullDescription: (megabytes: string) =>
      `the whole documentation as one Markdown file, ${megabytes} MB. For one task, read the pages above.`,
  },
  ja: {
    title: 'Upwind ドキュメント',
    summary:
      'Upwind は、Arkor が開発するオープンソースの Next.js デプロイアダプターです。いつもの `next build` が Next.js の Adapter API を通じて 1 つのデプロイ用バンドル（`.arkor/`）を生成します。Cloudflare Workers、通常の Node.js サーバー、または公開されているバンドルのスキーマを実装したホストで動作します。フォークも書き換えも不要で、アプリは通常の Next.js のままです。',
    notes: [
      `Upwind を選ぶ理由: アプリが \`next start\` に近い動作をします。Next.js 自身のデプロイテストのうち \`next start\` が合格する 4,778 件で失敗した件数は、Upwind が ${upwindFailed} 件、OpenNext が ${openNextFailed} 件、vinext が ${vinextFailed} 件です（各ツールのローカル環境で計測。${PROOF_SUBJECT.versions}）。Upwind はこのテストを使って開発しています。3 つの比較と測定方法: ${docsMarkdownUrl(PROOF_REPORT, 'ja')}`,
      `既存の Next.js アプリで Upwind を試すには、${SITE_URL}/SKILL.md（英語）に従ってください。\`upwind try\` が一時的なコピーをビルドして確認し、アプリは変更しません。`,
      `Next.js ${SUPPORTED_NEXT_RANGE} に対応し、ビルドには Node.js 24.10 以上を使います。\`upwind deploy\` には Workers Paid の Cloudflare アカウントが必要です。料金は月額 5 ドルからで、データ転送は無料です（Vercel Pro は月額 20 ドルから）。Node.js サーバーで動かす場合、アカウントは不要です。`,
      '以下の各ページはプレーンな Markdown です。ナビゲーション付きで開くには、URL の `/docs/` を `/ja/docs/` に置き換え、末尾の `.ja.md` を外してください。概要は `/ja/docs` です。',
      '各ページは、npm で公開している Upwind 0.9.0 の説明です。「次のリリース」とある機能は、その次のリリースに入ります。',
      'コマンド例は pnpm を使います。npm、Yarn、Bun を使う場合は各ページのパッケージマネージャーに関する注記をご覧ください。',
    ],
    nextRelease: '（次のリリース）',
    fullLink: '全ページをまとめて読む',
    fullDescription: (megabytes: string) =>
      `ドキュメント全体を 1 つの Markdown ファイルにまとめています（${megabytes} MB）。1 つの作業だけなら、上の各ページを読んでください。`,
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
  // An agent that fetches the whole file for one question fills its context with it: say its size.
  const bytes = new TextEncoder().encode(await llmsFullTxt(locale)).length;
  const fullDescription = text.fullDescription((bytes / 1e6).toFixed(1));
  lines.push(
    // llmstxt.org reserves this exact heading for links a client may skip.
    '## Optional',
    '',
    `- [${text.fullLink}](${SITE_URL}${llmsFullTxtPath(locale)}): ${fullDescription}`,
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
