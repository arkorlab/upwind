import { dynamicRouteFor, isExactPathname, isReserved } from '../manifest/dynamic.ts';
import { gateFor } from '../manifest/gates.ts';
import { findStaticFile } from '../manifest/manifest.ts';
import { findRouteEntry } from '../manifest/page-keys.ts';
import type { DynamicRoute, MiddlewareMatcher, ProjectManifest } from '../manifest/schema.ts';
import { middlewareApplies } from '../paas/middleware.ts';
import { routeFlagsOf } from '../request/compiled-patterns.ts';
import { isInternalPage } from './base-path.ts';
import { pageRoutes } from './page-routes.ts';
import { isPagesDataPathname } from './pages-data.ts';
import type { DeploymentBundle, Entrypoint } from './schema.ts';
import { isTemplate, routerSpellings } from './spelling.ts';

/** A segment of a page the client router shows in place of another (`(.)photo`, `(..)`, `(...)`). */
const INTERCEPTING = /\/\(\.{1,3}\)/u;

/**
 * The routes of the build a request runs the application's code for each time, in its order: the
 * ones `next build` marks `ƒ` in the list it prints. A page with a shell is not one, nor a dynamic
 * route with a member the build rendered, nor a page the Pages Router left as a file. Left out,
 * too, is what nobody asks for by its name: Next.js's own documents for an error, the props of a
 * page (`/_next/data/…`), and a page that intercepts another.
 */
export function onDemandEntrypoints(
  bundle: Pick<DeploymentBundle, 'config' | 'entrypoints' | 'prerenders' | 'staticFiles'>,
): Entrypoint[] {
  const rendered = new Set(bundle.prerenders.map((prerender) => prerender.route));
  const files = new Set(bundle.staticFiles.map((file) => file.pathname));
  return bundle.entrypoints.filter(({ pathname }) => {
    return (
      !rendered.has(pathname) &&
      !files.has(pathname) &&
      !isInternalPage(bundle, pathname) &&
      !isPagesDataPathname(bundle.config.basePath, pathname) &&
      !INTERCEPTING.test(pathname)
    );
  });
}

/**
 * Which on-demand entrypoint a direct request can be credited to. The edge's manifest holds
 * patterns even for routes without shells, but only names the ones with shells. Read the name
 * from the corresponding position in the build's expanded page table, as dynamicRouting does.
 * Never infer a route from the shape of a URL. A rewrite, middleware or gate may answer instead.
 */
export function directOnDemandRoute(
  bundle: DeploymentBundle,
  manifest: ProjectManifest,
  url: URL,
  headers: Headers,
): string | undefined {
  const { pathname } = url;
  const { middleware, dynamicRoutes, reservedRoutes } = manifest;
  if (
    manifest.localeRouting !== undefined ||
    (middleware !== undefined && matchersCover(manifest, middleware.matchers, url)) ||
    gateFor(manifest, url, headers) !== undefined ||
    findRouteEntry(manifest, pathname) !== undefined ||
    findStaticFile(manifest, pathname) !== undefined ||
    // Headers visible to the router may differ from the ones sent to the edge.
    reservedRoutes?.some((rule) => conditional(rule)) === true ||
    isReserved(manifest, url, headers, true)
  ) {
    return undefined;
  }
  const entries = onDemandEntrypoints(bundle);
  if (isExactPathname(manifest, pathname)) {
    return entries.find(
      (entry) =>
        !isTemplate(entry.pathname) && routerSpellings(bundle, entry.pathname).includes(pathname),
    )?.pathname;
  }
  if (dynamicRoutes === undefined || dynamicRoutes.some((rule) => conditional(rule))) {
    return undefined;
  }
  const matched = dynamicRouteFor(manifest, url, headers);
  if (matched === undefined) {
    return undefined;
  }
  const pages = pageRoutes(bundle.routing.dynamicRoutes, bundle.config.basePath);
  const page = pages[dynamicRoutes.indexOf(matched)];
  if (pages.length !== dynamicRoutes.length || page?.sourceRegex !== matched.sourceRegex) {
    return undefined;
  }
  return entries.find((entry) => entry.pathname === page.template)?.pathname;
}

/** Whether a matcher's pattern holds for a path, whatever its conditions. */
function matchersCover(
  manifest: ProjectManifest,
  matchers: readonly MiddlewareMatcher[],
  url: URL,
): boolean {
  const patterns = matchers.map(({ sourceRegex }) => ({ sourceRegex }));
  return middlewareApplies(patterns, routeFlagsOf(manifest), url, new Headers());
}

function conditional(rule: Pick<DynamicRoute, 'has' | 'missing'>): boolean {
  return (rule.has?.length ?? 0) > 0 || (rule.missing?.length ?? 0) > 0;
}
