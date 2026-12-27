import type { ReactNode } from 'react';

import { cx } from '@/components/docs/cx.ts';

/**
 * The vertical label: the title slip of a woodblock print. It names something real, a part of the
 * documentation or a version, in the language of the page it is on, and in that language only.
 *
 * Hidden from assistive technology, because the heading beside it already says the same thing.
 */
export function Label({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string;
}): ReactNode {
  return (
    <span aria-hidden="true" className={cx('brand-label', className)}>
      {text}
    </span>
  );
}
