import Link from 'next/link';
import type { ReactNode } from 'react';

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
export const FRAME =
  'mx-auto w-full max-w-[90rem] px-ui-gutter sm:px-ui-gutter-wide lg:px-ui-gutter-desktop';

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
      className="sticky top-0 z-20 border-b-ui border-line bg-bg/95 backdrop-blur supports-backdrop-filter:bg-bg/80"
    >
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:m-3 focus:rounded-ui focus:bg-bg focus:px-3 focus:py-2 focus:text-ui-label"
      >
        {chrome.skipToContent}
      </a>
      <div className={`${FRAME} flex h-14 items-center gap-ui-related`}>
        <div className="-ml-2 lg:hidden">
          <MobileNav label={chrome.menu} closeLabel={chrome.closeMenu}>
            {sidebar}
          </MobileNav>
        </div>
        <Link
          href={docsHref(locale, '')}
          className="flex shrink-0 items-center gap-ui-inline"
          aria-label={`Upwind ${chrome.docs}`}
        >
          <span className="font-mono text-ui-title font-semibold tracking-tight">Upwind</span>
          <span className="hidden text-ui-body text-muted sm:inline">{chrome.docs}</span>
        </Link>
        <div className="flex flex-1 justify-end md:justify-center">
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
        </div>
        <nav aria-label={chrome.site} className="flex shrink-0 items-center gap-1">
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

/** "Previous" and "Next", in the sidebar's order, as two cards at the foot of the page. */
export function Pager({
  previous,
  next,
  labels,
}: {
  readonly previous: PagerLink | undefined;
  readonly next: PagerLink | undefined;
  readonly labels: { readonly previous: string; readonly next: string };
}): ReactNode {
  const card =
    'group/pager flex min-w-0 flex-col gap-1 rounded-ui border-ui border-line p-ui-stack transition-colors hover:border-control-border hover:bg-surface';
  return (
    <nav
      aria-label={`${labels.previous} / ${labels.next}`}
      data-track-placement="pager"
      className="mt-ui-section grid gap-ui-stack sm:grid-cols-2"
    >
      {previous === undefined ? (
        <span />
      ) : (
        <Link href={previous.href} rel="prev" className={card}>
          <span className="flex items-center gap-1 text-ui-caption text-muted">
            <Icon name="arrow-left" className="size-3.5" />
            {labels.previous}
          </span>
          <span className="text-ui-label font-medium">{previous.title}</span>
        </Link>
      )}
      {next === undefined ? null : (
        <Link href={next.href} rel="next" className={`${card} items-end text-right`}>
          <span className="flex items-center gap-1 text-ui-caption text-muted">
            {labels.next}
            <Icon name="arrow-right" className="size-3.5" />
          </span>
          <span className="text-ui-label font-medium">{next.title}</span>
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
    <footer data-track-placement="docs_footer" className="mt-auto border-t-ui border-line">
      <div
        className={`${FRAME} flex flex-wrap items-center justify-between gap-ui-stack py-ui-section text-ui-caption text-muted`}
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
