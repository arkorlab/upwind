'use client';

import type { MouseEvent, ReactNode } from 'react';

import { agentLink, AGENT_NAMES, AGENTS } from '@/lib/agent-links.ts';
import { track } from '@/lib/analytics/client.ts';
import type { AnalyticsEvents } from '@/lib/analytics/events.ts';
import { placementOf } from '@/lib/analytics/links.ts';

import { buttonClasses } from './docs/button.ts';
import { Icon } from './docs/icon.tsx';

/**
 * The links that open a coding agent with a prompt filled in, after the words that say so. The agent
 * is all that is captured of one: its address is the prompt.
 *
 * Codex's address is its app's own scheme, which opens no tab, and does nothing where the app is not
 * installed: whoever renders this says so beside it.
 */
export function AgentLinks({
  label,
  prompt,
  repository,
  size = 'sm',
  tracking,
}: {
  readonly label: string;
  readonly prompt: string;
  readonly repository?: string;
  readonly size?: 'sm' | 'md';
  readonly tracking: Pick<AnalyticsEvents['site:agent_link_click'], 'goal_name' | 'prompt_title'>;
}): ReactNode {
  return (
    <div
      role="group"
      aria-label={label}
      data-track-ignore
      className="flex flex-wrap items-center gap-2"
    >
      <span aria-hidden="true" className="mr-1 text-ui-label text-muted">
        {label}
      </span>
      {AGENTS.map((agent) => {
        const href = agentLink(agent, prompt, repository);
        function followed(event: MouseEvent<HTMLAnchorElement>): void {
          track('site:agent_link_click', {
            agent_name: agent,
            link_placement: placementOf(event.currentTarget),
            ...tracking,
          });
        }
        return (
          <a
            key={agent}
            href={href}
            {...(href.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            onClick={followed}
            onAuxClick={(event) => {
              // The middle button opens the link in a tab; the right one only its menu.
              if (event.button === 1) {
                followed(event);
              }
            }}
            className={buttonClasses({ variant: 'secondary', size })}
          >
            {AGENT_NAMES[agent]}
            <Icon name="arrow-up-right" className="size-3.5 text-muted" />
          </a>
        );
      })}
    </div>
  );
}
