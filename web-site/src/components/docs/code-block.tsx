import type { ReactNode } from 'react';

import { CopyButton, type CopyLabels } from './copy-button.tsx';
import { Icon } from './icon.tsx';

export interface CodeBlockProps {
  /** The highlighted lines, from the build: `<span class="line">…</span>` each. */
  readonly html: string;
  /** What the copy button takes: for a terminal session, the commands without their `$ `. */
  readonly code: string;
  readonly lang: string;
  readonly title: string;
  readonly terminal: boolean;
  readonly nocopy: boolean;
  readonly labels: CopyLabels;
}

/**
 * A fenced code block: a frame, the file's name or "Terminal" above it when there is one, and the
 * copy button in the corner, where the eye goes once the code has been read.
 *
 * The tokens are coloured by the build with `light-dark()`, so the block follows the page's scheme
 * without a second stylesheet; the frame is the page's own surface, not the theme's background.
 */
export function CodeBlock({
  html,
  code,
  lang,
  title,
  terminal,
  nocopy,
  labels,
}: Readonly<CodeBlockProps>): ReactNode {
  return (
    <figure
      data-code-block
      data-lang={lang}
      className="my-6 min-w-0 overflow-hidden rounded-ui border-ui border-frame bg-bg"
    >
      {title === '' ? null : (
        <figcaption
          data-code-bar
          className="flex items-center gap-ui-inline border-b-ui border-frame bg-surface px-ui-stack py-2 font-mono text-ui-caption text-muted"
        >
          <Icon name={terminal ? 'terminal' : 'file-text'} className="size-3.5" />
          <span className="truncate">{title}</span>
        </figcaption>
      )}
      <div className="relative">
        <pre
          tabIndex={0}
          className="overflow-x-auto py-ui-stack font-mono text-[0.875rem]/[1.7] tracking-normal [&:has(+button)]:pr-12"
        >
          {/* eslint-disable-next-line react/no-danger -- highlighted by the build from the page's own source */}
          <code className="docs-code" dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
        {nocopy ? null : (
          <CopyButton
            value={code}
            labels={labels}
            iconOnly
            className="absolute top-2 right-2"
            tracking={{
              event: 'docs:code_block_copy',
              properties: {
                code_language: lang,
                ...(title === '' ? {} : { code_title: title }),
                is_terminal: terminal,
              },
            }}
          />
        )}
      </div>
    </figure>
  );
}
