'use client';

import { type ReactNode, useRef } from 'react';

import { currentPage, type PageProperties, track } from '@/lib/analytics/client.ts';
import type { AnalyticsEvents } from '@/lib/analytics/events.ts';

import { buttonClasses, type ButtonSize, type ButtonVariant } from './button.ts';
import { cx } from './cx.ts';
import { Icon } from './icon.tsx';
import { selectText, useCopyFeedback } from './use-copy-feedback.ts';

export interface CopyLabels {
  readonly copy: string;
  readonly copied: string;
  readonly failed: string;
}

/**
 * What a copy is captured as, said as data: the button is rendered by server components (a code
 * block, a prompt card), which can hand a client component values but not a function to call.
 * `is_success` is the button's to add.
 */
export type CopyTracking =
  | {
      readonly event: 'docs:code_block_copy';
      readonly properties: Omit<AnalyticsEvents['docs:code_block_copy'], 'is_success'>;
    }
  | {
      readonly event: 'docs:prompt_copy';
      readonly properties: Omit<AnalyticsEvents['docs:prompt_copy'], 'is_success'>;
    }
  | {
      readonly event: 'landing:agent_prompt_copy' | 'landing:agent_command_copy';
      readonly properties: Omit<AnalyticsEvents['landing:agent_prompt_copy'], 'is_success'>;
    };

function trackCopy(tracking: CopyTracking, copied: boolean, page: PageProperties): void {
  // One branch per event, so that each pairs a name with its own properties for the type checker.
  if (tracking.event === 'docs:code_block_copy') {
    track(tracking.event, { ...tracking.properties, is_success: copied }, undefined, page);
  } else if (tracking.event === 'docs:prompt_copy') {
    track(tracking.event, { ...tracking.properties, is_success: copied }, undefined, page);
  } else {
    track(tracking.event, { ...tracking.properties, is_success: copied }, undefined, page);
  }
}

/**
 * Copies a value. It says "Copied" only once the clipboard took it, and says so politely to
 * assistive technology; a refusal is said too, rather than looking like success.
 *
 * `iconOnly` is the code block's corner button: the word is its accessible name and its tooltip,
 * and the icon changes to a check while the copy is fresh.
 *
 * `textId` names the element that shows the same text: when the clipboard refuses, it is brought
 * into view and selected, for the reader to copy by hand.
 *
 * `failedBelow` says the refusal on a line of its own under the button, which keeps its word: a
 * sentence that tells the reader what to do next does not fit a button on a phone, and one that
 * could not wrap widened the whole page.
 */
export function CopyButton({
  value,
  labels,
  iconOnly = false,
  variant = 'secondary',
  size = 'sm',
  className,
  tracking,
  textId,
  leading,
  failedBelow = false,
}: {
  readonly value: string;
  readonly labels: CopyLabels;
  readonly tracking?: CopyTracking;
  readonly textId?: string;
  readonly iconOnly?: boolean;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** What stands before the word in place of the copy icon: who the text is for, say. */
  readonly leading?: ReactNode;
  readonly failedBelow?: boolean;
  readonly className?: string;
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  const button = useRef<HTMLButtonElement>(null);
  const word = {
    idle: labels.copy,
    copied: labels.copied,
    failed: failedBelow ? labels.copy : labels.failed,
  }[status];
  const icon = status === 'copied' ? 'check' : 'copy';
  const control = (
    <button
      ref={button}
      type="button"
      onClick={() => {
        // The page the copy was made on, whichever page the clipboard answers on.
        const page = currentPage();
        copy(value, (copied) => {
          // Not once the button is gone: the text there is another by then, and so is the reader's focus.
          if (!copied && textId !== undefined && button.current !== null) {
            selectText(textId);
          }
          if (tracking !== undefined) {
            trackCopy(tracking, copied, page);
          }
        });
      }}
      title={iconOnly ? labels.copy : undefined}
      aria-label={iconOnly ? labels.copy : undefined}
      className={cx(
        iconOnly
          ? 'inline-flex size-8 items-center justify-center rounded-ui border-ui border-line bg-bg text-muted transition-colors hover:bg-subtle hover:text-fg'
          : buttonClasses({ variant, size }),
        className,
      )}
    >
      {leading === undefined || status === 'copied' ? <Icon name={icon} /> : leading}
      {iconOnly ? (
        <span aria-live="polite" className="sr-only">
          {status === 'idle' ? '' : word}
        </span>
      ) : (
        <span aria-live="polite">{word}</span>
      )}
    </button>
  );
  if (!failedBelow) {
    return control;
  }
  return (
    <div className="flex max-w-full min-w-0 flex-col items-start gap-2 sm:items-end">
      {control}
      <p
        role="status"
        className={cx(
          'max-w-72 text-ui-caption font-medium text-pretty sm:text-right',
          status !== 'failed' && 'hidden',
        )}
      >
        {status === 'failed' ? labels.failed : ''}
      </p>
    </div>
  );
}
