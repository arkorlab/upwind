import Link from 'next/link';
import type { ReactNode } from 'react';

import { Wordmark } from '@/components/brand/mark.tsx';
import { CardField } from '@/components/brand/sand.tsx';
import { LanguageSwitcher } from '@/components/language-switcher.tsx';
import type { Locale } from '@/i18n/locales.ts';
import type { DocsChrome } from '@/lib/docs/chrome.ts';
import { docsHref, searchIndexPath } from '@/lib/docs/paths.ts';
import { localePath } from '@/lib/routes.ts';
import { LICENSE_APACHE_URL, LICENSE_MIT_URL, NPM_URL, REPOSITORY_URL } from '@/lib/site.ts';

import { buttonClasses } from './button.ts';
import { GitHubMark, Icon } from './icon.tsx';
import { MobileNav } from './mobile-nav.tsx';
import { DocsSearch } from './search.tsx';
import { ThemeSwitcher } from './theme-switcher.tsx';

/** The width the documentation's frame is laid out in, and its gutters at each size. */
export const FRAME = 'w-full px-ui-gutter sm:px-ui-gutter-wide lg:pr-ui-gutter-desktop lg:pl-0';

/** The black column the name and the sidebar stand in. */
export const COLUMN = 'lg:w-75 lg:shrink-0 lg:pl-ui-gutter-desktop';

/**
 * The bar across the top of every documentation page: the name, search in the middle where the eye
 * expects it, and the controls — the repository, the scheme, the language. On a narrow screen the
 * sidebar opens from the menu button at its start.
 */
export function DocsHeader({
  locale,
  chrome,
  sidebar,
}: {
  readonly locale: Locale;
  readonly chrome: DocsChrome;
  readonly sidebar: ReactNode;
}): ReactNode {
  return (
    <header
      data-track-placement="docs_header"
      data-narrow-field
      className="sticky top-0 z-20 max-lg:bg-field max-lg:text-on-field"
    >
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-bg focus:px-3 focus:py-2 focus:text-ui-label focus:text-fg"
      >
        {chrome.skipToContent}
      </a>
      <div className={`${FRAME} flex h-16 items-center`}>
        <div className="-ml-3 lg:hidden">
          <MobileNav label={chrome.menu} closeLabel={chrome.closeMenu}>
            {sidebar}
          </MobileNav>
        </div>
        <div className={`${COLUMN} on-field text-on-field`}>
          {/* Two links: the name goes to the product's front page, "Docs" to the documentation's. */}
          <p className="flex w-max items-end gap-2">
            <Link href={localePath(locale)} aria-label={chrome.home}>
              <Wordmark />
            </Link>
            <Link
              href={docsHref(locale, '')}
              className="text-ui-title/none text-on-field-muted underline-offset-4 hover:underline max-sm:hidden [&:lang(ja)]:text-[0.875rem]/[1.25]"
            >
              {chrome.docs}
            </Link>
          </p>
        </div>
        <div className="flex h-full flex-1 items-center justify-end gap-ui-related lg:bg-bg lg:pl-ui-gutter-desktop">
          <DocsSearch
            key={locale}
            locale={locale}
            indexPath={searchIndexPath(locale)}
            labels={{
              search: chrome.search,
              placeholder: chrome.searchPlaceholder,
              label: chrome.searchLabel,
              noResults: chrome.searchNoResults,
              loading: chrome.searchLoading,
              failed: chrome.searchFailed,
              hint: chrome.searchHint,
              close: chrome.closeSearch,
            }}
          />
          <nav
            aria-label={chrome.site}
            className="-mr-2 flex shrink-0 items-center [&_:is(a,button)]:text-current! max-lg:[&_:is(a,button)]:hover:bg-transparent! max-[22.5rem]:[&_:is(a,button)]:px-1!"
          >
            <span className="hidden sm:contents">
              <a
                href={REPOSITORY_URL}
                aria-label={chrome.repository}
                className={buttonClasses({ variant: 'ghost', size: 'sm' })}
              >
                <GitHubMark />
                <span className="hidden xl:inline">{chrome.repository}</span>
              </a>
            </span>
            <ThemeSwitcher
              label={chrome.theme}
              className={buttonClasses({ variant: 'ghost', size: 'icon-sm' })}
            />
            <LanguageSwitcher
              locale={locale}
              className={buttonClasses({ variant: 'ghost', size: 'sm' })}
            />
          </nav>
        </div>
      </div>
    </header>
  );
}

