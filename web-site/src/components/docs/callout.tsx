import type { ReactNode } from 'react';

import { cx } from './cx.ts';
import { Icon, type IconName } from './icon.tsx';

export type CalloutTone = 'note' | 'tip' | 'caution' | 'danger';

const TONES: Record<CalloutTone, { icon: IconName; title: string; word: string }> = {
  note: { icon: 'info', title: 'text-fg', word: 'Note' },
  tip: { icon: 'lightbulb', title: 'text-fg', word: 'Tip' },
  caution: { icon: 'triangle-alert', title: 'text-warning', word: 'Caution' },
  danger: { icon: 'circle-alert', title: 'text-danger', word: 'Danger' },
};

function isTone(value: string): value is CalloutTone {
  return Object.hasOwn(TONES, value);
}

/**
 * `:::note`, `:::tip`, `:::caution` and `:::danger`, drawn as Arkor's Alert
 * (`apps/web/src/components/ui/alert.tsx`): a neutral surface with a 1px border all round, the tone
 * said by the icon's shape and the title's word, and colour only where it means a state — amber for
 * something to be careful of, red for something that breaks. No stripe down the left edge.
 *
 * The default title is English, like the text it heads.
 */
export function Callout({
  tone: given,
  title,
  children,
}: {
  readonly tone: string;
  /** Set as given; `markdown-body.tsx` hands over the label with its `code` already set. */
  readonly title?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const tone = isTone(given) ? given : 'note';
  const { icon, title: titleClass, word } = TONES[tone];
  return (
    <aside
      data-callout={tone}
      className="my-6 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-ui-related rounded-ui border-ui border-line bg-bg p-ui-stack text-reading-small"
    >
      <Icon name={icon} className={cx('mt-1 size-4', titleClass)} />
      <div className="min-w-0 wrap-anywhere">
        <p className={cx('text-ui-label font-medium', titleClass)}>
          {title === undefined || title === null || title === '' ? word : title}
        </p>
        <div className="mt-1 text-muted [&_a]:text-fg [&_code]:text-fg [&_strong]:text-fg [&>:first-child]:mt-0 [&>:last-child]:mb-0">
          {children}
        </div>
      </div>
    </aside>
  );
}
