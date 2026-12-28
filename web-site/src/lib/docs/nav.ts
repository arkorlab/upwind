import type { Locale } from '@/i18n/locales.ts';

/**
 * The documentation's table of contents: which pages there are, in which group, in which order.
 *
 * A page is named by its slug — its path under `src/content/docs/`, without `.md` — and its sidebar
 * label comes from the page itself (`sidebar`, else `title`), so a page is renamed in one place.
 * The order here is also the order of "Previous" and "Next" at the foot of every page, which is why
 * a group reads as a course: the page a reader needs first comes first.
 *
 * `registry.ts` has to know every slug named here, and nothing else: its type is a record of exactly
 * `DocsSlug`, so a slug in one list and not the other fails the type check `next build` runs.
 * `scripts/docs/check.mjs` holds the files under `src/content/docs/`, and every link between pages,
 * to the two lists.
 */

export interface DocsNavGroup {
  readonly id: string;
  readonly title: Record<Locale, string>;
  /** The group's name on the vertical label beside a page's title: two characters or so. */
  readonly label: string;
  readonly pages: readonly string[];
}

const GROUPS = [
  {
    id: 'get-started',
    title: { en: 'Get started', ja: 'はじめに' },
    label: '入門',
    pages: [
      '',
      'get-started/what-is-upwind',
      'get-started/quick-start',
      'get-started/existing-app',
      'get-started/from-opennext',
      'get-started/from-vinext',
      'get-started/agents',
      'get-started/client-projects',
    ],
  },
  {
    id: 'concepts',
    title: { en: 'Concepts', ja: 'コンセプト' },
    label: '仕組み',
    pages: [
      'concepts/how-it-works',
      'concepts/build-output',
      'concepts/requests',
      'concepts/caching',
      'concepts/front-door',
      'concepts/nextjs-support',
    ],
  },
  {
    id: 'develop',
    title: { en: 'Develop', ja: '開発' },
    label: '開発',
    pages: [
      'develop/dev-server',
      'develop/configuration',
      'develop/environment-variables',
      'develop/runtimes',
      'develop/npm-packages',
      'develop/websockets',
      'develop/rust',
      'develop/go',
      'develop/go-proxy',
      'develop/route-gates',
      'develop/large-apps',
      'develop/build-performance',
      'develop/static-export',
      'develop/observability',
    ],
  },
  {
    id: 'storage',
    title: { en: 'Storage and services', ja: 'ストレージとサービス' },
    label: '保存',
    pages: [
      'storage/overview',
      'storage/database',
      'storage/external-databases',
      'storage/kv',
      'storage/blob',
      'storage/auth',
      'storage/scheduled-work',
      'storage/workflow-sdk',
      // From here on, what `upwind deploy` binds but does not run: a host does, or a Worker of its own.
      'storage/durable-objects',
      'storage/containers',
      'storage/ai',
      'storage/workflows',
      'storage/services',
    ],
  },
  {
    id: 'deploy',
    title: { en: 'Deploy', ja: 'デプロイ' },
    label: '公開',
    pages: [
      'deploy/cloudflare',
      'deploy/preview',
      'deploy/cache-components',
      'deploy/deployments',
      'deploy/node',
      'deploy/vercel',
      'deploy/other-hosts',
      'deploy/hosting-providers',
      'deploy/ci',
    ],
  },
  {
    id: 'reference',
    title: { en: 'Reference', ja: 'リファレンス' },
    label: '参照',
    pages: [
      'reference/cli',
      'reference/create-upwind',
      'reference/configuration',
      'reference/sdk',
      'reference/auth',
      'reference/adapter',
      'reference/environment-variables',
      'reference/protocol',
      'reference/packages',
    ],
  },
  {
    id: 'resources',
    title: { en: 'Resources', ja: 'リソース' },
    label: '資料',
    pages: [
      'resources/comparison',
      'resources/release-status',
      'resources/examples',
      'resources/troubleshooting',
      'resources/faq',
      'resources/contributing',
    ],
  },
] as const satisfies readonly DocsNavGroup[];

/** A page's slug: one the table of contents names. */
export type DocsSlug = (typeof GROUPS)[number]['pages'][number];

export const DOCS_NAV: readonly DocsNavGroup[] = GROUPS;

/** Every slug, in reading order: the order of the sidebar, and of "Previous" and "Next". */
export const DOCS_ORDER: readonly string[] = DOCS_NAV.flatMap((group) => group.pages);

export function docsGroupOf(slug: string): DocsNavGroup | undefined {
  return DOCS_NAV.find((group) => group.pages.includes(slug));
}
