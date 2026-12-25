'use client';

import type { ReactNode } from 'react';

import { useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import { CREATE_COMMAND } from '@/lib/site.ts';

/**
 * The command the page asks a reader to run, as a button that copies it.
 *
 * `data-track-copy` counts the same thing for a reader who selects the text and copies it by hand:
 * they have done what the page asks of them either way (`landing:create_command_copy`).
 */
export function CreateCommand({
  labels,
}: {
  readonly labels: { readonly copy: string; readonly copied: string; readonly failed: string };
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  return (
    <button
      type="button"
      onClick={() => {
        const page = currentPage();
        copy(CREATE_COMMAND, (copied) => {
          if (copied) {
            track('landing:create_command_copy', { command: CREATE_COMMAND }, undefined, page);
          }
        });
      }}
      className="inline-flex h-13 cursor-pointer items-center gap-5 border border-on-field px-5 font-mono text-[1.0625rem] font-medium tracking-normal whitespace-nowrap transition-colors hover:bg-on-field hover:text-field"
    >
      <span>
        <span aria-hidden="true" className="opacity-50 select-none">
          ${' '}
        </span>
        <span data-track-copy="create_command">{CREATE_COMMAND}</span>
      </span>
      <span aria-live="polite" className="font-sans text-ui-caption opacity-70">
        {{ idle: labels.copy, copied: labels.copied, failed: labels.failed }[status]}
      </span>
    </button>
  );
}
