import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { ReactNode } from 'react';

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
