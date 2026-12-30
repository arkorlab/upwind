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
  try_app: 'get-started/existing-app',
  check_app: 'get-started/existing-app',
  keep_vercel: 'deploy/vercel',
  opennext: 'get-started/from-opennext',
  cache_components: 'deploy/cache-components',
  debug: 'resources/troubleshooting',
  new_app: 'get-started/quick-start',
} as const satisfies Record<AgentGoal, DocsSlug>;

/** Why Upwind, for a reader who knows the other ways to do this: each a claim and where it is shown. */
export const REASONS = [
  { id: 'build', slug: 'concepts/how-it-works' },
  { id: 'cache', slug: 'deploy/cache-components' },
  { id: 'price', slug: 'resources/comparison', hash: 'from-vercel-to-cloudflare' },
  { id: 'leave', slug: 'get-started/existing-app', hash: 'remove-upwind' },
] as const satisfies readonly Destination<string>[];
export type Reason = (typeof REASONS)[number]['id'];

/**
 * What was measured on all three, as the table `resources/comparison` opens with has it: the tools in
 * its order, and each row's figures with the heading of that page that says how they were come by.
 */
export const PROOF_TOOLS = ['Upwind', 'OpenNext', 'vinext'] as const;
export const PROOF_ROWS = [
  { id: 'tests', hash: 'nextjss-own-tests', figures: ['0', '1,109', '1,147'] },
  { id: 'cache', hash: 'cache-components', figures: ['4 / 4', '3 / 4', '3 / 4'] },
  { id: 'build', hash: 'build-time-and-upload-size', figures: ['2.9', '9.0', '4.4'] },
] as const satisfies readonly {
  readonly id: string;
  readonly hash: string;
  readonly figures: readonly string[];
}[];
export type ProofRow = (typeof PROOF_ROWS)[number]['id'];
/** How many cases of the first row Upwind passed, from the same page: 0 failures of how many. */
export const PROOF_PASSED = '4,786';
/** The page that reports them, and what was measured: its versions and its days. */
export const PROOF_REPORT = 'resources/comparison' satisfies DocsSlug;
export const PROOF_SUBJECT = {
  versions: 'Next.js 16.5.3, Upwind 0.9.0, @opennextjs/cloudflare 1.21.2, vinext 1.4.9',
  dates: '2026-12-25 / 2026-12-26',
} as const;

/** The commands, in the order they are run. Each is a heading of the CLI's reference. */
export const COMMANDS = ['dev', 'build', 'preview', 'deploy'] as const;
export type Command = (typeof COMMANDS)[number];

/** What an application may be made of, by kind, each with the page that says how it is served. */
export const SERVED_GROUPS = [
  {
    id: 'next',
    items: [
      { id: 'app_router', slug: 'concepts/nextjs-support' },
      { id: 'pages_router', slug: 'concepts/nextjs-support' },
      { id: 'cache_components', slug: 'concepts/caching' },
      { id: 'images', slug: 'concepts/nextjs-support' },
      { id: 'proxy', slug: 'concepts/requests' },
      { id: 'og', slug: 'concepts/nextjs-support' },
      { id: 'static_export', slug: 'develop/static-export' },
    ],
  },
  {
    id: 'platform',
    items: [
      { id: 'database', slug: 'storage/database' },
      { id: 'postgres', slug: 'storage/external-databases', hash: 'postgresql' },
      { id: 'kv', slug: 'storage/kv' },
      { id: 'blob', slug: 'storage/blob' },
      { id: 'scheduled', slug: 'storage/scheduled-work' },
      { id: 'websockets', slug: 'develop/websockets' },
      { id: 'auth', slug: 'storage/auth' },
    ],
  },
  {
    id: 'languages',
    items: [
      { id: 'rust', slug: 'develop/rust' },
      { id: 'go', slug: 'develop/go' },
    ],
  },
] as const satisfies readonly {
  readonly id: string;
  readonly items: readonly Destination<string>[];
}[];
export type ServedGroup = (typeof SERVED_GROUPS)[number]['id'];
export type Served = (typeof SERVED_GROUPS)[number]['items'][number]['id'];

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
      'deploy/hosting-providers',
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
