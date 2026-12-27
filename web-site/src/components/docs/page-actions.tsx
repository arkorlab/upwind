'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

import type { Locale } from '@/i18n/locales.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';

import { cx } from './cx.ts';
import { Icon, type IconName } from './icon.tsx';
import { useCopyStatus } from './use-copy-feedback.ts';

export interface PageActionsLabels {
  readonly copyPage: string;
  readonly copied: string;
  readonly failed: string;
  readonly moreActions: string;
  readonly copyPageDescription: string;
  readonly viewMarkdown: string;
  readonly viewMarkdownDescription: string;
  readonly openInClaude: string;
  readonly openInChatGpt: string;
  readonly openInDescription: string;
  readonly llmsTxt: string;
  readonly llmsTxtDescription: string;
}

/**
 * "Copy page", and the other ways to hand a page to a model: the Markdown itself, a chat that
 * starts by reading it, and the index of every page. A split button, in the site's
 * secondary style.
 *
 * The Markdown is fetched when it is asked for rather than carried in the page: most readers never
 * copy, and the page would otherwise carry its own text twice. The fetch is handed to the clipboard
 * as a promise, which is what keeps Safari's user-activation window open across it.
 */
export function PageActions({
  locale,
  markdownPath,
  pageUrl,
  llmsPath,
  labels,
}: {
  readonly locale: Locale;
  readonly markdownPath: string;
  readonly pageUrl: string;
  readonly llmsPath: string;
  readonly labels: PageActionsLabels;
}): ReactNode {
  const [current, setCurrent] = useCopyStatus();
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    function onPointer(event: PointerEvent): void {
      if (!(event.target instanceof Node) || root.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    addEventListener('pointerdown', onPointer);
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('pointerdown', onPointer);
      removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      request.current?.abort();
    };
  }, [markdownPath]);

  async function copyPage(method: 'button' | 'menu'): Promise<void> {
    setOpen(false);
    // A retry supersedes the whole operation, including a slow Markdown fetch. A clipboard
    // write already in progress cannot be cancelled, but its result belongs to the old attempt.
    request.current?.abort();
    request.current = new AbortController();
    const { signal } = request.current;
    setCurrent('idle');
    // The page that was copied, whichever page the Markdown and the clipboard answer on.
    const page = currentPage();
    let copied = false;
    try {
      const text = fetch(markdownPath, { signal }).then(async (response) => {
        if (!response.ok) {
          throw new Error(`${response.status}`);
        }
        return response.text();
      });
      if (typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function') {
        const data = text.then((value) => new Blob([value], { type: 'text/plain' }));
        const item = new ClipboardItem({ 'text/plain': data });
        // Start the write within the click, and observe the fetch even if the clipboard refuses early.
        await Promise.all([data, navigator.clipboard.write([item])]);
      } else {
        const value = await text;
        signal.throwIfAborted();
        await navigator.clipboard.writeText(value);
      }
      copied = true;
    } catch {
      // A failed fetch, a missing clipboard and a refused write all leave the reader without a copy.
    }
    if (!signal.aborted) {
      setCurrent(copied ? 'copied' : 'failed');
    }
    track('docs:page_copy', { copy_method: method, is_success: copied }, undefined, page);
  }

  const word = { idle: labels.copyPage, copied: labels.copied, failed: labels.failed }[current];
  const ask =
    locale === 'ja'
      ? `このページの内容について質問したいので、先に ${pageUrl} を読んでください。`
      : `Read ${pageUrl} so I can ask questions about it.`;
  const items: { icon: IconName; title: string; description: string; href: string }[] = [
    {
      icon: 'file-text',
      title: labels.viewMarkdown,
      description: labels.viewMarkdownDescription,
      href: markdownPath,
    },
    {
      icon: 'message-circle',
      title: labels.openInClaude,
      description: labels.openInDescription,
      href: `https://claude.ai/new?q=${encodeURIComponent(ask)}`,
    },
    {
      icon: 'message-circle',
      title: labels.openInChatGpt,
      description: labels.openInDescription,
      href: `https://chatgpt.com/?hints=search&q=${encodeURIComponent(ask)}`,
    },
    {
      icon: 'sparkles',
      title: labels.llmsTxt,
      description: labels.llmsTxtDescription,
      href: llmsPath,
    },
  ];

  const control =
    'inline-flex h-8 items-center gap-ui-inline border-ui border-border bg-bg text-ui-label font-medium transition-colors hover:bg-subtle';
  return (
    // `ml-auto`: where the breadcrumbs take the whole line and this wraps under them, it stays at the
    // right, so the menu that opens leftwards from it stays on the screen.
    <div ref={root} data-track-placement="page_actions" className="relative ml-auto inline-flex">
      {/*
        Below `sm` the copy button is not shown and the copy is made from the menu, which closes: this
        is where its outcome is said there, in sight and to assistive technology. The button says its
        own from `sm` up.
      */}
      <span
        role="status"
        className={cx(
          'mr-ui-related self-center text-ui-caption font-medium sm:hidden',
          current === 'idle' && 'hidden',
        )}
      >
        {current === 'idle' ? '' : word}
      </span>
      <button
        type="button"
        onClick={() => {
          void copyPage('button');
        }}
        className={cx(control, 'rounded-l-ui px-3 max-sm:hidden')}
      >
        <Icon name={current === 'copied' ? 'check' : 'copy'} className="size-3.5" />
        <span aria-live="polite">{word}</span>
      </button>
      <button
        type="button"
        aria-label={labels.moreActions}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => {
          if (!open) {
            track('docs:page_actions_view', {});
          }
          setOpen((value) => !value);
        }}
        className={cx(control, 'rounded-r-ui px-2 max-sm:rounded-l-ui sm:-ml-px')}
      >
        <Icon name="chevron-down" className="size-3.5" />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={labels.moreActions}
          className="absolute top-full right-0 z-30 mt-1 w-72 max-w-[calc(100vw-2*var(--spacing-ui-gutter))] rounded-ui border-ui border-frame bg-bg p-1"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              void copyPage('menu');
            }}
            className="flex w-full items-start gap-ui-related rounded-inset px-2 py-2 text-left hover:bg-subtle"
          >
            <Icon name="copy" className="mt-0.5 size-4 text-muted" />
            <span>
              <span className="block text-ui-label font-medium">{labels.copyPage}</span>
              <span className="block text-ui-caption text-muted">{labels.copyPageDescription}</span>
            </span>
          </button>
          {items.map((item) => (
            <a
              key={item.title}
              role="menuitem"
              href={item.href}
              {...(item.href.startsWith('http')
                ? { target: '_blank', rel: 'noopener noreferrer' }
                : {})}
              onClick={() => {
                setOpen(false);
              }}
              className="flex items-start gap-ui-related rounded-inset px-2 py-2 hover:bg-subtle"
            >
              <Icon name={item.icon} className="mt-0.5 size-4 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-ui-label font-medium">
                  {item.title}
                  {item.href.startsWith('http') ? (
                    <Icon name="arrow-up-right" className="size-3 text-muted" />
                  ) : null}
                </span>
                <span className="block text-ui-caption text-muted">{item.description}</span>
              </span>
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}
