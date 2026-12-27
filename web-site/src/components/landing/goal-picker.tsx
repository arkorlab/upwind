'use client';

import Link from 'next/link';
import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { Prose } from '@/components/prose.tsx';
import { track } from '@/lib/analytics/client.ts';
import { AGENT_GOALS, type AgentGoal } from '@/lib/analytics/events.ts';

import { AgentButton, type AgentButtonLabels } from './agent-button.tsx';

import styles from './landing.module.css';

const subscribe = () => () => {};

/** Whether the page's script runs: not in the HTML the server sent, and so not without JavaScript. */
function useInteractive(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/**
 * The prompts, one job each: the reader picks the job, and one control hands its prompt over.
 *
 * The prompt itself is folded away, because most readers send it unread; whoever wants to read what
 * would be sent opens it, and a copy the clipboard refused opens it for them. Without the page's
 * script the first prompt is still here, to open and to copy by hand; the choice of another is
 * disabled, since it would change nothing.
 */
export function GoalPicker({
  goals,
  guides,
  allAgents,
  labels,
}: {
  readonly goals: Readonly<
    Record<AgentGoal, { readonly label: string; readonly summary: string; readonly prompt: string }>
  >;
  /** Where each goal's guide is. */
  readonly guides: Readonly<Record<AgentGoal, string>>;
  /** The page about working with a coding agent. */
  readonly allAgents: string;
  readonly labels: AgentButtonLabels & {
    /** Said after a copy of the prompt that makes an app: there is none to have open yet. */
    readonly copiedNewApp: string;
    readonly choose: string;
    readonly show: string;
    readonly guide: string;
    readonly allAgents: string;
  };
}): ReactNode {
  const id = useId();
  const interactive = useInteractive();
  const [goal, setGoal] = useState<AgentGoal>(AGENT_GOALS[0]);
  const [open, setOpen] = useState(false);
  const textId = `${id}prompt`;
  return (
    <>
      <fieldset className="grid gap-x-8 sm:grid-cols-2">
        <legend className="sr-only">{labels.choose}</legend>
        {AGENT_GOALS.map((name) => (
          <label key={name} className="group flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="radio"
              name={`${id}goal`}
              checked={goal === name}
              disabled={!interactive}
              onChange={() => {
                track('landing:agent_goal_select', { goal_name: name });
                setGoal(name);
              }}
              className="peer sr-only"
            />
            {/* The mark of the one chosen: filled, where the others are an outline. */}
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 border border-current opacity-45 peer-checked:bg-current peer-checked:opacity-100"
            />
            <span className="text-ui-title font-medium text-muted underline-offset-4 group-hover:text-fg peer-checked:font-semibold peer-checked:text-fg peer-focus-visible:underline">
              {goals[name].label}
            </span>
          </label>
        ))}
      </fieldset>
      {/* What the chosen prompt does and brings back: it changes with the choice, as the prompt does. */}
      <p aria-live="polite" className="mt-5 max-w-[34em] text-ui-title text-pretty text-muted">
        <Prose>{goals[goal].summary}</Prose>
      </p>
      <div className="mt-6">
        {/* Keyed by its goal: a "Copied" is said of that prompt, and not of the next one. */}
        <AgentButton
          key={goal}
          goal={goal}
          prompt={goals[goal].prompt}
          textId={textId}
          tone="paper"
          labels={goal === 'new_app' ? { ...labels, copied: labels.copiedNewApp } : labels}
          onRefused={() => {
            setOpen(true);
          }}
        />
      </div>
      <details
        open={open}
        onToggle={(event) => {
          setOpen(event.currentTarget.open);
        }}
        className="group mt-5"
      >
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-ui-body font-medium hover:underline [&::-webkit-details-marker]:hidden">
          <Icon name="chevron-right" className="size-4 group-open:rotate-90" />
          {labels.show}
        </summary>
        <pre id={textId} tabIndex={0} className={cx(styles['prompt'], 'mt-3')}>
          {goals[goal].prompt}
        </pre>
        <p className="mt-3 text-ui-body">
          <Link
            href={guides[goal]}
            className="inline-flex items-center gap-1.5 font-medium hover:underline"
          >
            {labels.guide}
            <Icon name="arrow-right" className="size-4" />
          </Link>
        </p>
      </details>
      {/* The link says what is behind it: the page on working with a coding agent. */}
      <p className="mt-6 text-ui-title">
        <Link
          href={allAgents}
          className="inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline"
        >
          {labels.allAgents}
          <Icon name="arrow-right" className="size-4" />
        </Link>
      </p>
    </>
  );
}
