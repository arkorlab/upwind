import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Copy } from '@/content/copy.ts';
import type { Locale } from '@/i18n/locales.ts';
import { docsChrome } from '@/lib/docs/chrome.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { repositoryStars, shortCount } from '@/lib/github-stars.ts';
import { localePath } from '@/lib/routes.ts';
import { NPM_URL, REPOSITORY_URL } from '@/lib/site.ts';

import { Wordmark } from './brand/mark.tsx';
import { GitHubMark } from './docs/icon.tsx';
import { ThemeSwitcher } from './docs/theme-switcher.tsx';
import { LanguageSwitcher } from './language-switcher.tsx';

const NAV_LINK =
  'flex min-h-11 items-center px-3 underline-offset-4 hover:underline max-[24rem]:px-1';

/**
 * Below these widths the bar would break into two lines with the count in it, so the mark stands
 * alone. Japanese needs more room: its word for the documentation is twice as long.
 */
const COUNT_FITS: Readonly<Record<Locale, string>> = {
  en: 'max-[22.5rem]:hidden',
  ja: 'max-[27rem]:hidden',
};
const TIGHT: Readonly<Record<Locale, string>> = { en: '', ja: 'max-[27rem]:px-1.5' };

/**
 * The bar above the landing page: the name on the black field; the documentation, the two places the
 * project lives, the colour scheme and the language on a flat plate, because the picture is behind.
 * The repository is its mark and its stars, with no frame, on a phone too.
 *
 * The wordmark is a link rather than a heading — the page's heading is its own first line — and the
 * skip link comes before everything, so a keyboard reader need not pass the bar to reach the text.
 */
export async function SiteHeader({
  locale,
  copy,
}: {
  readonly locale: Locale;
  readonly copy: Copy;
}): Promise<ReactNode> {
  const stars = await repositoryStars();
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
        <Link href={docsHref(locale, '')} className={`${NAV_LINK} ${TIGHT[locale]}`}>
          {copy.nav.docs}
        </Link>
        {/* The repository, as its mark and how many have starred it; the mark alone when GitHub did not say. */}
        <a
          href={REPOSITORY_URL}
          aria-label={
            stars === undefined
              ? copy.nav.repository
              : `${copy.nav.repository}: ${copy.nav.stars.replace('{count}', stars.toLocaleString(locale))}`
          }
          className={`${NAV_LINK} ${TIGHT[locale]} gap-2 hover:no-underline hover:opacity-70`}
        >
          <GitHubMark className="size-5" />
          {stars === undefined ? null : (
            <span aria-hidden="true" className={COUNT_FITS[locale]}>
              {shortCount(stars)}
            </span>
          )}
        </a>
        <a href={NPM_URL} className={`${NAV_LINK} max-wide:hidden`}>
          {copy.nav.npm}
        </a>
        <LanguageSwitcher
          locale={locale}
          className={`${NAV_LINK} ${TIGHT[locale]} cursor-pointer`}
        />
        <ThemeSwitcher
          label={docsChrome(locale).theme}
          className="grid size-11 shrink-0 cursor-pointer place-items-center"
        />
      </nav>
    </header>
  );
}
