import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { ReactNode } from 'react';

/**
 * The documentation's frame: Geist and Geist Mono, Arkor's faces, set here and nowhere else on the
 * site (`[data-docs]` in `globals.css` puts them first in the stacks). The landing page keeps the
 * platform's own faces; a reader who never opens the documentation never downloads a font.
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
