import { isPagesDataRequestPath, pageOfPagesData } from '../bundle/pages-data.ts';
import { routerDataHeaders } from '../request/headers.ts';
import {
  isReserved,
  nextNamespacePattern,
  pathIsReserved,
  routedDynamicRouteFor,
} from './dynamic.ts';
import { findRouteEntry } from './manifest.ts';
import { pageKeyOf } from './page-keys.ts';
import { findRouteBody } from './route-bodies.ts';
import type { ProjectManifest, ReservedRoute } from './schema.ts';
import { findStaticPage, findPagesFallback } from './static-pages.ts';
const PAGES_FALLBACK_PRIVACY = 3;

/**
 * Which gate a request is asked of before the edge serves it anything, for a deployment that
 * declares any (`ProjectManifest.gates`): the gate of the route that serves the request.
 *
 * The route is found as the edge finds what it serves a request from — the same tables in the same
 * order (`entryFor`, `pagesDataRequest`) — and, past what the edge serves, as the deployment's
 * router routes the request on: a redirect or a rewrite of `next.config` ahead of the filesystem,
 * which takes the request elsewhere; then a page's props the edge holds; then the page Next.js
 * resolves exactly, a shell's route ahead of a page with none, whichever route either is of
 * (`gatedPathnames`); then, unless a rule claims the request ahead of them, the dynamic routes in
 * their own order, matched without regard to case as the router matches them, each that lands on a
 * gated route naming it (`DynamicRoute.gated`). No router of a build that declares a gate reads a
 * Pages Router data URL as the page it names: Next.js has one do so only for a build with a
 * middleware (`shouldNormalizeNextData`), which declares none (`gateIssues`).
 *
 * The image optimizer's paths are no exception. What the edge answers there itself is answered
 * before a gate is looked for (`hostedFirst`, by `classifyImageRequest`), so a request that gets
 * here is the Function's to answer: of a method the edge has no optimizer for, say. Which names the
 * Function's router resolves as the optimizer's is the Function's own build's to say, and one built
 * before it knew a spelling finds a route for it. So the gate is the route's, as at any other path;
 * a Function that does know the spelling refuses the request itself, once the gate has passed it.
 *
 * Nor is the path of a file the build ships. A read of one the edge answers itself is answered
 * before a gate is looked for (`hostedFirst`), so a request that gets here — a `POST`, a read under
 * the `dpl` of a deployment the manifest holds no build of the file for — is the Function's to
 * answer, whose router finds by name the few files it was built with (`travelsWithFunction`), by
 * the spellings its own build knew, and lands any other on a dynamic route. The gate is that
 * route's; a Function that has the file answers with it once the gate has passed the request.
 *
 * `undefined` for a request a route with no gate serves, and for one nothing the manifest names
 * serves. Nothing the edge holds of a gated route answers either: the routes the edge serves from
 * storage are found by the same tables, in the same order. A rule that claims a request ahead of the
 * filesystem takes it to no gated route: a build whose rewrite may is refused (`rewritesOnto`).
 */

/** A request's gate, and the route it is asked of the request as. */
export interface RouteGate {
  /** The route as the build declared it, which the gate is told the request is of. */
  readonly route: string;
  /** The gate's name, which a host binds the gate under. */
  readonly name: string;
}

/** What the router resolves a pathname to by name, and the gated route that is, if any. */
interface Named {
  readonly gated: string | undefined;
}

const NO_RULES: readonly ReservedRoute[] = [];

/** The gated route a pathname Next.js resolves exactly is of, by its key; none for another's. */
function gatedOf(manifest: ProjectManifest, key: string): string | undefined {
  const gated = manifest.gatedPathnames;
  return gated !== undefined && Object.hasOwn(gated, key) ? gated[key] : undefined;
}

/** The base path the deployment's router reads a request's path under. */
function basePathOf(manifest: ProjectManifest): string {
  return manifest.spelledPrefix?.basePath ?? manifest.pagesDataBasePath ?? '';
}

/**
 * The key of the page Next.js resolves a pathname to exactly, found as the edge finds it: a route
 * with a shell first (`findRouteEntry`), and then a pathname with none (`isExactPathname`) — each
 * as a route is (`pageKeyOf`), so that a page of its own the path also spells wins as it does there.
 */
function exactKeyOf(manifest: ProjectManifest, pathname: string): string | undefined {
  const entry =
    findRouteEntry(manifest, pathname) ??
    findRouteBody(manifest, pathname) ??
    findStaticPage(manifest, pathname);
  if (entry !== undefined) {
    return entry.pathname;
  }
  const exact = manifest.exactPathnames;
  return exact === undefined ? undefined : pageKeyOf(exact, pathname, manifest);
}

