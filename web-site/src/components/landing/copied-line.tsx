import type { ReactNode } from 'react';

/**
 * What to do after a copy, on the one line that stood there before it. On a phone the button above
 * has said "Copied" already, so its first sentence is left to a screen reader: with it, the Japanese
 * line broke in two and moved the page.
 */
export function CopiedLine({ children }: { readonly children: string }): ReactNode {
  const [said = '', ...next] = children.split(/(?<=\. |。)/u);
  return (
    <>
      <span className="max-sm:sr-only">{said}</span>
      {next.join('')}
    </>
  );
}
