import type { ReactNode } from 'react';

import { MARK_PATH, MARK_VIEW_BOX } from '@/brand/upwind/mark.ts';

/** The mark, in the colour of the text beside it. Its name is always written next to it. */
export function Mark({ className }: { readonly className: string }): ReactNode {
  return (
    <svg viewBox={MARK_VIEW_BOX} fill="currentColor" aria-hidden="true" className={className}>
      <path fillRule="evenodd" d={MARK_PATH} />
    </svg>
  );
}

/** The mark and the name. The name is `Upwind` in every language. */
export function Wordmark(): ReactNode {
  return (
    <span className="flex items-center gap-[0.36em] text-[1.4375rem]/none font-medium tracking-[-0.045em]">
      <Mark className="-mt-px size-[1.2em]" />
      Upwind
    </span>
  );
}
