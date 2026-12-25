'use client';

import { type ReactNode, useState } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { selectText, useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import type { AgentGoal } from '@/lib/analytics/events.ts';

/**
 * The page's one filled button: it copies the prompt for a goal, and then says where the prompt goes.
 *
 * That sentence stays, unlike the word on a smaller copy button: it is the reader's next step, and
 * they may read it after the two seconds are over. A refusal selects the same text where the page
 * shows it (`textId`), so the reader's own copy is the one step left.
 */
export function PromptButton({
  goal,
  prompt,
  textId,
  labels,
  children,
}: {
  readonly goal: AgentGoal;
  readonly prompt: string;
  readonly textId: string;
  readonly labels: { readonly copy: string; readonly copied: string; readonly failed: string };
  /** The links beside the button. */
  readonly children?: ReactNode;
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  const [outcome, setOutcome] = useState<'copied' | 'failed'>();
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <button
          type="button"
          onClick={() => {
            const page = currentPage();
            copy(prompt, (copied) => {
              setOutcome(copied ? 'copied' : 'failed');
              if (!copied) {
                selectText(textId);
              }
              track(
                'landing:agent_prompt_copy',
                { goal_name: goal, is_success: copied },
                undefined,
                page,
              );
            });
          }}
          className="inline-flex h-13 cursor-pointer items-center gap-3 border border-on-field bg-on-field px-5 text-ui-title font-semibold whitespace-nowrap text-field transition-colors hover:bg-field hover:text-on-field"
        >
          <Icon name={status === 'copied' ? 'check' : 'copy'} />
          {labels.copy}
        </button>
        {children}
      </div>
      <p
        aria-live="polite"
        className={cx(
          'mt-3 min-h-6 text-ui-body font-medium',
          outcome === undefined && 'invisible',
        )}
      >
        {outcome === undefined ? '' : labels[outcome]}
      </p>
    </>
  );
}
