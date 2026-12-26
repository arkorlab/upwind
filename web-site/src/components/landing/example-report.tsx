'use client';

import { type ReactNode, useId, useRef, useState } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { useCopyFeedback, selectText } from '@/components/docs/use-copy-feedback.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import type { ExampleName } from '@/lib/analytics/events.ts';

import { AgentMarks } from './agent-mark.tsx';
import { CopiedLine } from './copied-line.tsx';

import styles from './example-report.module.css';

export interface ExampleReportContent {
  /** The first is the one shown first. */
  readonly examples: readonly {
    readonly name: ExampleName;
    readonly label: string;
    /** On the field: what the run came to. */
    readonly summary: ReactNode;
    /** On the paper: what it saw. */
    readonly body: ReactNode;
  }[];
  readonly labels: {
    readonly open: string;
    readonly title: string;
    readonly close: string;
    readonly choose: string;
    readonly source: string;
    readonly copy: string;
    readonly done: string;
    readonly note: string;
    readonly copied: string;
    readonly refused: string;
    readonly show: string;
    readonly useCli: string;
  };
}

/**
 * What a trial brings back, before anybody runs one: the button that opens it, and the results of the
 * example apps in a `<dialog>`. On a phone it is a sheet over the whole screen; wide, the field with
 * the outcome stands on its left and the paper with what was seen scrolls on its right.
 *
 * `showModal()` moves the focus in and back, closes on Escape and makes the page behind inert; the
 * page stays where it was. The words are all in the document from the start, so opening it asks the
 * network for nothing. The way on is the same prompt the first screen copies.
 */
