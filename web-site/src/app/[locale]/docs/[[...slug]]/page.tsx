import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { ArticleEndView } from '@/components/analytics/article-end-view.tsx';
import {
  Breadcrumbs,
  DocsFooter,
  DocsHeader,
  FRAME,
  Pager,
  type PagerLink,
} from '@/components/docs/frame.tsx';
import { Icon } from '@/components/docs/icon.tsx';
import { InlineText, MarkdownBody, plainDescription } from '@/components/docs/markdown-body.tsx';
import { PageActions } from '@/components/docs/page-actions.tsx';
import { Sidebar, type SidebarGroup } from '@/components/docs/sidebar.tsx';
import { Toc } from '@/components/docs/toc.tsx';
import { JsonLd } from '@/components/json-ld.tsx';
import { dictionary } from '@/content/dictionary.ts';
import { resolveLocale } from '@/i18n/resolve-locale.ts';
import { type DocsChrome, docsChrome } from '@/lib/docs/chrome.ts';
import { DOCS_NAV, DOCS_ORDER, docsGroupOf } from '@/lib/docs/nav.ts';
import {
  docsEditUrl,
  docsHref,
  docsMarkdownPath,
  docsPageUrl,
  docsPath,
  llmsTxtPath,
} from '@/lib/docs/paths.ts';
import { docsSlugs, loadAllDocsPages, loadDocsPage } from '@/lib/docs/registry.ts';
import type { DocsPage } from '@/lib/docs/types.ts';
import { buildPageMetadata } from '@/lib/metadata.ts';
import { ISSUES_URL } from '@/lib/site.ts';
import { docsStructuredData } from '@/lib/structured-data.ts';

/**
 * A documentation page: the frame (header, sidebar, "On this page"), the page's own Markdown, and
 * the ways out of it — the previous and next page, the file on GitHub, the Markdown for an agent.
 *
 * Every page is prerendered, in both languages, at `/docs/…` and `/ja/docs/…`.
 * A slug the registry does not know is a 404.
 */

interface DocsParams {
  readonly params: Promise<{ readonly locale: string; readonly slug?: readonly string[] }>;
}

export const dynamicParams = false;

export function generateStaticParams(): { slug: string[] }[] {
  return docsSlugs().map((slug) => ({ slug: slug === '' ? [] : slug.split('/') }));
}

async function resolve(props: DocsParams) {
  const { locale: raw, slug = [] } = await props.params;
  const locale = resolveLocale(raw);
  const key = slug.join('/');
  const page = await loadDocsPage(key, locale);
  if (page === undefined) {
    notFound();
  }
  return { locale, key, page };
}

export async function generateMetadata(props: DocsParams): Promise<Metadata> {
  const { locale, key, page } = await resolve(props);
  const copy = dictionary(locale);
  const overviewTitle = locale === 'ja' ? 'Upwind ドキュメント' : 'Upwind documentation';
  const docsTitle = locale === 'ja' ? 'Upwind ドキュメント' : 'Upwind docs';
  const title = key === '' ? overviewTitle : `${page.frontmatter.title} · ${docsTitle}`;
  return {
    ...buildPageMetadata({
      locale,
      title,
      description: plainDescription(page.frontmatter.description),
      siteName: copy.meta.siteName,
      imageAlt: copy.meta.ogImageAlt,
      path: docsPath(key),
      type: 'article',
    }),
    // The page's Markdown, for a tool that looks for it from the HTML.
    other: { 'llms-markdown': docsMarkdownPath(key, locale) },
  };
}

function sidebarLabel(page: DocsPage): string {
  return page.frontmatter.sidebar ?? page.frontmatter.title;
}

/** The one-word marker beside a sidebar entry that is not in the npm release yet. */
function marker(page: DocsPage, locale: 'en' | 'ja'): string | undefined {
  if (page.frontmatter.status === 'next-release') {
    return locale === 'ja' ? '次版' : 'Next';
  }
  if (page.frontmatter.status === 'experimental') {
    return locale === 'ja' ? '実験的' : 'Exp.';
  }
  return undefined;
}

function StatusNote({
  status,
  chrome,
}: {
  readonly status: string;
  readonly chrome: DocsChrome;
}): ReactNode {
  const entry = chrome.status[status];
  if (entry === undefined) {
    return null;
  }
  return (
    <p className="mt-ui-stack flex items-start gap-ui-inline rounded-ui border-ui border-line bg-surface px-ui-stack py-ui-related text-ui-body">
      <Icon name="info" className="mt-0.5 size-4" />
      <span>
        <span className="font-medium">
          {entry.label}
          {chrome.statusSeparator}
        </span>{' '}
        <span className="text-muted">{entry.description}</span>
      </span>
    </p>
  );
}

