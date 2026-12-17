'use client';

import type { ReactNode } from 'react';

import { buttonClasses, type ButtonSize, type ButtonVariant } from './button.ts';
import { cx } from './cx.ts';
import { Icon } from './icon.tsx';
import { useCopyFeedback } from './use-copy-feedback.ts';

export interface CopyLabels {
  readonly copy: string;
  readonly copied: string;
  readonly failed: string;
}

/**
 * Copies a value. It says "Copied" only once the clipboard took it, and says so politely to
 * assistive technology; a refusal is said too, rather than looking like success.
 *
 * `iconOnly` is the code block's corner button: the word is its accessible name and its tooltip,
 * and the icon changes to a check while the copy is fresh.
 */
export function CopyButton({
  value,
  labels,
  iconOnly = false,
  variant = 'secondary',
  size = 'sm',
  className,
}: {
  readonly value: string;
  readonly labels: CopyLabels;
  readonly iconOnly?: boolean;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  const word = { idle: labels.copy, copied: labels.copied, failed: labels.failed }[status];
  const icon = status === 'copied' ? 'check' : 'copy';
  return (
    <button
      type="button"
      onClick={() => {
        copy(value);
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
      <Icon name={icon} />
      {iconOnly ? (
        <span aria-live="polite" className="sr-only">
          {status === 'idle' ? '' : word}
        </span>
      ) : (
        <span aria-live="polite">{word}</span>
      )}
    </button>
  );
}
