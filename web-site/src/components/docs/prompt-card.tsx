import type { ReactNode } from 'react';

import { CopyButton } from './copy-button.tsx';
import { Icon } from './icon.tsx';

export interface PromptCardLabels {
  readonly eyebrow: string;
  readonly defaultDescription: string;
  readonly copyPrompt: string;
  readonly copied: string;
  readonly failed: string;
  readonly showPrompt: string;
}

/**
 * `:::prompt` — the step a reader would otherwise do by hand, as a prompt to paste into the coding
 * agent working in their project. Cloudflare's "Build with your favorite AI agent" panel, drawn in
 * Arkor's card: one surface, the prompt's title and what it does, and one primary button.
 *
 * The prompt ends with the address of the page's Markdown, so the agent reads the whole page — the
 * caveats, the reference — and not only the instruction (`scripts/docs/compile.mjs`). The exact
 * text is one click away under the button: nothing is copied that the reader cannot read first.
 */
export function PromptCard({
  title,
  description,
  prompt,
  labels,
}: {
  readonly title: string;
  /** Set as given; `markdown-body.tsx` hands over the attribute with its `code` already set. */
  readonly description?: ReactNode;
  readonly prompt: string;
  readonly labels: PromptCardLabels;
}): ReactNode {
  return (
    <section
      data-prompt
      aria-label={title}
      className="my-8 min-w-0 rounded-ui border-ui border-line bg-surface p-ui-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-ui-group gap-y-ui-stack">
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex items-center gap-ui-inline text-ui-caption font-medium text-muted">
            <Icon name="sparkles" className="size-3.5" />
            {labels.eyebrow}
          </p>
          <p className="mt-2 text-ui-title font-semibold">{title}</p>
          <p className="mt-1 text-ui-body text-muted">
            {description === undefined || description === null || description === ''
              ? labels.defaultDescription
              : description}
          </p>
        </div>
        <CopyButton
          value={prompt}
          variant="primary"
          size="md"
          labels={{ copy: labels.copyPrompt, copied: labels.copied, failed: labels.failed }}
          tracking={{ event: 'docs:prompt_copy', properties: { prompt_title: title } }}
        />
      </div>
      <details className="group/prompt mt-ui-stack">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-ui-caption text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
          <Icon
            name="chevron-right"
            className="size-3.5 transition-transform group-open/prompt:rotate-90"
          />
          {labels.showPrompt}
        </summary>
        <pre
          tabIndex={0}
          className="mt-ui-related max-h-96 overflow-auto rounded-ui border-ui border-line bg-bg p-ui-stack font-mono text-ui-caption whitespace-pre-wrap"
        >
          {prompt}
        </pre>
      </details>
    </section>
  );
}
