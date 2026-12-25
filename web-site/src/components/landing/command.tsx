'use client';

import type { ReactNode } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import type { AgentGoal } from '@/lib/analytics/events.ts';

/**
 * A command, as a button that copies it. `goal` says which: the one that starts a new application
 * (`landing:create_command_copy`, counted for a reader who selects it by hand too, by
 * `data-track-copy`), or the one that does a goal's work without an agent.
 */
export function Command({
  command,
  goal,
  onField = false,
  labels,
}: {
  readonly command: string;
  readonly goal: AgentGoal;
  readonly onField?: boolean;
  readonly labels: { readonly copy: string; readonly copied: string; readonly failed: string };
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  return (
    <button
      type="button"
      onClick={() => {
        const page = currentPage();
        copy(command, (copied) => {
          if (goal !== 'new_app') {
            track(
              'landing:agent_command_copy',
              { goal_name: goal, is_success: copied },
              undefined,
              page,
            );
          } else if (copied) {
            track('landing:create_command_copy', {}, undefined, page);
          }
        });
      }}
      className={cx(
        'inline-flex min-h-13 max-w-full cursor-pointer items-center gap-5 border px-5 py-2 text-left font-mono text-ui-body font-medium tracking-normal transition-colors',
        onField
          ? 'border-on-field hover:bg-on-field hover:text-field'
          : 'border-frame hover:bg-inverse-bg hover:text-inverse-fg',
      )}
    >
      <span className="min-w-0 wrap-anywhere">
        <span aria-hidden="true" className="opacity-50 select-none">
          ${' '}
        </span>
        <span data-track-copy={goal === 'new_app' ? 'create_command' : undefined}>{command}</span>
      </span>
      <span aria-live="polite" className="shrink-0 font-sans text-ui-caption opacity-70">
        {{ idle: labels.copy, copied: labels.copied, failed: labels.failed }[status]}
      </span>
    </button>
  );
}
