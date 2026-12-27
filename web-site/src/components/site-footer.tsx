import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Copy } from '@/content/copy.ts';
import type { Locale } from '@/i18n/locales.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { loadDocsPage } from '@/lib/docs/registry.ts';
import { FOOTER_GROUPS } from '@/lib/landing.ts';
import { localePath } from '@/lib/routes.ts';
import { COMMUNITY_PATH, LICENSE_MIT_URL, NPM_URL, REPOSITORY_URL } from '@/lib/site.ts';

import { Prose } from './prose.tsx';

const FOOTER_LINK = 'underline-offset-4 hover:underline';

/**
 * The foot of the landing page: the pages of the documentation that are asked for most, by the names
 * the pages give themselves, and the places the project lives.
 *
 * The line at the bottom says what this site is, because it is the same thing it describes: a Next.js
 * application whose deployment bundle came out of `upwind build`.
 */
export async function SiteFooter({
  locale,
  copy,
  credit,
}: {
  readonly locale: Locale;
  readonly copy: Copy;
  /** Whose print stands above the footer: the last and quietest line of the page. */
  readonly credit?: string;
}): Promise<ReactNode> {
  const groups = await Promise.all(
    FOOTER_GROUPS.map(async ({ id, pages }) => ({
      id,
      pages: await Promise.all(
        pages.map(async (slug) => {
          const page = await loadDocsPage(slug, locale);
          return { slug, name: page?.frontmatter.sidebar ?? page?.frontmatter.title ?? slug };
        }),
      ),
    })),
  );
  return (
    <footer
      data-track-placement="footer"
      className="on-field bg-field px-(--gutter) pt-10 pb-12 text-ui-body text-on-field"
    >
      <nav
        aria-label={copy.footer.docs}
        // A phone's column was a letter too narrow for the longest Japanese names, which left that letter
        // on a line of its own: each is set to its own width, and what still does not fit is halved.
        className="grid grid-cols-2 gap-x-4 gap-y-10 text-balance [word-break:normal] sm:gap-x-8 wide:grid-cols-4 [&:lang(ja)]:[font-feature-settings:'palt']"
      >
        {groups.map(({ id, pages }) => (
          <div key={id}>
            <h2 className="font-semibold">{copy.footer.groups[id]}</h2>
            <ul className="mt-3 space-y-2 text-on-field-muted">
              {pages.map(({ slug, name }) => (
                <li key={slug}>
                  <Link
                    href={docsHref(locale, slug)}
                    className={`${FOOTER_LINK} hover:text-on-field`}
                  >
                    <Prose>{name}</Prose>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="mt-12 flex flex-wrap justify-between gap-x-10 gap-y-4">
        <p className="text-on-field-muted">
          <Prose>{copy.footer.builtWith}</Prose>
        </p>
        <p className="flex flex-wrap gap-x-6 gap-y-2 font-medium">
          <Link href={docsHref(locale, '')} className={FOOTER_LINK}>
            {copy.footer.docs}
          </Link>
          <Link href={localePath(locale, COMMUNITY_PATH)} className={FOOTER_LINK}>
            {copy.nav.community}
          </Link>
          <a href={REPOSITORY_URL} className={FOOTER_LINK}>
            {copy.footer.repository}
          </a>
          <a href={NPM_URL} className={FOOTER_LINK}>
            {copy.footer.npm}
          </a>
          <a href={LICENSE_MIT_URL} className={FOOTER_LINK}>
            {copy.footer.licence}
          </a>
        </p>
      </div>
      {credit === undefined ? null : (
        <p className="mt-8 text-ui-caption text-on-field-muted opacity-70">{credit}</p>
      )}
    </footer>
  );
}
