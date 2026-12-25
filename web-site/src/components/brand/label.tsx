import type { ReactNode } from 'react';

import { cx } from '@/components/docs/cx.ts';

/**
 * The vertical label: the title slip of a woodblock print. It names something real — a step, a part
 * of the documentation, a version — in Japanese with the English after it, on both languages' pages.
 *
 * Hidden from assistive technology, because the heading beside it already says the same thing.
 */
export function Label({
  ja,
  en,
  className,
}: {
  readonly ja: string;
  readonly en: string;
  readonly className?: string;
}): ReactNode {
  return (
    <span aria-hidden="true" className={cx('brand-label', className)}>
      <span lang="ja" className="tracking-[inherit]!">
        {ja}
      </span>
      <span className="font-mono text-[0.56em] tracking-normal">{en}</span>
    </span>
  );
}
