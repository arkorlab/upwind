import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Copy } from '@/content/copy.ts';
import type { Locale } from '@/i18n/locales.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { LICENSE_MIT_URL, NPM_URL, REPOSITORY_URL } from '@/lib/site.ts';

import { Prose } from './prose.tsx';

const FOOTER_LINK = 'underline-offset-4 hover:underline';

/**
 * The line at the bottom says what this site is, because it is the same thing it describes: a Next.js
 * application whose deployment bundle came out of `upwind build`.
 */
export function SiteFooter({
  locale,
  copy,
}: {
  readonly locale: Locale;
  readonly copy: Copy;
}): ReactNode {
  return (
    <footer
      data-track-placement="footer"
      className="on-field flex flex-wrap justify-between gap-x-10 gap-y-4 bg-field px-(--gutter) pt-10 pb-12 text-ui-body text-on-field"
    >
      <p className="text-on-field-muted">
        <Prose>{copy.footer.builtWith}</Prose>
      </p>
      <p className="flex flex-wrap gap-x-6 gap-y-2 font-medium">
        <Link href={docsHref(locale, '')} className={FOOTER_LINK}>
          {copy.footer.docs}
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
    </footer>
  );
}
