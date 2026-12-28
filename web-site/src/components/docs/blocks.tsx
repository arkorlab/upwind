import Link from 'next/link';
import type { ReactNode } from 'react';

import { buttonClasses } from './button.ts';
import { cx } from './cx.ts';
import { Icon } from './icon.tsx';

/**
 * The directives with no behaviour of their own: steps, cards, a disclosure, a badge. Each is a
 * frame around what the page wrote inside it.
 */

/**
 * `:::steps` around an ordered list: each item is a numbered step, its first line the step's name,
 * joined to the next by a line — a connector, as in a diagram, not a border that
 * decorates. The numbers are the list's own, drawn by `globals.css`.
 */
export function Steps({ children }: { readonly children?: ReactNode }): ReactNode {
  return (
    <div data-docs-steps className="my-8 min-w-0">
      {children}
    </div>
  );
}

export function Cards({ children }: { readonly children?: ReactNode }): ReactNode {
  return <div className="my-6 grid min-w-0 gap-ui-stack sm:grid-cols-2">{children}</div>;
}

/** A link to a page, in a card: the title, what the reader finds there, and an arrow. */
export function Card({
  title,
  href,
  badge,
  children,
}: {
  readonly title: string;
  readonly href: string;
  readonly badge?: string;
  readonly children?: ReactNode;
}): ReactNode {
  const external = /^https?:/u.test(href);
  const inner = (
    <>
      <span className="flex items-start justify-between gap-ui-inline">
        <span className="text-ui-title font-semibold">{title}</span>
        <Icon
          name={external ? 'arrow-up-right' : 'arrow-right'}
          className="mt-1 size-4 text-muted transition-transform group-hover/card:translate-x-0.5 group-hover/card:text-fg"
        />
      </span>
      {badge === undefined || badge === '' ? null : (
        <span className="mt-2 inline-flex w-fit rounded-ui border-ui border-line px-2 py-0.5 text-ui-caption text-muted">
          {badge}
        </span>
      )}
      <span className="mt-2 block text-ui-body text-muted [&_p]:my-0">{children}</span>
    </>
  );
  const classes =
    'group/card flex min-w-0 flex-col rounded-ui border-ui border-frame bg-bg p-ui-card no-underline transition-colors hover:bg-surface';
  return external ? (
    <a href={href} className={classes}>
      {inner}
    </a>
  ) : (
    <Link href={href} className={classes}>
      {inner}
    </Link>
  );
}

/** `:::details` — what most readers can skip, folded, with its summary as the way in. */
export function Details({
  summary,
  children,
}: {
  readonly summary: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <details className="group/details my-6 min-w-0 border-y-ui border-frame">
      <summary className="flex cursor-pointer list-none items-center gap-ui-inline py-4 text-ui-title font-semibold [&::-webkit-details-marker]:hidden">
        <Icon
          name="chevron-right"
          className="size-4 text-muted transition-transform group-open/details:rotate-90"
        />
        {summary}
      </summary>
      <div className="pb-ui-stack pl-6 [&>:first-child]:mt-0 [&>:last-child]:mb-0">{children}</div>
    </details>
  );
}

const BADGE_TONES: Record<string, string> = {
  neutral: 'text-muted',
  next: 'text-fg',
  success: 'text-success',
  caution: 'text-warning',
  danger: 'text-danger',
};

/** `:badge[Next release]{tone="next"}` — a small outlined label in running text; never a control. */
export function Badge({
  tone = 'neutral',
  children,
}: {
  readonly tone?: string;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <span
      className={cx(
        'mx-0.5 inline-flex w-fit items-center rounded-ui border-ui border-line bg-bg px-1.5 align-[0.1em] text-ui-caption font-medium tracking-normal whitespace-nowrap',
        BADGE_TONES[tone] ?? BADGE_TONES['neutral'],
      )}
    >
      {children}
    </span>
  );
}

/** `:::actions` — a row of `::button` links: what to do next, where the reader is ready to do it. */
export function Actions({ children }: { readonly children?: ReactNode }): ReactNode {
  // A long label may wrap on the narrowest phones, where one line of it is wider than the page.
  return (
    <div className="my-6 flex flex-wrap items-center gap-ui-related max-[22.5rem]:[&_a]:h-auto max-[22.5rem]:[&_a]:min-h-9 max-[22.5rem]:[&_a]:py-1.5 max-[22.5rem]:[&_a]:whitespace-normal">
      {children}
    </div>
  );
}

/** `::button[Create your first app]{href="…" variant="primary"}` — a link drawn as a button. */
export function ButtonLink({
  href,
  variant,
  children,
}: {
  readonly href: string;
  readonly variant?: string;
  readonly children?: ReactNode;
}): ReactNode {
  const classes = buttonClasses({ variant: variant === 'primary' ? 'primary' : 'secondary' });
  const inner = (
    <>
      {children}
      <Icon name="arrow-right" className="size-4" />
    </>
  );
  return /^https?:/u.test(href) ? (
    <a href={href} className={classes}>
      {inner}
    </a>
  ) : (
    <Link href={href} className={classes}>
      {inner}
    </Link>
  );
}
