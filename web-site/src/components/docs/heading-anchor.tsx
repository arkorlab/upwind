'use client';

import type { ReactNode } from 'react';

import { currentPage, track } from '@/lib/analytics/client.ts';

import { Icon } from './icon.tsx';
import { useCopyFeedback } from './use-copy-feedback.ts';

/**
 * The link beside a heading: following it puts the section in the address bar, and the address is
 * copied on the way, which is what a reader who reaches for it almost always wants it for.
 */
export function HeadingAnchor({
  id,
  label,
  copiedLabel,
}: {
  readonly id: string;
  readonly label: string;
  readonly copiedLabel: string;
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  return (
    <a
      href={`#${id}`}
      onClick={() => {
        const page = currentPage();
        copy(`${location.origin}${location.pathname}#${id}`, (copied) => {
          track('docs:heading_link_copy', { heading_id: id, is_success: copied }, undefined, page);
        });
      }}
      aria-label={label}
      className="ml-2 inline-flex translate-y-[0.1em] text-muted no-underline opacity-0 group-hover/heading:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
    >
      <Icon name={status === 'copied' ? 'check' : 'link'} className="size-[0.75em]" />
      <span aria-live="polite" className="sr-only">
        {status === 'copied' ? copiedLabel : ''}
      </span>
    </a>
  );
}
