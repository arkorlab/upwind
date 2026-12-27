'use client';

import Link from 'next/link';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { CommandWords } from '@/components/command-words.tsx';
import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { selectText, useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { AgentMarks } from '@/components/landing/agent-mark.tsx';
import { CopiedLine } from '@/components/landing/copied-line.tsx';
import { ExampleReport, type ExampleReportContent } from '@/components/landing/example-report.tsx';
import { Prose } from '@/components/prose.tsx';
import { CHECK_ID, type CheckCopy, INSPECT_COMMAND, TRY_COMMAND } from '@/content/check.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';

/** The trial, by an agent or by hand, and the diagnosis by hand, which only reads. */
type Mode = 'prompt' | 'cli' | 'inspect';

/** What a copy in the documentation is counted as. */
const TITLES: Readonly<Record<Mode, string>> = {
  prompt: 'Try my app',
  cli: 'Try my app (CLI)',
  inspect: 'Check my app (CLI)',
};

const TEXT_BUTTON =
  'inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-ui-body font-medium underline underline-offset-4 hover:no-underline';

/**
 * The trial of a copy of the reader's app, as the first thing a page offers: the whole text an agent is
 * handed, and one button that copies exactly that. Over the button is what the reader gets, and under
 * it where the prompt goes. Where the page is `folded` the prompt opens from the end of the button; a
 * command is always in sight, because it is read before it is run. The same place turns into the
 * command for a reader who would rather run it by hand, and from there to the one that only reads.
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
  example,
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
  /** The report of an example app, for a page that shows what the check brings back. */
  readonly example?: ExampleReportContent;
  readonly className?: string;
}): ReactNode {
  const id = useId();
  const textId = `${id}text`;
  const [mode, setMode] = useState<Mode>('prompt');
  const [outcome, setOutcome] = useState<'copied' | 'refused'>();
  const { status, copy: copyText } = useCopyFeedback();
  const field = tone === 'field';
  const cli = mode !== 'prompt';
  const command = mode === 'inspect' ? copy.inspect : copy.try;
  const text = { prompt, cli: TRY_COMMAND, inspect: INSPECT_COMMAND }[mode];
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
  function turnTo(next: Mode): void {
    track('site:check_mode_switch', { check_mode: next, check_surface: surface });
    setMode(next);
    // What was said of the other text is not true of this one.
    setOutcome(undefined);
  }
  function switchTo(next: Mode): void {
    switched.current = true;
    turnTo(next);
  }

  const shownPrompt = useRef(false);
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
          { prompt_title: TITLES[mode], is_success: copied },
          undefined,
          page,
        );
      } else {
        track(
          cli ? 'landing:agent_command_copy' : 'landing:agent_prompt_copy',
          {
            goal_name: mode === 'inspect' ? 'check_app' : 'try_app',
            prompt_source: 'hero',
            is_success: copied,
          },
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
      data-check-text
      key={mode}
      id={textId}
      tabIndex={0}
      translate="no"
      className={cx(
        'max-w-full border px-4 py-3.5 text-[0.9375rem]/[1.6] tracking-normal',
        cli
          ? 'font-mono text-[0.8125rem]/[1.7] whitespace-pre-wrap'
          : 'font-sans wrap-anywhere whitespace-pre-wrap',
        field ? 'border-on-field/45' : 'border-control-border bg-bg',
        // Wide, the next step of the page stands under the panel at a fixed place: a long text scrolls.
        tucked && 'wide:max-h-70 wide:overflow-y-auto',
      )}
    >
      {cli ? <CommandWords command={text} /> : text}
    </pre>
  );

  const modeSwitch = (
    <button
      type="button"
      ref={switchRef}
      aria-pressed={cli}
      data-check-switch
      onClick={() => {
        switchTo(cli ? 'prompt' : 'cli');
      }}
      className={TEXT_BUTTON}
    >
      {cli ? copy.usePrompt : copy.useCli}
    </button>
  );

  const done = status === 'copied' && outcome === 'copied';
  const button = (
    <button
      type="button"
      data-check-copy
      onClick={press}
      className={cx(
        'inline-flex min-h-13 max-w-full cursor-pointer flex-wrap items-center justify-center gap-x-3 gap-y-1 border px-5 py-1 text-ui-title font-semibold transition-colors',
        tucked ? 'w-full' : 'max-sm:w-full',
        field
          ? 'border-on-field bg-on-field text-field hover:bg-transparent hover:text-on-field active:bg-on-field/20'
          : 'border-inverse-bg bg-inverse-bg text-inverse-fg hover:bg-transparent hover:text-fg active:bg-fg/10',
      )}
    >
      {cli ? (
        <Icon name="copy" className="size-4" />
      ) : (
        <AgentMarks small className="gap-1.5 max-[23rem]:hidden" />
      )}
      {/* Both texts keep the one place, so the button is the same size before and after a press. */}
      <span className="grid justify-items-center *:col-start-1 *:row-start-1">
        <span className={done ? 'invisible' : undefined}>{cli ? copy.copyCommand : copy.copy}</span>
        <span className={done ? undefined : 'invisible'}>{copy.done}</span>
      </span>
    </button>
  );

  return (
    <section
      id={CHECK_ID}
      aria-labelledby={`${id}heading`}
      data-check-panel={mode}
      className={cx('scroll-mt-24', className)}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          id={`${id}heading`}
          className="text-ui-title font-semibold text-balance [word-break:auto-phrase]"
        >
          {cli ? command.heading : copy.lead}
        </h2>
        {cli ? modeSwitch : null}
      </div>
      {cli ? null : (
        <p className={cx('mt-0.5 text-ui-body text-balance', muted)}>{copy.leadNote}</p>
      )}
      {tucked ? (
        // The prompt opens from the end of the button that copies it. Its handle is laid over that
        // end, so that it is a `<details>` still, and opens without the page's script.
        <div className="relative mt-3 sm:max-w-96">
          <div className="pr-15">{button}</div>
          <details
            data-check-prompt
            onToggle={(event) => {
              if (event.currentTarget.open && !shownPrompt.current) {
                shownPrompt.current = true;
                track('landing:prompt_view', { prompt_source: 'hero' });
              }
            }}
            className="group"
          >
            <summary
              title={copy.show}
              className="absolute top-0 right-0 grid size-13 cursor-pointer list-none place-items-center border border-on-field/45 hover:border-on-field active:bg-on-field/20 [&::-webkit-details-marker]:hidden"
            >
              <span className="sr-only">{copy.show}</span>
              <Icon name="chevron-down" className="size-5 group-open:rotate-180" />
            </summary>
            <div className="mt-3">{textBox}</div>
          </details>
        </div>
      ) : (
        <div className="mt-3">
          {textBox}
          <div className="mt-3">{button}</div>
        </div>
      )}
      {/* One line, before and after: what it says changes, and nothing under it moves. On the
          narrowest phones it is one before and two after, so there it has the room for two. */}
      <p
        data-check-says
        aria-live="polite"
        className={cx(
          'mt-2.5 text-ui-body text-pretty [word-break:auto-phrase] max-[23rem]:min-h-11',
          outcome === undefined ? muted : 'font-medium',
        )}
      >
        {outcome === undefined ? (
          cli ? (
            command.promise
          ) : (
            copy.note
          )
        ) : outcome === 'refused' ? (
          refused
        ) : cli ? (
          copy.cliCopied
        ) : (
          <CopiedLine>{copy.copied}</CopiedLine>
        )}
      </p>
      {cli ? (
        <>
          <p className={cx('mt-3 text-ui-body text-pretty [word-break:auto-phrase]', muted)}>
            <Prose>{command.note}</Prose>{' '}
            <Link href={cliGuide} className="font-medium underline underline-offset-4">
              {copy.cliOther}
            </Link>
          </p>
          <button
            type="button"
            data-check-inspect
            onClick={() => {
              turnTo(mode === 'inspect' ? 'cli' : 'inspect');
            }}
            className={cx(TEXT_BUTTON, 'mt-1')}
          >
            {mode === 'inspect' ? copy.useTry : copy.useInspect}
          </button>
        </>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 sm:max-w-96">
          {example === undefined ? null : (
            <ExampleReport
              {...example}
              prompt={prompt}
              className={TEXT_BUTTON}
              onUseCli={() => {
                switchTo('cli');
              }}
            />
          )}
          {modeSwitch}
        </div>
      )}
    </section>
  );
}
