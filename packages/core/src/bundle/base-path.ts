import { nextNamespacePattern } from '../manifest/dynamic.ts';
import { nameUnder } from '../manifest/manifest.ts';
import type { ReservedRoute } from '../manifest/schema.ts';
import type { DeploymentBundle } from './schema.ts';

/**
 * The names Next.js keeps for itself, wherever a base path puts them. `next build` writes the base
 * path into every pathname of a build, its own included (`normalizePathnames`), so a name the edge
 * recognizes at the root has to be recognized under the prefix as well.
 */

/**
 * Documents Next.js renders for an error. A request at the pathname of one is answered with an error
 * too, by the status the page is named for, or as any path nothing is at: kept with the pages the
 * edge answers 200, `pages/404` with `getStaticProps` was a soft 404 at `/404`, and wherever a
 * rewrite led there.
 */
const INTERNAL_PAGES: ReadonlySet<string> = new Set([
  '/404',
  '/500',
  '/_error',
  '/_global-error',
  '/_not-found',
]);

/**
 * Whether a pathname of the build names one of Next.js's error documents, under its base path and
 * behind any of its locales.
 */
export function isInternalPage(
  bundle: Pick<DeploymentBundle, 'config'>,
  pathname: string,
): boolean {
  const { basePath, i18n } = bundle.config;
  return INTERNAL_PAGES.has(nameUnder(pathname, basePath, i18n?.locales ?? []) ?? '');
}

/**
 * Next.js's own namespace under the base path, `<basePath>/_next/`, as the dynamic routes are to be
 * kept out of it: at the root the edge leaves `/_next/` to the Function before it looks for a route
 * (`classifyRequest`), and under a prefix nothing did — a document asked for at a file the build did
 * not ship there matched a catch-all class and was answered with its page. Reserved from the
 * dynamic routes alone: a file the build did ship there is still served, ahead of every rule.
 */
export function nextNamespaceRoutes(bundle: DeploymentBundle): ReservedRoute[] {
  const { basePath } = bundle.config;
  return basePath === '' ? [] : [{ sourceRegex: nextNamespacePattern(basePath) }];
}
