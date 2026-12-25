'use client';

import Link from 'next/link';
import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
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
 * script the first prompt is still here, to open and to follow into an agent; the choice of another
 * is disabled, since it would change nothing.
 */
export function GoalPicker({
  goals,
  guides,
  labels,
}: {
  readonly goals: Readonly<Record<AgentGoal, { readonly label: string; readonly prompt: string }>>;
  /** Where each goal's guide is. */
  readonly guides: Readonly<Record<AgentGoal, string>>;
  readonly labels: AgentButtonLabels & {
    readonly choose: string;
    readonly show: string;
    readonly guide: string;
  };
}): ReactNode {
  const id = useId();
  const interactive = useInteractive();
  const [goal, setGoal] = useState<AgentGoal>(AGENT_GOALS[0]);
  const [open, setOpen] = useState(false);
  const textId = `${id}prompt`;
  return (
    <>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">{labels.choose}</legend>
        {AGENT_GOALS.map((name) => (
          <label key={name} className="cursor-pointer">
            <input
              type="radio"
              name={`${id}goal`}
              checked={goal === name}
              disabled={!interactive}
              onChange={() => {
                setGoal(name);
              }}
              className="peer sr-only"
            />
            <span className="flex min-h-11 items-center border border-control-border px-4 text-ui-title font-medium transition-colors peer-checked:border-inverse-bg peer-checked:bg-inverse-bg peer-checked:text-inverse-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 hover:border-frame">
              {goals[name].label}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="mt-6">
        {/* Keyed by its goal: a "Copied" is said of that prompt, and not of the next one. */}
        <AgentButton
          key={goal}
          goal={goal}
          prompt={goals[goal].prompt}
          textId={textId}
          tone="paper"
          labels={labels}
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
        className="group mt-4"
      >
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-ui-body font-medium hover:underline [&::-webkit-details-marker]:hidden">
          <Icon name="chevron-right" className="size-4 group-open:rotate-90" />
          {labels.show}
        </summary>
        <pre id={textId} tabIndex={0} className={cx(styles['prompt'], 'mt-3')}>
          {goals[goal].prompt}
        </pre>
      </details>
      <p className="mt-3 text-ui-body">
        <Link
          href={guides[goal]}
          className="inline-flex items-center gap-1.5 font-medium hover:underline"
        >
          {labels.guide}
          <Icon name="arrow-right" className="size-4" />
        </Link>
      </p>
    </>
  );
}
