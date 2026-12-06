import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { ReactNode } from 'react';

/**
 * The documentation's frame: Geist and Geist Mono, Arkor's faces, set here and nowhere else on the
 * site (`[data-docs]` in `globals.css` puts them first in the stacks). The landing page renders in
 * the platform's own faces, but it still downloads these two: its links to `/docs` are prefetched
 * once the page is up, and the prefetched route brings the fonts' preloads with it. That is off the
 * landing page's critical path, and the first move into the documentation renders in Geist at once.
 */
export default function DocsLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div
      data-docs
      className={`${GeistSans.variable} ${GeistMono.variable} flex min-h-dvh flex-col`}
    >
      {children}
    </div>
  );
}
