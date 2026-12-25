import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Locale } from '@/i18n/locales.ts';
import { docsHref } from '@/lib/docs/paths.ts';

import { cx } from './cx.ts';
import { Icon } from './icon.tsx';

export interface SidebarItem {
  readonly slug: string;
  readonly label: string;
  /** A short marker beside the label: "Next" for a feature not in the npm release yet. */
  readonly marker?: string | undefined;
}

export interface SidebarGroup {
  readonly id: string;
  readonly title: string;
  readonly items: readonly SidebarItem[];
}

/**
 * The documentation's sidebar: every page, grouped, the current one marked.
 *
 * The current page is marked from the slug the page already knows rather than from
 * `usePathname()`, which would make the sidebar a client island for something the server has
 * anyway. It stands on the black field. A group folds (`<details>`), and the one the reader is in is open.
 */
export function Sidebar({
  groups,
  activeSlug,
  locale,
  label,
}: {
  readonly groups: readonly SidebarGroup[];
  readonly activeSlug: string;
  readonly locale: Locale;
  readonly label: string;
}): ReactNode {
  return (
    <nav aria-label={label} className="text-ui-body">
      <ul className="space-y-ui-related">
        {groups.map((group) => {
          const containsActive = group.items.some((item) => item.slug === activeSlug);
          return (
            <li key={group.id}>
              <details open={containsActive || group.id === 'get-started'} className="group/nav">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-ui-inline rounded-ui px-2 py-1.5 text-ui-label font-semibold [&::-webkit-details-marker]:hidden">
                  {group.title}
                  <Icon
                    name="chevron-right"
                    className="size-3.5 opacity-60 transition-transform group-open/nav:rotate-90"
                  />
                </summary>
                <ul className="mt-1 space-y-px">
                  {group.items.map((item) => {
                    const active = item.slug === activeSlug;
                    return (
                      <li key={item.slug}>
                        <Link
                          href={docsHref(locale, item.slug)}
                          aria-current={active ? 'page' : undefined}
                          className={cx(
                            'flex items-center justify-between gap-ui-inline rounded-ui px-2 py-1.5 transition-colors',
                            active ? 'font-semibold' : 'text-on-field-muted hover:text-on-field',
                          )}
                        >
                          <span className="min-w-0">{item.label}</span>
                          {item.marker === undefined ? null : (
                            <span className="shrink-0 rounded-inset border-ui border-current px-1 text-[0.6875rem]/4 font-medium">
                              {item.marker}
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
