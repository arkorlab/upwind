import type { ReactNode } from 'react';

/** The documentation's frame: a page as tall as the window, its footer at the bottom. */
export default function DocsLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return <div className="flex min-h-dvh flex-col">{children}</div>;
}
