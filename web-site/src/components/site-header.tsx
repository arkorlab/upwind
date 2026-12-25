import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Copy } from '@/content/copy.ts';
import type { Locale } from '@/i18n/locales.ts';
import { docsChrome } from '@/lib/docs/chrome.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { localePath } from '@/lib/routes.ts';
import { NPM_URL, REPOSITORY_URL } from '@/lib/site.ts';

import { Wordmark } from './brand/mark.tsx';
import { ThemeSwitcher } from './docs/theme-switcher.tsx';
import { LanguageSwitcher } from './language-switcher.tsx';

const NAV_LINK =
  'flex min-h-11 items-center px-3 underline-offset-4 hover:underline max-[24rem]:px-1';

/**
 * The bar above the landing page: the name on the black field; the documentation, the two places the
 * project lives, the colour scheme and the language on a flat plate, because the picture is behind.
 *
 * The wordmark is a link rather than a heading — the page's heading is its own first line — and the
 * skip link comes before everything, so a keyboard reader need not pass the bar to reach the text.
 */
export function SiteHeader({
  locale,
  copy,
}: {
  readonly locale: Locale;
  readonly copy: Copy;
}): ReactNode {
  return (
    <header
      data-track-placement="header"
      className="on-field relative z-10 flex min-h-17 flex-wrap items-center justify-between px-(--gutter) py-3 text-on-field wide:min-h-20"
    >
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-bg focus:px-3 focus:py-2 focus:text-ui-label focus:text-fg"
      >
        {copy.nav.skipToContent}
      </a>
      <Link href={localePath(locale)}>
        <Wordmark />
      </Link>
      <nav className="-mr-3 ml-auto flex items-center text-ui-label font-medium wide:mr-0 wide:bg-bg wide:px-1 wide:text-fg wide:[&_:focus-visible]:outline-fg">
        <Link href={docsHref(locale, '')} className={NAV_LINK}>
          {copy.nav.docs}
        </Link>
        <a href={REPOSITORY_URL} className={`${NAV_LINK} max-wide:hidden`}>
          {copy.nav.repository}
        </a>
        <a href={NPM_URL} className={`${NAV_LINK} max-wide:hidden`}>
          {copy.nav.npm}
        </a>
        <LanguageSwitcher locale={locale} className={`${NAV_LINK} cursor-pointer`} />
        <ThemeSwitcher
          label={docsChrome(locale).theme}
          className="grid size-11 shrink-0 cursor-pointer place-items-center"
        />
      </nav>
    </header>
  );
}
