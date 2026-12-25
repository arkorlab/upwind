'use client';

import { type ReactNode, useState } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { selectText, useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import type { AgentGoal } from '@/lib/analytics/events.ts';

import { AgentMarks } from './agent-mark.tsx';

export interface AgentButtonLabels {
  readonly copy: string;
  /** Said on the button while the copy is fresh. */
  readonly done: string;
  /** Said under the button once the clipboard took the prompt: where it goes next. */
  readonly copied: string;
  readonly failed: string;
}

/**
 * The way to hand a prompt to an agent, as one button: the agents' marks say who it is for, and a
 * press copies it. Nothing runs until the reader pastes it and sends it.
 *
 * `tone` is the ground it stands on. A copy that is refused selects the prompt where the page shows
 * it (`textId`), if it does, so the reader's own copy is the one step left.
 */
export function AgentButton({
  goal,
  prompt,
  textId,
  tone,
  labels,
  onRefused,
}: {
  readonly goal: AgentGoal;
  readonly prompt: string;
  readonly textId?: string;
  readonly tone: 'field' | 'paper';
  readonly labels: AgentButtonLabels;
  /** Called when the clipboard refuses, before the text is selected: a place to show it. */
  readonly onRefused?: () => void;
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  const [outcome, setOutcome] = useState<'copied' | 'failed'>();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          const page = currentPage();
          copy(prompt, (copied) => {
            setOutcome(copied ? 'copied' : 'failed');
            if (!copied) {
              onRefused?.();
              if (textId !== undefined) {
                // After the frame in which `onRefused` put the text on the page.
                requestAnimationFrame(() => {
                  selectText(textId);
                });
              }
            }
            track(
              'landing:agent_prompt_copy',
              { goal_name: goal, is_success: copied },
              undefined,
              page,
            );
          });
        }}
        className={cx(
          'inline-flex h-14 max-w-full cursor-pointer items-center justify-center gap-3 border px-4 text-[0.9375rem] font-semibold whitespace-nowrap transition-colors max-sm:w-full sm:gap-4 sm:pr-6 sm:pl-5 sm:text-ui-title',
          tone === 'field'
            ? 'border-on-field bg-on-field text-field hover:bg-transparent hover:text-on-field'
            : 'border-inverse-bg bg-inverse-bg text-inverse-fg hover:bg-transparent hover:text-fg',
        )}
      >
        <AgentMarks className="max-sm:gap-1.5" />
        <span>{status === 'copied' ? labels.done : labels.copy}</span>
      </button>
      <p aria-live="polite" className={cx('mt-3 text-ui-body font-medium', !outcome && 'hidden')}>
        {outcome === undefined ? '' : labels[outcome]}
      </p>
    </>
  );
}