/** The page a pathname is answered as by name, of whichever route. */
function namedOf(manifest: ProjectManifest, pathname: string): Named | undefined {
  const key = exactKeyOf(manifest, pathname);
  return key === undefined ? undefined : { gated: gatedOf(manifest, key) };
}

/**
 * The page whose props the edge answers a request for from storage (`pagesDataRequest`): one at the
 * manifest's `pagesDataPrefix` whose page holds the props the build wrote (`RouteEntry.pagesData`).
 * Any other request at a data URL — of an App Router page among them — is no request for those.
 */
function propsPageOf(manifest: ProjectManifest, url: URL, headers: Headers): string | undefined {
  const prefix = manifest.pagesDataPrefix;
  if (prefix === undefined) {
    return undefined;
  }
  const basePath = manifest.pagesDataBasePath ?? '';
  const trailingSlash = manifest.trailingSlash === true;
  const page = pageOfPagesData(prefix, basePath, url.pathname, trailingSlash);
  const entry =
    page !== undefined && Object.hasOwn(manifest.routes, page) ? manifest.routes[page] : undefined;
  if (entry?.pagesData !== undefined) return page;
  if (page === undefined) return undefined;
  const exact = findStaticPage(manifest, page);
  if (exact?.staticPagePrivacy === PAGES_FALLBACK_PRIVACY && exact.dataPathname === url.pathname)
    return page;
  const pageUrl = new URL(url.href);
  pageUrl.pathname = page;
  return findPagesFallback(manifest, pageUrl, headers)?.dataPathname === url.pathname
    ? page
    : undefined;
}

/** Each manifest's rules as its router has them (`routerRules`), by its reserved routes. */
const routerRulesOf = new WeakMap<readonly ReservedRoute[], readonly ReservedRoute[]>();

/**
 * The rules of `next.config` a manifest reserves its dynamic routes from, as the router has them:
 * without the edge's own reservation of Next.js's namespace under a base path
 * (`nextNamespacePattern`), which keeps the edge from handing out a class's shell there. The router
 * routes `<basePath>/_next/…` to a catch-all as it does any other path.
 */
function routerRules(manifest: ProjectManifest): readonly ReservedRoute[] {
  const reserved = manifest.reservedRoutes ?? NO_RULES;
  let rules = routerRulesOf.get(reserved);
  if (rules === undefined) {
    const namespace = nextNamespacePattern(basePathOf(manifest));
    rules = reserved.filter((rule) => rule.sourceRegex !== namespace);
    routerRulesOf.set(reserved, rules);
  }
  return rules;
}

/**
 * The gated route that serves a request (above), or `undefined` for none. A request is judged with
 * the `x-nextjs-data` the deployment's router judges it with (`routerDataHeaders`): at a Pages
 * Router data URL the one Next.js puts on it itself, as the edge judges one; and at any other none,
 * whatever the client sent — a rule that held for the client's own would claim no request the
 * router routes, and the gated page it seemed to claim was served with no gate asked. The edge
 * hands such a request on, as it does any that carries the header (`classifyRequest`). A trailing
 * slash is admitted to a dynamic route whatever the application keeps its pages behind, as
 * `functionFor` admits it: a redirect that would take it off is a rule ahead of the filesystem,
 * asked first.
 */
function gatedRouteOf(manifest: ProjectManifest, url: URL, headers: Headers): string | undefined {
  const dataRequest = isPagesDataRequestPath(basePathOf(manifest), url.pathname);
  const routed = routerDataHeaders(headers, dataRequest);
  if (isReserved(manifest, url, routed, true)) {
    return undefined;
  }
  const props = propsPageOf(manifest, url, routed);
  if (props !== undefined) {
    const named = namedOf(manifest, props);
    if (named !== undefined) return named.gated;
    const pageUrl = new URL(url.href);
    pageUrl.pathname = props;
    return routedDynamicRouteFor(manifest, pageUrl, routed)?.gated;
  }
  const named = namedOf(manifest, url.pathname);
  if (named !== undefined) {
    return named.gated;
  }
  return pathIsReserved(routerRules(manifest), url, routed, false)
    ? undefined
    : routedDynamicRouteFor(manifest, url, routed)?.gated;
}

/**
 * The gate a request is asked of first (above), or `undefined` for none — whatever the request's
 * method: the application's Function renders a gated route for a `POST` as for a `GET`, so a host
 * asks the gate before it hands on a request of any method. Asked of a request the host does not
 * answer itself: an image it optimizes has been answered by then.
 */
export function gateFor(
  manifest: ProjectManifest,
  url: URL,
  headers: Headers,
): RouteGate | undefined {
  const { gates } = manifest;
  if (gates === undefined) {
    return undefined;
  }
  const route = gatedRouteOf(manifest, url, headers);
  const name = route !== undefined && Object.hasOwn(gates, route) ? gates[route] : undefined;
  return route === undefined || name === undefined ? undefined : { route, name };
}
