'use client';

import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';

import { AgentLinks } from '@/components/agent-links.tsx';
import { CopyButton } from '@/components/docs/copy-button.tsx';
import { Prose } from '@/components/prose.tsx';
import type { Copy } from '@/content/copy.ts';
import { readRepository } from '@/lib/agent-links.ts';
import { track } from '@/lib/analytics/client.ts';
import { AGENT_GOALS, type AgentGoal } from '@/lib/analytics/events.ts';
import { CHECK_COMMAND, CREATE_COMMAND } from '@/lib/site.ts';

const LABEL = 'text-sm font-semibold';
const NOTE = 'mt-2 text-xs/relaxed text-muted';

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
 * Hands the reader's own task to their coding agent: a goal, the prompt for it, and the ways to take
 * it — copied, by a link that opens an agent with it, or as the command to run without one.
 *
 * The prompt is on the page whole, exactly as it is copied and linked, so what would be sent, and
 * where, is read before anything is. The page is of use before its script runs, or without it: the
 * first goal's prompt, its links and the command are in the HTML. Until then the goals and the field
 * are disabled: a goal picked there would leave another's prompt in the links.
 *
 * A repository is only ever words: it goes in the prompt and in the links, once it reads as one
 * (`readRepository`). Nothing is fetched for it, and no event holds it.
 */
export function AgentHandoff({
  copy,
  docsPath,
}: {
  readonly copy: Copy['agent'];
  readonly docsPath: string;
}): ReactNode {
  const id = useId();
  const interactive = useInteractive();
  const [goal, setGoal] = useState<AgentGoal>(AGENT_GOALS[0]);
  const [typed, setTyped] = useState('');
  // What the field held when it was left: a name half typed is not yet a wrong one.
  const [left, setLeft] = useState('');

  const isNew = goal === 'new_app';
  const read = readRepository(typed);
  const repository = !isNew && typeof read === 'object' ? read.repository : undefined;
  const problem = left === typed && (read === 'invalid' || read === 'upwind') ? read : undefined;
  const line =
    repository === undefined
      ? ''
      : `${copy.repositoryLine.replace('{repository}', () => repository)}\n\n`;
  const prompt = `${line}${copy.goals[goal].prompt}`;
  const command = isNew ? CREATE_COMMAND : CHECK_COMMAND;

  return (
    <section
      aria-labelledby="agent-title"
      data-track-section="agent"
      className="mt-20 scroll-mt-8 sm:mt-28"
    >
      <h2
        id="agent-title"
        className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl"
      >
        {copy.title}
      </h2>
      <p className="mt-5 max-w-2xl text-base/relaxed text-muted">
        <Prose>{copy.body}</Prose>
      </p>

      <div className="mt-8 rounded-md border border-border p-5 sm:p-6">
        <fieldset disabled={!interactive}>
          <legend className={LABEL}>{copy.goalsLabel}</legend>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {AGENT_GOALS.map((item) => (
              <label
                key={item}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 text-sm hover:bg-subtle has-checked:border-fg has-checked:bg-subtle"
              >
                <input
                  type="radio"
                  name={`${id}goal`}
                  value={item}
                  checked={goal === item}
                  autoComplete="off"
                  onChange={() => {
                    setGoal(item);
                    track('landing:agent_goal_click', { goal_name: item });
                  }}
                  className="size-4 shrink-0 accent-fg"
                />
                {copy.goals[item].label}
              </label>
            ))}
          </div>
        </fieldset>

        {isNew ? null : (
          <div className="mt-6">
            <label htmlFor={`${id}repository`} className={LABEL}>
              {copy.repositoryLabel}
            </label>
            <input
              id={`${id}repository`}
              type="text"
              disabled={!interactive}
              value={typed}
              placeholder="owner/name"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={problem !== undefined}
              aria-describedby={`${id}repository-note`}
              onChange={(event) => {
                setTyped(event.target.value);
              }}
              onBlur={() => {
                setLeft(typed);
              }}
              // 16 px on a phone, where Safari zooms into a field set any smaller.
              className="mt-2 block h-11 w-full rounded-md border border-control-border bg-bg px-3 font-mono text-base sm:text-sm"
            />
            <p id={`${id}repository-note`} aria-live="polite" className={NOTE}>
              <Prose>
                {problem === undefined
                  ? copy.repositoryHint
                  : { invalid: copy.repositoryInvalid, upwind: copy.repositoryUpwind }[problem]}
              </Prose>
            </p>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <h3 id={`${id}prompt-title`} className={LABEL}>
            {copy.promptLabel}
          </h3>
          {/* Keyed by its text: a "Copied" is said of that text, and not of the next goal's. */}
          <CopyButton
            key={prompt}
            value={prompt}
            variant="primary"
            size="md"
            textId={`${id}prompt`}
            labels={{ copy: copy.copyPrompt, copied: copy.copied, failed: copy.copyFailed }}
            tracking={{ event: 'landing:agent_prompt_copy', properties: { goal_name: goal } }}
          />
        </div>
        <pre
          id={`${id}prompt`}
          role="region"
          aria-labelledby={`${id}prompt-title`}
          tabIndex={0}
          className="mt-3 max-h-80 overflow-y-auto rounded-md border border-border bg-subtle p-4 font-mono text-xs/relaxed wrap-anywhere whitespace-pre-wrap"
        >
          {prompt}
        </pre>
        <div className="mt-4">
          <AgentLinks
            label={copy.openIn}
            prompt={prompt}
            repository={repository}
            size="md"
            tracking={{ goal_name: goal }}
          />
        </div>
        <p className={NOTE}>{copy.openInNote}</p>
        {/* Asked of the goal's own words: a repository can be named `SKILL.md` too. */}
        {copy.goals[goal].prompt.includes('/SKILL.md') ? (
          <p className={NOTE}>
            <a href="/SKILL.md" className="underline underline-offset-4">
              {copy.skill}
            </a>
          </p>
        ) : null}
      </div>

      <div className="mt-6">
        <h3 className={LABEL}>{copy.commandLabel}</h3>
        <div className="mt-2 flex items-center gap-2 rounded-md border border-border bg-subtle py-2 pr-2 pl-4">
          <pre id={`${id}command`} tabIndex={0} className="min-w-0 flex-1 overflow-x-auto py-1">
            <code className="font-mono text-sm">{command}</code>
          </pre>
          <CopyButton
            key={command}
            iconOnly
            value={command}
            textId={`${id}command`}
            labels={{ copy: copy.copyCommand, copied: copy.copied, failed: copy.copyFailed }}
            tracking={{ event: 'landing:agent_command_copy', properties: { goal_name: goal } }}
          />
        </div>
        <p className={NOTE}>
          <Prose>{isNew ? copy.newAppCommandNote : copy.commandNote}</Prose>
        </p>
      </div>
      <p className="mt-6 text-sm font-semibold">
        <a href={docsPath} className="underline underline-offset-4">
          {copy.more}
          <span aria-hidden="true">{'\u00a0→'}</span>
        </a>
      </p>
    </section>
  );
}