export function ExampleReport({
  examples,
  labels,
  prompt,
  className,
  onUseCli,
}: ExampleReportContent & {
  readonly prompt: string;
  readonly className: string;
  /** Closes the report and turns the panel it was opened from to the commands. */
  readonly onUseCli: () => void;
}): ReactNode {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  /** How often the report was closed, which tells one opening of it from the next. */
  const closes = useRef(0);
  const [name, setName] = useState<ExampleName>(examples[0]?.name ?? 'success');
  const [outcome, setOutcome] = useState<'copied' | 'refused'>();
  const { status, copy } = useCopyFeedback();
  // `status` outlasts a close by its two seconds, and `outcome` does not.
  const done = status === 'copied' && outcome === 'copied';

  function toTop(): void {
    for (const scroller of [page.current, page.current?.querySelector('[data-report-body]')]) {
      scroller?.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function press(): void {
    const address = currentPage();
    const opening = closes.current;
    copy(prompt, (copied) => {
      // The browser may ask first, and be answered after the report was closed.
      if (closes.current === opening) {
        setOutcome(copied ? 'copied' : 'refused');
        if (!copied) {
          selectText(`${id}prompt`);
        }
      }
      track(
        'landing:agent_prompt_copy',
        {
          goal_name: 'try_app',
          prompt_source: 'example_report',
          example_name: name,
          is_success: copied,
        },
        undefined,
        address,
      );
    });
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          toTop();
          track('landing:example_report_view', { example_name: name });
        }}
        className={className}
      >
        {labels.open}
      </button>
      <dialog
        ref={dialog}
        data-sheet
        aria-labelledby={`${id}title`}
        onClick={(event) => {
          // A click on the backdrop lands on the dialog itself, outside its page.
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }}
        onClose={() => {
          closes.current += 1;
          setOutcome(undefined);
        }}
        className={cx(styles['dialog'], 'backdrop:bg-backdrop')}
      >
        <div ref={page} className={styles['page']}>
          <div className={cx(styles['bar'], 'on-field')}>
            <h2 id={`${id}title`} className="text-ui-body font-semibold">
              {labels.title}
            </h2>
          </div>
          <div className={cx(styles['head'], 'on-field')}>
            <div
              role="group"
              aria-label={labels.choose}
              className="flex flex-wrap gap-2 max-[22.5rem]:gap-1.5"
            >
              {examples.map((example) => (
                <button
                  key={example.name}
                  type="button"
                  aria-pressed={example.name === name}
                  onClick={() => {
                    if (example.name !== name) {
                      setName(example.name);
                      toTop();
                      track('landing:example_report_select', { example_name: example.name });
                    }
                  }}
                  className="min-h-11 cursor-pointer border border-on-field/45 px-3 text-ui-body font-medium hover:border-on-field aria-pressed:border-on-field aria-pressed:bg-on-field aria-pressed:text-field max-[22.5rem]:px-2 sm:px-3.5"
                >
                  {example.label}
                </button>
              ))}
            </div>
            <div aria-live="polite">
              {examples.find((example) => example.name === name)?.summary}
            </div>
          </div>
          <div data-report-body tabIndex={-1} className={styles['body']}>
            {examples.map((example) => (
              <div key={example.name} hidden={example.name !== name}>
                {example.body}
              </div>
            ))}
            <p className="mt-10 max-w-[38em] text-ui-body text-pretty text-muted">
              {labels.source}
            </p>
          </div>
          <div className={cx(styles['foot'], 'on-field')}>
            <button
              type="button"
              onClick={press}
              className="inline-flex min-h-13 w-full cursor-pointer flex-wrap items-center justify-center gap-x-3 gap-y-1 border border-on-field bg-on-field px-4 py-1 text-ui-title font-semibold text-field transition-colors hover:bg-transparent hover:text-on-field active:bg-on-field/20"
            >
              <AgentMarks small className="gap-1.5 max-sm:hidden" />
              <span className="grid justify-items-center *:col-start-1 *:row-start-1">
                <span className={done ? 'invisible' : undefined}>{labels.copy}</span>
                <span className={done ? undefined : 'invisible'}>{labels.done}</span>
              </span>
            </button>
            <p
              aria-live="polite"
              className={cx(
                'mt-2 text-ui-body text-pretty [word-break:auto-phrase]',
                outcome === undefined ? 'text-on-field-muted' : 'font-medium',
              )}
            >
              {outcome === 'copied' ? (
                <CopiedLine>{labels.copied}</CopiedLine>
              ) : outcome === 'refused' ? (
                labels.refused
              ) : (
                labels.note
              )}
            </p>
            <div className="relative mt-1">
              <details className="group">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-ui-body font-medium hover:underline [&::-webkit-details-marker]:hidden">
                  <Icon name="chevron-right" className="size-4 group-open:rotate-90" />
                  {labels.show}
                </summary>
                <pre
                  id={`${id}prompt`}
                  tabIndex={0}
                  translate="no"
                  className="mb-1 max-h-[min(20rem,30dvh)] overflow-y-auto border border-on-field/45 px-3.5 py-3 font-sans text-ui-body tracking-normal wrap-anywhere whitespace-pre-wrap"
                >
                  {prompt}
                </pre>
              </details>
              <button
                type="button"
                onClick={() => {
                  dialog.current?.close();
                  onUseCli();
                }}
                className="absolute top-0 right-0 inline-flex min-h-11 cursor-pointer items-center text-ui-body font-medium underline underline-offset-4 hover:no-underline"
              >
                {labels.useCli}
              </button>
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label={labels.close}
          onClick={() => dialog.current?.close()}
          className={styles['close']}
        >
          <Icon name="x" className="size-5" />
        </button>
      </dialog>
    </>
  );
}

/** A part of the report that is folded until it is asked for. */
export function ReportDetail({
  example,
  detail,
  label,
  children,
}: {
  readonly example: ExampleName;
  readonly detail: 'changes' | 'unverified' | 'cli_output';
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) {
          track('landing:example_report_detail_view', {
            example_name: example,
            detail_name: detail,
          });
        }
      }}
      className="group"
    >
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-ui-title font-medium hover:underline [&::-webkit-details-marker]:hidden">
        <Icon name="chevron-right" className="size-4 group-open:rotate-90" />
        {label}
      </summary>
      {children}
    </details>
  );
}