export interface Crumb {
  readonly label: string;
  readonly href?: string;
}

export function Breadcrumbs({
  crumbs,
  label,
}: {
  readonly crumbs: readonly Crumb[];
  readonly label: string;
}): ReactNode {
  return (
    <nav aria-label={label} data-track-placement="breadcrumbs" className="mb-ui-stack">
      <ol className="flex flex-wrap items-center gap-1 text-ui-caption text-muted">
        {crumbs.map((crumb, index) => (
          <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
            {index > 0 ? <Icon name="chevron-right" className="size-3" /> : null}
            {crumb.href === undefined ? (
              <span>{crumb.label}</span>
            ) : (
              <Link href={crumb.href} className="hover:text-fg">
                {crumb.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export interface PagerLink {
  readonly href: string;
  readonly title: string;
}

/**
 * "Previous" and "Next", in the sidebar's order, at the foot of the page. The next page is where
 * most readers are going, so it is the page's one picture: a field of its own, with sand off its
 * edge. On a narrow screen there is no room beside the words, and it is a plain field.
 */
export function Pager({
  previous,
  next,
  labels,
}: {
  readonly previous: PagerLink | undefined;
  readonly next: PagerLink | undefined;
  readonly labels: { readonly previous: string; readonly next: string };
}): ReactNode {
  return (
    <nav
      aria-label={`${labels.previous} / ${labels.next}`}
      data-track-placement="pager"
      className="mt-ui-section grid grid-cols-1 gap-ui-stack"
    >
      {next === undefined ? null : (
        <Link
          href={next.href}
          rel="next"
          className="on-field group/pager relative flex min-h-36 flex-col justify-between gap-6 bg-field p-7 text-on-field sm:min-h-56"
        >
          <CardField className="max-sm:hidden" />
          <span className="relative flex items-center gap-1.5 text-ui-label text-on-field-muted">
            {labels.next}
            <Icon
              name="arrow-right"
              className="size-4 transition-transform group-hover/pager:translate-x-1"
            />
          </span>
          <span className="relative max-w-[11em] text-[clamp(1.5rem,2.6vw,2.125rem)]/[1.15] font-[650] tracking-[-0.04em] wrap-anywhere [word-break:auto-phrase] sm:max-w-[45%]">
            {next.title}
          </span>
        </Link>
      )}
      {previous === undefined ? null : (
        <Link
          href={previous.href}
          rel="prev"
          className="flex w-max max-w-full items-center gap-ui-inline py-2 text-ui-label underline-offset-4 hover:underline"
        >
          <Icon name="arrow-left" className="size-4" />
          <span className="shrink-0 text-muted">{labels.previous}</span>
          <span className="min-w-0 font-medium wrap-anywhere">{previous.title}</span>
        </Link>
      )}
    </nav>
  );
}

export function DocsFooter({
  locale,
  chrome,
}: {
  readonly locale: Locale;
  readonly chrome: DocsChrome;
}): ReactNode {
  const link = 'hover:text-fg';
  return (
    <footer data-track-placement="docs_footer" className="mt-auto border-t-ui border-line lg:ml-75">
      <div
        className={`${FRAME} flex flex-wrap items-center justify-between gap-ui-stack py-ui-section text-ui-caption text-muted lg:pl-ui-gutter-desktop`}
      >
        <p>{chrome.footer}</p>
        <p className="flex flex-wrap gap-x-ui-stack gap-y-1">
          <Link href={localePath(locale)} className={link}>
            stayingupwind.com
          </Link>
          <a href={REPOSITORY_URL} className={link}>
            GitHub
          </a>
          <a href={NPM_URL} className={link}>
            npm
          </a>
          <a href={LICENSE_MIT_URL} className={link}>
            MIT
          </a>
          <a href={LICENSE_APACHE_URL} className={link}>
            Apache-2.0
          </a>
        </p>
      </div>
    </footer>
  );
}
