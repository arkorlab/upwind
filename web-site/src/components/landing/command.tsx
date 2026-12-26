'use client';

import { type ReactNode, useEffect, useId, useRef } from 'react';

import { CommandWords } from '@/components/command-words.tsx';
import { cx } from '@/components/docs/cx.ts';
import { selectText, useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import type { AgentGoal } from '@/lib/analytics/events.ts';

/**
 * A command, as a button that copies it. `goal` says which: the one that starts a new application
 * (`landing:create_command_copy`, counted for a reader who selects it by hand too, by
 * `data-track-copy`), or the one that does a goal's work without an agent.
 *
 * A copy the clipboard refuses is said under the button, on a line of its own that can wrap, and
 * the command alone (without the `$`) is selected for the reader's own copy. Inside the button the
 * sentence took the width on a phone and left the command none: one letter to a line.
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
  const textId = `${useId()}command`;
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return (
    <div className="max-w-full">
      <button
        type="button"
        onClick={() => {
          const page = currentPage();
          copy(command, (copied) => {
            if (!copied && here.current) {
              selectText(textId);
            }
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
          'inline-flex min-h-14 max-w-full cursor-pointer items-center gap-5 border px-5 py-2 text-left font-mono text-ui-body font-medium tracking-normal transition-colors',
          onField
            ? 'border-on-field hover:bg-on-field hover:text-field'
            : 'border-frame hover:bg-inverse-bg hover:text-inverse-fg',
        )}
      >
        <span className="min-w-0 wrap-anywhere">
          <span aria-hidden="true" className="opacity-50 select-none">
            ${' '}
          </span>
          {/* Focusable only by script: it is what a refused copy selects. */}
          <span
            id={textId}
            tabIndex={-1}
            data-track-copy={goal === 'new_app' ? 'create_command' : undefined}
            className="outline-none"
          >
            <CommandWords command={command} />
          </span>
        </span>
        <span aria-live="polite" className="shrink-0 font-sans text-ui-caption opacity-70">
          {status === 'copied' ? labels.copied : labels.copy}
        </span>
      </button>
      <p
        role="status"
        className={cx(
          'mt-3 max-w-[34em] text-ui-body font-medium',
          status !== 'failed' && 'hidden',
        )}
      >
        {status === 'failed' ? labels.failed : ''}
      </p>
    </div>
  );
}
