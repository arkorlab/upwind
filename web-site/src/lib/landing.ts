import type { AgentGoal } from './analytics/events.ts';
import type { DocsSlug } from './docs/nav.ts';

/**
 * Where the landing page sends a reader: every list on it is a list of pages of the documentation,
 * and the words for each come from `content/`. A page that is renamed fails the type check here.
 */

interface Destination<Id extends string> {
  readonly id: Id;
  readonly slug: DocsSlug;
  /** A heading of that page. */
  readonly hash?: string;
}

/** The guide for each prompt: what the agent is told to read, for the reader to read too. */
export const GOAL_GUIDES = {
  check_app: 'get-started/existing-app',
  keep_vercel: 'deploy/vercel',
  opennext: 'get-started/from-opennext',
  cache_components: 'deploy/cache-components',
  debug: 'resources/troubleshooting',
  new_app: 'get-started/quick-start',
} as const satisfies Record<AgentGoal, DocsSlug>;

/** What a reader can do once the diagnosis is back, the smallest step first. */
export const DECIDE_OPTIONS = [
  { id: 'copy', slug: 'get-started/existing-app' },
  { id: 'vercel', slug: 'deploy/vercel' },
  { id: 'deploy', slug: 'deploy/cloudflare' },
  { id: 'compare', slug: 'resources/comparison' },
] as const satisfies readonly Destination<string>[];
export type DecideOption = (typeof DECIDE_OPTIONS)[number]['id'];

export const REASONS = [
  { id: 'build', slug: 'concepts/how-it-works' },
  { id: 'cache', slug: 'deploy/cache-components' },
  { id: 'account', slug: 'deploy/cloudflare' },
  { id: 'leave', slug: 'get-started/existing-app', hash: 'remove-upwind' },
] as const satisfies readonly Destination<string>[];
export type Reason = (typeof REASONS)[number]['id'];

/** The commands, in the order they are run. Each is a heading of the CLI's reference. */
export const COMMANDS = ['dev', 'build', 'preview', 'deploy'] as const;
export type Command = (typeof COMMANDS)[number];

/** What an application may be made of, each with the page that says how it is served. */
export const SERVED = [
  { id: 'app_router', slug: 'concepts/nextjs-support' },
  { id: 'pages_router', slug: 'concepts/nextjs-support' },
  { id: 'cache_components', slug: 'concepts/caching' },
  { id: 'images', slug: 'concepts/nextjs-support' },
  { id: 'proxy', slug: 'concepts/requests' },
  { id: 'og', slug: 'concepts/nextjs-support' },
  { id: 'static_export', slug: 'develop/static-export' },
  { id: 'websockets', slug: 'develop/websockets' },
  { id: 'scheduled', slug: 'storage/scheduled-work' },
  { id: 'database', slug: 'storage/database' },
  { id: 'kv', slug: 'storage/kv' },
  { id: 'blob', slug: 'storage/blob' },
  { id: 'auth', slug: 'storage/auth' },
  { id: 'rust', slug: 'develop/rust' },
  { id: 'go', slug: 'develop/go' },
] as const satisfies readonly Destination<string>[];
export type Served = (typeof SERVED)[number]['id'];

/** The footer's lists of pages: the ones a reader, a search engine or an agent most often wants. */
export const FOOTER_GROUPS = [
  {
    id: 'start',
    pages: [
      'get-started/quick-start',
      'get-started/existing-app',
      'get-started/from-opennext',
      'get-started/agents',
      'resources/comparison',
    ],
  },
  {
    id: 'deploy',
    pages: [
      'deploy/cloudflare',
      'deploy/vercel',
      'deploy/node',
      'deploy/cache-components',
      'deploy/preview',
    ],
  },
  {
    id: 'reference',
    pages: [
      'reference/cli',
      'reference/configuration',
      'concepts/nextjs-support',
      'concepts/how-it-works',
      'resources/troubleshooting',
    ],
  },
  {
    id: 'project',
    pages: [
      'resources/release-status',
      'resources/examples',
      'resources/faq',
      'resources/contributing',
    ],
  },
] as const satisfies readonly { readonly id: string; readonly pages: readonly DocsSlug[] }[];
export type FooterGroup = (typeof FOOTER_GROUPS)[number]['id'];
