import type { Locale } from '@/i18n/locales.ts';

import type { DocsSlug } from './nav.ts';
import type { DocsPage } from './types.ts';

/**
 * Every page of the documentation, by slug, each a module of its own.
 *
 * A page is imported when it is needed rather than all of them at once: the page route loads the one
 * it renders (and the sidebar the rest, at build time, for their titles), and each compiled page is a
 * chunk of its own. The imports are written out because a bundler can only follow an import it can
 * read — a path assembled at run time is a path it cannot compile ahead.
 *
 * A new page needs both languages under `src/content/docs/`, a line here, and its slug in `nav.ts`. The type
 * holds this list to `nav.ts`'s: a slug missing here, or here and not there, fails the type check.
 * `scripts/docs/check.mjs` fails when a file is in neither.
 */
type LoadPage = () => Promise<{ readonly default: DocsPage }>;

const PAGES: Record<DocsSlug, Record<Locale, LoadPage>> = {
  '': {
    en: async () => import('@/content/docs/index.md'),
    ja: async () => import('@/content/docs/ja/index.md'),
  },
  'get-started/what-is-upwind': {
    en: async () => import('@/content/docs/get-started/what-is-upwind.md'),
    ja: async () => import('@/content/docs/ja/get-started/what-is-upwind.md'),
  },
  'get-started/quick-start': {
    en: async () => import('@/content/docs/get-started/quick-start.md'),
    ja: async () => import('@/content/docs/ja/get-started/quick-start.md'),
  },
  'get-started/existing-app': {
    en: async () => import('@/content/docs/get-started/existing-app.md'),
    ja: async () => import('@/content/docs/ja/get-started/existing-app.md'),
  },
  'get-started/client-projects': {
    en: async () => import('@/content/docs/get-started/client-projects.md'),
    ja: async () => import('@/content/docs/ja/get-started/client-projects.md'),
  },
  'get-started/from-opennext': {
    en: async () => import('@/content/docs/get-started/from-opennext.md'),
    ja: async () => import('@/content/docs/ja/get-started/from-opennext.md'),
  },
  'get-started/from-vinext': {
    en: async () => import('@/content/docs/get-started/from-vinext.md'),
    ja: async () => import('@/content/docs/ja/get-started/from-vinext.md'),
  },
  'get-started/agents': {
    en: async () => import('@/content/docs/get-started/agents.md'),
    ja: async () => import('@/content/docs/ja/get-started/agents.md'),
  },
  'concepts/how-it-works': {
    en: async () => import('@/content/docs/concepts/how-it-works.md'),
    ja: async () => import('@/content/docs/ja/concepts/how-it-works.md'),
  },
  'concepts/build-output': {
    en: async () => import('@/content/docs/concepts/build-output.md'),
    ja: async () => import('@/content/docs/ja/concepts/build-output.md'),
  },
  'concepts/requests': {
    en: async () => import('@/content/docs/concepts/requests.md'),
    ja: async () => import('@/content/docs/ja/concepts/requests.md'),
  },
  'concepts/caching': {
    en: async () => import('@/content/docs/concepts/caching.md'),
    ja: async () => import('@/content/docs/ja/concepts/caching.md'),
  },
  'concepts/front-door': {
    en: async () => import('@/content/docs/concepts/front-door.md'),
    ja: async () => import('@/content/docs/ja/concepts/front-door.md'),
  },
  'concepts/nextjs-support': {
    en: async () => import('@/content/docs/concepts/nextjs-support.md'),
    ja: async () => import('@/content/docs/ja/concepts/nextjs-support.md'),
  },
  'develop/dev-server': {
    en: async () => import('@/content/docs/develop/dev-server.md'),
    ja: async () => import('@/content/docs/ja/develop/dev-server.md'),
  },
  'develop/configuration': {
    en: async () => import('@/content/docs/develop/configuration.md'),
    ja: async () => import('@/content/docs/ja/develop/configuration.md'),
  },
  'develop/environment-variables': {
    en: async () => import('@/content/docs/develop/environment-variables.md'),
    ja: async () => import('@/content/docs/ja/develop/environment-variables.md'),
  },
  'develop/runtimes': {
    en: async () => import('@/content/docs/develop/runtimes.md'),
    ja: async () => import('@/content/docs/ja/develop/runtimes.md'),
  },
  'develop/npm-packages': {
    en: async () => import('@/content/docs/develop/npm-packages.md'),
    ja: async () => import('@/content/docs/ja/develop/npm-packages.md'),
  },
  'develop/websockets': {
    en: async () => import('@/content/docs/develop/websockets.md'),
    ja: async () => import('@/content/docs/ja/develop/websockets.md'),
  },
  'develop/rust': {
    en: async () => import('@/content/docs/develop/rust.md'),
    ja: async () => import('@/content/docs/ja/develop/rust.md'),
  },
  'develop/go': {
    en: async () => import('@/content/docs/develop/go.md'),
    ja: async () => import('@/content/docs/ja/develop/go.md'),
  },
  'develop/go-proxy': {
    en: async () => import('@/content/docs/develop/go-proxy.md'),
    ja: async () => import('@/content/docs/ja/develop/go-proxy.md'),
  },
  'develop/route-gates': {
    en: async () => import('@/content/docs/develop/route-gates.md'),
    ja: async () => import('@/content/docs/ja/develop/route-gates.md'),
  },
  'develop/large-apps': {
    en: async () => import('@/content/docs/develop/large-apps.md'),
    ja: async () => import('@/content/docs/ja/develop/large-apps.md'),
  },
  'develop/build-performance': {
    en: async () => import('@/content/docs/develop/build-performance.md'),
    ja: async () => import('@/content/docs/ja/develop/build-performance.md'),
  },
  'develop/static-export': {
    en: async () => import('@/content/docs/develop/static-export.md'),
    ja: async () => import('@/content/docs/ja/develop/static-export.md'),
  },
  'develop/observability': {
    en: async () => import('@/content/docs/develop/observability.md'),
    ja: async () => import('@/content/docs/ja/develop/observability.md'),
  },
  'storage/overview': {
    en: async () => import('@/content/docs/storage/overview.md'),
    ja: async () => import('@/content/docs/ja/storage/overview.md'),
  },
  'storage/database': {
    en: async () => import('@/content/docs/storage/database.md'),
    ja: async () => import('@/content/docs/ja/storage/database.md'),
  },
  'storage/external-databases': {
    en: async () => import('@/content/docs/storage/external-databases.md'),
    ja: async () => import('@/content/docs/ja/storage/external-databases.md'),
  },
  'storage/kv': {
    en: async () => import('@/content/docs/storage/kv.md'),
    ja: async () => import('@/content/docs/ja/storage/kv.md'),
  },
  'storage/blob': {
    en: async () => import('@/content/docs/storage/blob.md'),
    ja: async () => import('@/content/docs/ja/storage/blob.md'),
  },
  'storage/durable-objects': {
    en: async () => import('@/content/docs/storage/durable-objects.md'),
    ja: async () => import('@/content/docs/ja/storage/durable-objects.md'),
  },
  'storage/containers': {
    en: async () => import('@/content/docs/storage/containers.md'),
    ja: async () => import('@/content/docs/ja/storage/containers.md'),
  },
  'storage/ai': {
    en: async () => import('@/content/docs/storage/ai.md'),
    ja: async () => import('@/content/docs/ja/storage/ai.md'),
  },
  'storage/workflow-sdk': {
    en: async () => import('@/content/docs/storage/workflow-sdk.md'),
    ja: async () => import('@/content/docs/ja/storage/workflow-sdk.md'),
  },
  'storage/workflows': {
    en: async () => import('@/content/docs/storage/workflows.md'),
    ja: async () => import('@/content/docs/ja/storage/workflows.md'),
  },
  'storage/services': {
    en: async () => import('@/content/docs/storage/services.md'),
    ja: async () => import('@/content/docs/ja/storage/services.md'),
  },
  'storage/scheduled-work': {
    en: async () => import('@/content/docs/storage/scheduled-work.md'),
    ja: async () => import('@/content/docs/ja/storage/scheduled-work.md'),
  },
  'storage/auth': {
    en: async () => import('@/content/docs/storage/auth.md'),
    ja: async () => import('@/content/docs/ja/storage/auth.md'),
  },
  'deploy/cloudflare': {
    en: async () => import('@/content/docs/deploy/cloudflare.md'),
    ja: async () => import('@/content/docs/ja/deploy/cloudflare.md'),
  },
  'deploy/preview': {
    en: async () => import('@/content/docs/deploy/preview.md'),
    ja: async () => import('@/content/docs/ja/deploy/preview.md'),
  },
  'deploy/cache-components': {
    en: async () => import('@/content/docs/deploy/cache-components.md'),
    ja: async () => import('@/content/docs/ja/deploy/cache-components.md'),
  },
  'deploy/deployments': {
    en: async () => import('@/content/docs/deploy/deployments.md'),
    ja: async () => import('@/content/docs/ja/deploy/deployments.md'),
  },
  'deploy/node': {
    en: async () => import('@/content/docs/deploy/node.md'),
    ja: async () => import('@/content/docs/ja/deploy/node.md'),
  },
  'deploy/vercel': {
    en: async () => import('@/content/docs/deploy/vercel.md'),
    ja: async () => import('@/content/docs/ja/deploy/vercel.md'),
  },
  'deploy/hosting-providers': {
    en: async () => import('@/content/docs/deploy/hosting-providers.md'),
    ja: async () => import('@/content/docs/ja/deploy/hosting-providers.md'),
  },
  'deploy/other-hosts': {
    en: async () => import('@/content/docs/deploy/other-hosts.md'),
    ja: async () => import('@/content/docs/ja/deploy/other-hosts.md'),
  },
  'deploy/ci': {
    en: async () => import('@/content/docs/deploy/ci.md'),
    ja: async () => import('@/content/docs/ja/deploy/ci.md'),
  },
  'reference/cli': {
    en: async () => import('@/content/docs/reference/cli.md'),
    ja: async () => import('@/content/docs/ja/reference/cli.md'),
  },
  'reference/create-upwind': {
    en: async () => import('@/content/docs/reference/create-upwind.md'),
    ja: async () => import('@/content/docs/ja/reference/create-upwind.md'),
  },
  'reference/configuration': {
    en: async () => import('@/content/docs/reference/configuration.md'),
    ja: async () => import('@/content/docs/ja/reference/configuration.md'),
  },
  'reference/sdk': {
    en: async () => import('@/content/docs/reference/sdk.md'),
    ja: async () => import('@/content/docs/ja/reference/sdk.md'),
  },
  'reference/auth': {
    en: async () => import('@/content/docs/reference/auth.md'),
    ja: async () => import('@/content/docs/ja/reference/auth.md'),
  },
  'reference/adapter': {
    en: async () => import('@/content/docs/reference/adapter.md'),
    ja: async () => import('@/content/docs/ja/reference/adapter.md'),
  },
  'reference/environment-variables': {
    en: async () => import('@/content/docs/reference/environment-variables.md'),
    ja: async () => import('@/content/docs/ja/reference/environment-variables.md'),
  },
  'reference/protocol': {
    en: async () => import('@/content/docs/reference/protocol.md'),
    ja: async () => import('@/content/docs/ja/reference/protocol.md'),
  },
  'reference/packages': {
    en: async () => import('@/content/docs/reference/packages.md'),
    ja: async () => import('@/content/docs/ja/reference/packages.md'),
  },
  'resources/comparison': {
    en: async () => import('@/content/docs/resources/comparison.md'),
    ja: async () => import('@/content/docs/ja/resources/comparison.md'),
  },
  'resources/release-status': {
    en: async () => import('@/content/docs/resources/release-status.md'),
    ja: async () => import('@/content/docs/ja/resources/release-status.md'),
  },
  'resources/examples': {
    en: async () => import('@/content/docs/resources/examples.md'),
    ja: async () => import('@/content/docs/ja/resources/examples.md'),
  },
  'resources/troubleshooting': {
    en: async () => import('@/content/docs/resources/troubleshooting.md'),
    ja: async () => import('@/content/docs/ja/resources/troubleshooting.md'),
  },
  'resources/faq': {
    en: async () => import('@/content/docs/resources/faq.md'),
    ja: async () => import('@/content/docs/ja/resources/faq.md'),
  },
  'resources/contributing': {
    en: async () => import('@/content/docs/resources/contributing.md'),
    ja: async () => import('@/content/docs/ja/resources/contributing.md'),
  },
};

export function docsSlugs(): readonly string[] {
  return Object.keys(PAGES);
}

export function hasDocsPage(slug: string): slug is DocsSlug {
  return Object.hasOwn(PAGES, slug);
}

export async function loadDocsPage(slug: string, locale: Locale): Promise<DocsPage | undefined> {
  return hasDocsPage(slug) ? (await PAGES[slug][locale]()).default : undefined;
}

/** Every page, in the registry's order. Build-time work: the sidebar, the search index, llms-full.txt. */
export async function loadAllDocsPages(locale: Locale): Promise<readonly DocsPage[]> {
  return Promise.all(Object.values(PAGES).map(async (entry) => (await entry[locale]()).default));
}
