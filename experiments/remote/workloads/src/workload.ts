/**
 * What the harness knows of an application: its routes, and the edits an agent may make to it.
 *
 * It is all data (`workload.json`, at the application's root), so that an application this did not
 * generate can be measured by writing that file for it: `workloads/web-site.json` is one. In every
 * string, `{name}` and `{area}` are the route's, and `{token}`, `{number}` and `{rev}` the edit's.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export type Step =
  /** Puts `text` between the first `after` of the file and the next `before`. */
  | { do: 'splice'; file: string; after: string; before: string; text: string }
  | { do: 'write'; file: string; text: string }
  | { do: 'remove'; file: string }
  | { do: 'move'; file: string; to: string };

/** How an edit shows, on the page the agent has open or in an answer of the server. */
export type Expectation =
  | { type: 'text'; selector: string; text: string; click?: string }
  | { type: 'style'; selector: string; property: string; value: string }
  /** The development error overlay is open. */
  | { type: 'overlay' }
  | { type: 'fetch'; path: string; status: number; text?: string };

/** What Next.js is expected to do about an edit, which decides what counts as a failure. */
export type Effect = 'fast-refresh' | 'server-refresh' | 'none' | 'error' | 'restart';

export interface EditTemplate {
  readonly kind: string;
  readonly effect: Effect;
  readonly steps: readonly Step[];
  readonly expect: Expectation;
}

export interface Route {
  readonly name: string;
  readonly area: string;
  readonly url: string;
  readonly kind: 'page' | 'handler';
}

export interface Workload {
  readonly name: string;
  readonly routes: readonly Route[];
  readonly edits: readonly EditTemplate[];
  /** The selector of an element holding client state, and the button that changes it. */
  readonly state?: { readonly value: string; readonly change: string };
  /** An element that shows `WORKLOAD_ID` of the worktree's own `.env.local`. */
  readonly identity?: string;
  /** The arguments of `next` or another binary of the application, for what runs in the background. */
  readonly commands: {
    readonly install: readonly string[];
    readonly dev: readonly string[];
    readonly build?: readonly string[];
    readonly typecheck?: readonly string[];
    readonly test?: readonly string[];
  };
}

export interface Revision {
  /** Which agent, from 0. */
  readonly agent: number;
  /** Which of its revisions, from 1. */
  readonly revision: number;
}

/** What an edit writes and a page then shows. The agent is in it: a page showing another's is a leak. */
export function tokenOf({ agent, revision }: Revision): string {
  return `w${agent}-r${revision}`;
}

/** The same for a CSS length: below 10,000 revisions, no two agents have a number in common. */
export function numberOf({ agent, revision }: Revision): number {
  return (agent + 1) * 10_000 + (revision % 10_000);
}

export const TOKEN = /\bw(\d+)-r(\d+)\b/gu;

/** The agents, other than `own`, whose revisions are in the text. */
export function foreignAgents(text: string, own: number): number[] {
  const found = new Set<number>();
  for (const [, agent] of text.matchAll(TOKEN)) if (Number(agent) !== own) found.add(Number(agent));
  return [...found].toSorted((a, b) => a - b);
}

function filled(text: string, route: Route, revision: Revision): string {
  return text
    .replaceAll('{name}', route.name)
    .replaceAll('{area}', route.area)
    .replaceAll('{token}', tokenOf(revision))
    .replaceAll('{number}', String(numberOf(revision)))
    .replaceAll('{rev}', String(revision.revision));
}

/** A template with every placeholder of every string in it filled in. */
export function fillIn<T>(template: T, route: Route, revision: Revision): T {
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string') return filled(value, route, revision);
    if (Array.isArray(value)) return value.map(fill);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, fill(each)]));
    }
    return value;
  };
  return fill(template) as T;
}

export function readWorkload(file: string): Workload {
  return JSON.parse(readFileSync(file, 'utf8')) as Workload;
}

export function workloadOf(app: string, file?: string): Workload {
  return readWorkload(file ?? path.join(app, 'workload.json'));
}
