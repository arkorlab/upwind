'use client';

import { type ReactNode, useEffect, useState } from 'react';

import type { DocsTocEntry } from '@/lib/docs/types.ts';

import { cx } from './cx.ts';
import { Icon } from './icon.tsx';

/**
 * "On this page": the page's `##` and `###` headings, the one being read marked as the reader
 * scrolls. The mark is the heading nearest the top of the window that has been scrolled to, which
 * is where the reader's eye is, not merely the first heading still visible.
 */
export function Toc({
  entries,
  label,
  backToTop,
}: {
  readonly entries: readonly DocsTocEntry[];
  readonly label: string;
  readonly backToTop: string;
}): ReactNode {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const headings = entries
      .map((entry) => document.getElementById(entry.id))
      .filter((element): element is HTMLElement => element !== null);
    if (headings.length === 0) {
      return undefined;
    }
    function update(): void {
      // 96px: below the sticky header, where a heading scrolled to with `scroll-mt-24` comes to rest.
      const line = 112;
      let current: string | null = null;
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top <= line) {
          current = heading.id;
        } else {
          break;
        }
      }
      setActive(current ?? headings[0]?.id ?? null);
    }
    update();
    addEventListener('scroll', update, { passive: true });
    addEventListener('resize', update);
    return () => {
      removeEventListener('scroll', update);
      removeEventListener('resize', update);
    };
  }, [entries]);

  if (entries.length === 0) {
    return null;
  }
  return (
    <nav aria-label={label} className="text-ui-body">
      <p className="mb-ui-related text-ui-label font-semibold">{label}</p>
      <ul className="space-y-1">
        {entries.map((entry) => (
          <li key={entry.id}>
            <a
              href={`#${entry.id}`}
              aria-current={active === entry.id ? 'location' : undefined}
              className={cx(
                'block py-1 transition-colors',
                entry.depth === 3 && 'pl-ui-related',
                active === entry.id ? 'font-medium text-fg' : 'text-muted hover:text-fg',
              )}
            >
              {entry.text}
            </a>
          </li>
        ))}
      </ul>
      <a
        href="#top"
        className="mt-ui-stack inline-flex items-center gap-1 text-ui-caption text-muted hover:text-fg"
      >
        <Icon name="arrow-up" className="size-3.5" />
        {backToTop}
      </a>
    </nav>
  );
}
