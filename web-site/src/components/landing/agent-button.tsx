'use client';

import { type MouseEvent, type ReactNode, useState } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { selectText, useCopyFeedback } from '@/components/docs/use-copy-feedback.ts';
import { AGENT_NAMES, agentLink, AGENTS } from '@/lib/agent-links.ts';
import { currentPage, track } from '@/lib/analytics/client.ts';
import type { AgentGoal } from '@/lib/analytics/events.ts';
import { placementOf } from '@/lib/analytics/links.ts';

import { AgentMark } from './agent-mark.tsx';

export interface AgentButtonLabels {
  readonly copy: string;
  /** Said under the button once the clipboard took the prompt: where it goes next. */
  readonly copied: string;
  readonly failed: string;
  /** Names a link that opens an agent, where `{agent}` is the agent's name. */
  readonly openIn: string;
}

/**
 * The way to hand a prompt to an agent, as one control: the filled part copies it, and each mark
 * beside it opens that agent with the prompt filled in. Nothing runs until the reader sends it.
 *
 * `tone` is the ground it stands on. A copy that is refused selects the prompt where the page shows
 * it (`textId`), if it does, so the reader's own copy is the one step left.
 */
export function AgentButton({
  goal,
  prompt,
  textId,
  tone,
  labels,
  onRefused,
}: {
  readonly goal: AgentGoal;
  readonly prompt: string;
  readonly textId?: string;
  readonly tone: 'field' | 'paper';
  readonly labels: AgentButtonLabels;
  /** Called when the clipboard refuses, before the text is selected: a place to show it. */
  readonly onRefused?: () => void;
}): ReactNode {
  const { status, copy } = useCopyFeedback();
  const [outcome, setOutcome] = useState<'copied' | 'failed'>();
  const field = tone === 'field';
  return (
    <>
      <div
        className={cx(
          'flex w-fit max-w-full flex-wrap border',
          field ? 'border-on-field' : 'border-inverse-bg',
        )}
      >
        <button
          type="button"
          onClick={() => {
            const page = currentPage();
            copy(prompt, (copied) => {
              setOutcome(copied ? 'copied' : 'failed');
              if (!copied) {
                onRefused?.();
                if (textId !== undefined) {
                  // After the frame in which `onRefused` put the text on the page.
                  requestAnimationFrame(() => {
                    selectText(textId);
                  });
                }
              }
              track(
                'landing:agent_prompt_copy',
                { goal_name: goal, is_success: copied },
                undefined,
                page,
              );
            });
          }}
          className={cx(
            'inline-flex h-13 grow cursor-pointer items-center gap-3 px-5 text-ui-title font-semibold whitespace-nowrap transition-opacity hover:opacity-85',
            field ? 'bg-on-field text-field' : 'bg-inverse-bg text-inverse-fg',
          )}
        >
          <Icon name={status === 'copied' ? 'check' : 'copy'} />
          {labels.copy}
        </button>
        <span data-track-ignore className="flex grow">
          {AGENTS.map((agent) => {
            const href = agentLink(agent, prompt);
            const name = labels.openIn.replace('{agent}', () => AGENT_NAMES[agent]);
            function followed(event: MouseEvent<HTMLAnchorElement>): void {
              track('site:agent_link_click', {
                agent_name: agent,
                link_placement: placementOf(event.currentTarget),
                goal_name: goal,
              });
            }
            return (
              <a
                key={agent}
                href={href}
                aria-label={name}
                title={name}
                {...(href.startsWith('https:')
                  ? { target: '_blank', rel: 'noopener noreferrer' }
                  : {})}
                onClick={followed}
                onAuxClick={(event) => {
                  // The middle button opens the link in a tab; the right one only its menu.
                  if (event.button === 1) {
                    followed(event);
                  }
                }}
                className={cx(
                  'grid h-13 min-w-13 grow place-items-center border-l transition-colors',
                  field
                    ? 'border-on-field hover:bg-on-field hover:text-field'
                    : 'border-inverse-bg hover:bg-inverse-bg hover:text-inverse-fg',
                )}
              >
                <AgentMark agent={agent} />
              </a>
            );
          })}
        </span>
      </div>
      <p aria-live="polite" className={cx('mt-3 text-ui-body font-medium', !outcome && 'hidden')}>
        {outcome === undefined ? '' : labels[outcome]}
      </p>
    </>
  );
}
