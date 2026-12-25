'use client';

import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';

import { AgentLinks } from '@/components/agent-links.tsx';
import { CopyButton } from '@/components/docs/copy-button.tsx';
import { Prose } from '@/components/prose.tsx';
import type { Copy } from '@/content/copy.ts';
import { readRepository } from '@/lib/agent-links.ts';
import type { AgentGoal } from '@/lib/analytics/events.ts';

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
 * The prompt for a goal, and the ways to take it: copied, or by a link that opens an agent with it.
 *
 * The prompt is on the page whole, exactly as it is copied and linked, so what would be sent, and
 * where, is read before anything is. It is of use before the page's script runs, or without it: the
 * prompt and its links are in the HTML.
 *
 * A repository is optional and folded away, because the prompt works without one. It is only ever
 * words: it goes in the prompt and in the links, once it reads as one (`readRepository`). Nothing is
 * fetched for it, and no event holds it. Until the script runs the field is disabled: a name typed
 * there would not reach the links.
 */
export function AskPrompt({
  goal,
  prompt: base,
  textId,
  copy,
  labels,
}: {
  readonly goal: AgentGoal;
  readonly prompt: string;
  /** Names the element that shows the prompt, for whatever else copies it. */
  readonly textId: string;
  readonly copy: Copy['handoff']['ask'];
  readonly labels: { readonly copy: string; readonly copied: string; readonly failed: string };
}): ReactNode {
  const id = useId();
  const interactive = useInteractive();
  const [typed, setTyped] = useState('');
  // What the field held when it was left: a name half typed is not yet a wrong one.
  const [left, setLeft] = useState('');

  const read = readRepository(typed);
  const repository = typeof read === 'object' ? read.repository : undefined;
  const problem = left === typed && (read === 'invalid' || read === 'upwind') ? read : undefined;
  const line =
    repository === undefined
      ? ''
      : `${copy.repositoryLine.replace('{repository}', () => repository)}\n\n`;
  const prompt = `${line}${base}`;

  return (
    <>
      <pre
        id={textId}
        role="region"
        aria-label={copy.promptLabel}
        tabIndex={0}
        className={styles['prompt']}
      >
        {prompt}
      </pre>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
        {/* Keyed by its text: a "Copied" is said of that text, and not of the next one. */}
        <CopyButton
          key={prompt}
          value={prompt}
          variant="primary"
          size="md"
          textId={textId}
          labels={labels}
          tracking={{ event: 'landing:agent_prompt_copy', properties: { goal_name: goal } }}
        />
        <AgentLinks
          label={copy.openIn}
          prompt={prompt}
          repository={repository}
          tracking={{ goal_name: goal }}
        />
      </div>
      <details className="mt-3 text-ui-body">
        <summary className="w-fit cursor-pointer underline-offset-4 hover:underline">
          {copy.repositoryLabel}
        </summary>
        <input
          type="text"
          disabled={!interactive}
          value={typed}
          placeholder="owner/name"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-label={copy.repositoryLabel}
          aria-invalid={problem !== undefined}
          aria-describedby={`${id}note`}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onBlur={() => {
            setLeft(typed);
          }}
          // 16 px on a phone, where Safari zooms into a field set any smaller.
          className="mt-2 block h-11 w-full max-w-md border border-control-border bg-bg px-3 font-mono text-base tracking-normal wide:text-ui-body"
        />
        <p id={`${id}note`} aria-live="polite" className={styles['note']}>
          <Prose>
            {problem === undefined
              ? copy.repositoryHint
              : { invalid: copy.repositoryInvalid, upwind: copy.repositoryUpwind }[problem]}
          </Prose>
        </p>
      </details>
      <p className={styles['note']}>
        {copy.openInNote}{' '}
        <a href="/SKILL.md" className="underline underline-offset-4 hover:no-underline">
          {copy.skill}
        </a>
      </p>
    </>
  );
}