export default async function DocsPageRoute(props: DocsParams): Promise<ReactNode> {
  const { locale, key, page } = await resolve(props);
  const chrome = docsChrome(locale);
  const pages = await loadAllDocsPages(locale);
  const bySlug = new Map(pages.map((entry) => [entry.slug, entry]));

  const groups: SidebarGroup[] = DOCS_NAV.map((group) => ({
    id: group.id,
    title: group.title[locale],
    items: group.pages.flatMap((slug) => {
      const entry = bySlug.get(slug);
      return entry === undefined
        ? []
        : [{ slug, label: sidebarLabel(entry), marker: marker(entry, locale) }];
    }),
  }));
  const sidebar = (
    <Sidebar groups={groups} activeSlug={key} locale={locale} label={chrome.navigation} />
  );

  const position = DOCS_ORDER.indexOf(key);
  const link = (slug: string | undefined): PagerLink | undefined => {
    const entry = slug === undefined ? undefined : bySlug.get(slug);
    return slug === undefined || entry === undefined
      ? undefined
      : { href: docsHref(locale, slug), title: sidebarLabel(entry) };
  };
  const previous = position > 0 ? link(DOCS_ORDER[position - 1]) : undefined;
  const next = position !== -1 ? link(DOCS_ORDER[position + 1]) : undefined;

  const group = docsGroupOf(key);
  const crumbs = [
    { label: chrome.docs, href: docsHref(locale, '') },
    ...(key === '' || group === undefined ? [] : [{ label: group.title[locale] }]),
  ];

  return (
    <>
      <JsonLd
        data={docsStructuredData({
          locale,
          slug: key,
          title: page.frontmatter.title,
          description: plainDescription(page.frontmatter.description),
          docsLabel: chrome.docs,
        })}
      />
      <DocsHeader locale={locale} chrome={chrome} sidebar={sidebar} />
      <div id="top" className={`${FRAME} flex flex-1 gap-ui-gutter-desktop`}>
        <aside
          data-track-placement="sidebar"
          className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-64 shrink-0 overflow-y-auto py-ui-section pr-ui-inline lg:block"
        >
          {sidebar}
        </aside>
        <main id="content" className="flex min-w-0 flex-1 gap-ui-gutter-desktop py-ui-reading">
          <article className="min-w-0 flex-1 xl:max-w-3xl">
            <Breadcrumbs crumbs={crumbs} label={chrome.breadcrumbs} />
            <header className="pb-ui-group">
              <div className="flex flex-wrap items-start justify-between gap-x-ui-group gap-y-ui-stack">
                <h1 className="min-w-0 flex-1 basis-80 text-headline font-semibold tracking-tight text-balance">
                  {page.frontmatter.title}
                </h1>
                <PageActions
                  locale={locale}
                  markdownPath={docsMarkdownPath(key, locale)}
                  pageUrl={docsPageUrl(key, locale)}
                  llmsPath={llmsTxtPath(locale)}
                  labels={{
                    copyPage: chrome.copyPage,
                    copied: chrome.copied,
                    failed: chrome.copyFailed,
                    moreActions: chrome.moreActions,
                    copyPageDescription: chrome.copyPageDescription,
                    viewMarkdown: chrome.viewMarkdown,
                    viewMarkdownDescription: chrome.viewMarkdownDescription,
                    openInClaude: chrome.openInClaude,
                    openInChatGpt: chrome.openInChatGpt,
                    openInDescription: chrome.openInDescription,
                    llmsTxt: chrome.llmsTxt,
                    llmsTxtDescription: chrome.llmsTxtDescription,
                  }}
                />
              </div>
              <p className="mt-ui-related text-lead text-pretty text-muted">
                <InlineText text={page.frontmatter.description} />
              </p>
              {page.frontmatter.status === undefined ? null : (
                <StatusNote status={page.frontmatter.status} chrome={chrome} />
              )}
            </header>
            <div data-track-placement="docs_content" className="min-w-0">
              <MarkdownBody tree={page.tree} locale={locale} chrome={chrome} />
            </div>
            <ArticleEndView slug={key} />
            <div
              data-track-placement="docs_page_footer"
              className="mt-16 flex flex-wrap gap-x-ui-group gap-y-ui-inline text-ui-body text-muted"
            >
              <a
                href={docsEditUrl(page.source)}
                className="inline-flex items-center gap-ui-inline hover:text-fg"
              >
                <Icon name="pencil" className="size-3.5" />
                {chrome.editPage}
              </a>
              <a href={ISSUES_URL} className="inline-flex items-center gap-ui-inline hover:text-fg">
                <Icon name="message-circle" className="size-3.5" />
                {chrome.reportIssue}
              </a>
            </div>
            <Pager
              previous={previous}
              next={next}
              labels={{ previous: chrome.previous, next: chrome.next }}
            />
          </article>
          <aside
            data-track-placement="toc"
            className="sticky top-14 hidden max-h-[calc(100dvh-3.5rem)] w-56 shrink-0 self-start overflow-y-auto py-ui-inline xl:block"
          >
            <Toc entries={page.toc} label={chrome.onThisPage} backToTop={chrome.backToTop} />
          </aside>
        </main>
      </div>
      <DocsFooter locale={locale} chrome={chrome} />
    </>
  );
}
