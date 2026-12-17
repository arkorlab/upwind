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
 * A new page is a file under `src/content/docs/`, a line here, and its slug in `nav.ts`. The type
 * holds this list to `nav.ts`'s: a slug missing here, or here and not there, fails the type check.
 * `scripts/docs/check.mjs` fails when a file is in neither.
 */
const PAGES: Record<DocsSlug, () => Promise<{ readonly default: DocsPage }>> = {
  '': async () => import('@/content/docs/index.md'),
  'get-started/what-is-upwind': async () => import('@/content/docs/get-started/what-is-upwind.md'),
  'get-started/quick-start': async () => import('@/content/docs/get-started/quick-start.md'),
  'get-started/existing-app': async () => import('@/content/docs/get-started/existing-app.md'),
  'get-started/agents': async () => import('@/content/docs/get-started/agents.md'),
  'concepts/how-it-works': async () => import('@/content/docs/concepts/how-it-works.md'),
  'concepts/build-output': async () => import('@/content/docs/concepts/build-output.md'),
  'concepts/requests': async () => import('@/content/docs/concepts/requests.md'),
  'concepts/caching': async () => import('@/content/docs/concepts/caching.md'),
  'concepts/front-door': async () => import('@/content/docs/concepts/front-door.md'),
  'concepts/nextjs-support': async () => import('@/content/docs/concepts/nextjs-support.md'),
  'develop/dev-server': async () => import('@/content/docs/develop/dev-server.md'),
  'develop/configuration': async () => import('@/content/docs/develop/configuration.md'),
  'develop/environment-variables': async () =>
    import('@/content/docs/develop/environment-variables.md'),
  'develop/runtimes': async () => import('@/content/docs/develop/runtimes.md'),
  'develop/websockets': async () => import('@/content/docs/develop/websockets.md'),
  'develop/rust': async () => import('@/content/docs/develop/rust.md'),
  'develop/go': async () => import('@/content/docs/develop/go.md'),
  'develop/go-proxy': async () => import('@/content/docs/develop/go-proxy.md'),
  'develop/route-gates': async () => import('@/content/docs/develop/route-gates.md'),
  'develop/large-apps': async () => import('@/content/docs/develop/large-apps.md'),
  'develop/static-export': async () => import('@/content/docs/develop/static-export.md'),
  'develop/observability': async () => import('@/content/docs/develop/observability.md'),
  'storage/overview': async () => import('@/content/docs/storage/overview.md'),
  'storage/database': async () => import('@/content/docs/storage/database.md'),
  'storage/kv': async () => import('@/content/docs/storage/kv.md'),
  'storage/blob': async () => import('@/content/docs/storage/blob.md'),
  'storage/durable-objects': async () => import('@/content/docs/storage/durable-objects.md'),
  'storage/containers': async () => import('@/content/docs/storage/containers.md'),
  'storage/ai': async () => import('@/content/docs/storage/ai.md'),
  'storage/workflows': async () => import('@/content/docs/storage/workflows.md'),
  'storage/services': async () => import('@/content/docs/storage/services.md'),
  'storage/scheduled-work': async () => import('@/content/docs/storage/scheduled-work.md'),
  'storage/auth': async () => import('@/content/docs/storage/auth.md'),
  'deploy/cloudflare': async () => import('@/content/docs/deploy/cloudflare.md'),
  'deploy/preview': async () => import('@/content/docs/deploy/preview.md'),
  'deploy/deployments': async () => import('@/content/docs/deploy/deployments.md'),
  'deploy/node': async () => import('@/content/docs/deploy/node.md'),
  'deploy/vercel': async () => import('@/content/docs/deploy/vercel.md'),
  'deploy/other-hosts': async () => import('@/content/docs/deploy/other-hosts.md'),
  'deploy/ci': async () => import('@/content/docs/deploy/ci.md'),
  'reference/cli': async () => import('@/content/docs/reference/cli.md'),
  'reference/create-upwind': async () => import('@/content/docs/reference/create-upwind.md'),
  'reference/configuration': async () => import('@/content/docs/reference/configuration.md'),
  'reference/sdk': async () => import('@/content/docs/reference/sdk.md'),
  'reference/auth': async () => import('@/content/docs/reference/auth.md'),
  'reference/adapter': async () => import('@/content/docs/reference/adapter.md'),
  'reference/environment-variables': async () =>
    import('@/content/docs/reference/environment-variables.md'),
  'reference/protocol': async () => import('@/content/docs/reference/protocol.md'),
  'reference/packages': async () => import('@/content/docs/reference/packages.md'),
  'resources/release-status': async () => import('@/content/docs/resources/release-status.md'),
  'resources/examples': async () => import('@/content/docs/resources/examples.md'),
  'resources/troubleshooting': async () => import('@/content/docs/resources/troubleshooting.md'),
  'resources/faq': async () => import('@/content/docs/resources/faq.md'),
  'resources/common-questions': async () => import('@/content/docs/resources/common-questions.md'),
  'resources/contributing': async () => import('@/content/docs/resources/contributing.md'),
};

export function docsSlugs(): readonly string[] {
  return Object.keys(PAGES);
}

export function hasDocsPage(slug: string): slug is DocsSlug {
  return Object.hasOwn(PAGES, slug);
}

export async function loadDocsPage(slug: string): Promise<DocsPage | undefined> {
  return hasDocsPage(slug) ? (await PAGES[slug]()).default : undefined;
}

/** Every page, in the registry's order. Build-time work: the sidebar, the search index, llms-full.txt. */
export async function loadAllDocsPages(): Promise<readonly DocsPage[]> {
  return Promise.all(Object.values(PAGES).map(async (load) => (await load()).default));
}
