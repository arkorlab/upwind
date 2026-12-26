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
  { id: 'plain', slug: 'get-started/existing-app', hash: 'remove-upwind' },
  { id: 'cache', slug: 'deploy/cache-components' },
  { id: 'hosts', slug: 'deploy/node' },
] as const satisfies readonly Destination<string>[];
export type Reason = (typeof REASONS)[number]['id'];

/**
 * What the comparison measured on an app with Cache Components, as `resources/comparison` reports
 * it: the tools in the order of its table, and each check's result for each. `noted` is a pass or a
 * fail that page puts a footnote on, and this page does too.
 */
export const PROOF_TOOLS = ['Upwind', 'OpenNext', 'vinext'] as const;
export const PROOF_CHECKS = [
  { id: 'shell', results: ['pass', 'noted-pass', 'noted-fail'] },
  { id: 'stream', results: ['pass', 'noted-pass', 'pass'] },
  { id: 'cache', results: ['pass', 'noted-pass', 'pass'] },
  { id: 'revalidate', results: ['pass', 'fail', 'pass'] },
] as const satisfies readonly {
  readonly id: string;
  readonly results: readonly ('pass' | 'fail' | 'noted-pass' | 'noted-fail')[];
}[];
export type ProofCheck = (typeof PROOF_CHECKS)[number]['id'];
/** What was compared, and when: the versions and the day of `resources/comparison`. */
export const PROOF_SUBJECT = {
  date: '2026-12-23',
  versions: 'Upwind 0.7.0, @opennextjs/cloudflare 1.21.2, vinext 1.4.9',
  report: 'https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.md',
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
