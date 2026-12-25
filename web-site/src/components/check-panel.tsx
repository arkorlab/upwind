'use client';

import Link from 'next/link';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { selectText, useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { AgentMarks } from '@/components/landing/agent-mark.tsx';
import { Prose } from '@/components/prose.tsx';
import { CHECK_COMMANDS, CHECK_ID, type CheckCopy } from '@/content/check.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';

type Mode = 'prompt' | 'cli';

/**
 * The diagnosis, as the first thing a page offers: the whole text an agent is handed, and one button
 * that copies exactly that. Where the page is `folded` the prompt waits under the button, behind a
 * line that opens it, so the button is what is seen first; the commands are always in sight, because
 * they are read before they are run. The same place turns into the commands for a reader who would
 * rather run it by hand, and back.
 *
 * Nothing is sent anywhere by a press: the text goes to the clipboard, and the reader pastes it.
 * What the box shows is what is copied; a copy the clipboard refuses says so and selects the text,
 * so the reader's own copy is the one step left. Changing the mode clears what the last copy said.
 * Without the page's script the text is still here to select, and the buttons do nothing.
 *
 * `tone` is the ground it stands on, and `surface` the page, for what a copy is counted as.
 */
export function CheckPanel({
  prompt,
  copy,
  tone,
  surface,
  cliGuide,
  folded = false,
  className,
}: {
  readonly prompt: string;
  readonly copy: CheckCopy;
  readonly tone: 'field' | 'paper';
  readonly surface: 'landing' | 'docs';
  /** The page for a reader whose shell or Node.js the commands do not fit. */
  readonly cliGuide: string;
  /** Keep the prompt closed until it is asked for. */
  readonly folded?: boolean;
  readonly className?: string;
}): ReactNode {
  const id = useId();
  const textId = `${id}text`;
  const [mode, setMode] = useState<Mode>('prompt');
  const [outcome, setOutcome] = useState<'copied' | 'refused'>();
  const { status, copy: copyText } = useCopyFeedback();
  const field = tone === 'field';
  const cli = mode === 'cli';
  const text = cli ? CHECK_COMMANDS : prompt;
  const refused = cli ? copy.cliRefused : copy.refused;
  const muted = field ? 'text-on-field-muted' : 'text-muted';
  // The switch stands in another place in each mode, so a press replaces the button that had the
  // focus: it is given to the one that took its place, or a keyboard reader is back at the top.
  const switchRef = useRef<HTMLButtonElement>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (switched.current) {
      switched.current = false;
      switchRef.current?.focus();
    }
  }, [mode]);
  const shown = useRef(text);
  useEffect(() => {
    shown.current = text;
  }, [text]);

  function press(): void {
    const page = currentPage();
    const asked = text;
    copyText(text, (copied) => {
      // The reader switched to the other text while the clipboard was answering: what comes back
      // is about the text that is no longer shown, and is not said of this one.
      if (shown.current !== asked) {
        return;
      }
      setOutcome(copied ? 'copied' : 'refused');
      if (!copied) {
        selectText(textId);
      }
      if (surface === 'docs') {
        track(
          'docs:prompt_copy',
          { prompt_title: cli ? 'Check my app (CLI)' : 'Check my app', is_success: copied },
          undefined,
          page,
        );
      } else {
        track(
          cli ? 'landing:agent_command_copy' : 'landing:agent_prompt_copy',
          { goal_name: 'check_app', is_success: copied },
          undefined,
          page,
        );
      }
    });
  }

  const tucked = folded && !cli;
  // Keyed by its mode: a selection made in one text does not stay on the other.
  const textBox = (
    <pre
      key={mode}
      id={textId}
      tabIndex={0}
      translate="no"
      className={cx(
        'max-w-full border px-4 py-3.5 text-[0.9375rem]/[1.6] tracking-normal',
        cli
          ? 'overflow-x-auto font-mono text-[0.8125rem]/[1.7] whitespace-pre'
          : 'font-sans wrap-anywhere whitespace-pre-wrap',
        field ? 'border-on-field/45' : 'border-control-border bg-bg',
      )}
    >
      {text}
    </pre>
  );

  const modeSwitch = (
    <button
      type="button"
      ref={switchRef}
      aria-pressed={cli}
      onClick={() => {
        track('site:check_mode_switch', {
          check_mode: cli ? 'prompt' : 'cli',
          check_surface: surface,
        });
        switched.current = true;
        setMode(cli ? 'prompt' : 'cli');
        // What was said of the other text is not true of this one.
        setOutcome(undefined);
      }}
      className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-ui-body font-medium underline underline-offset-4 hover:no-underline"
    >
      {cli ? copy.usePrompt : copy.useCli}
    </button>
  );

  return (
    <section
      id={CHECK_ID}
      aria-labelledby={`${id}heading`}
      data-check-panel={mode}
      className={cx('scroll-mt-24', className)}
    >
      {/* Where a prompt goes needs no telling; where the commands run does. */}
      {cli ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id={`${id}heading`} className="text-ui-title font-semibold">
            {copy.cliHeading}
          </h2>
          {modeSwitch}
        </div>
      ) : (
        <h2 id={`${id}heading`} className="sr-only">
          {copy.heading}
        </h2>
      )}
      {tucked ? null : textBox}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button
          type="button"
          onClick={press}
          className={cx(
            'inline-flex min-h-13 max-w-full cursor-pointer flex-wrap items-center justify-center gap-x-3 gap-y-1 border px-5 py-1 text-ui-title font-semibold whitespace-nowrap transition-colors max-sm:w-full',
            field
              ? 'border-on-field bg-on-field text-field hover:bg-transparent hover:text-on-field'
              : 'border-inverse-bg bg-inverse-bg text-inverse-fg hover:bg-transparent hover:text-fg',
          )}
        >
          {cli ? <Icon name="copy" className="size-4" /> : <AgentMarks className="gap-1.5" />}
          <span>
            {status === 'copied' && outcome === 'copied'
              ? copy.done
              : cli
                ? copy.copyCommand
                : copy.copy}
          </span>
        </button>
        <p className={cx('text-ui-body', muted)}>{copy.note}</p>
        {/* Where the prompt stands open, the other way to run the check ends the button's line. */}
        {cli || tucked ? null : <span className="ml-auto">{modeSwitch}</span>}
      </div>
      <p aria-live="polite" className={cx('mt-3 text-ui-body font-medium', !outcome && 'hidden')}>
        {outcome === undefined
          ? ''
          : outcome === 'refused'
            ? refused
            : cli
              ? copy.cliCopied
              : copy.copied}
      </p>
      {tucked ? (
        <div className="mt-3 flow-root">
          {/* The other way to run the check, on the line that opens the prompt. It floats, so with
              enlarged text the two part onto lines of their own instead of overlapping. */}
          <span className="float-right flex min-h-9 items-center">{modeSwitch}</span>
          <details className="group">
            <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1.5 text-ui-body font-medium hover:underline [&::-webkit-details-marker]:hidden">
              <Icon name="chevron-right" className="size-4 group-open:rotate-90" />
              {copy.show}
            </summary>
            {textBox}
          </details>
        </div>
      ) : null}
      {cli ? (
        <p className={cx('mt-3 text-ui-body text-pretty', muted)}>
          <Prose>{copy.cliNote}</Prose>{' '}
          <Link href={cliGuide} className="font-medium underline underline-offset-4">
            {copy.cliOther}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
