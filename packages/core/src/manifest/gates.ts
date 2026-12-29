import { isPagesDataRequestPath } from '../bundle/pages-data.ts';
import { routerDataHeaders } from '../request/headers.ts';
import { isPagePath, readingsOfPath } from './built-names.ts';
import { propsPageAt } from './data-pages.ts';
import {
  isReserved,
  nextNamespacePattern,
  pathIsReserved,
  routedDynamicRouteFor,
} from './dynamic.ts';
import { findStaticFile } from './manifest.ts';
import { exactRouteKey, isOwnPage, matchedAlike, pageKeyOf } from './page-keys.ts';
import type { ProjectManifest, ReservedRoute, StaticFileEntry } from './schema.ts';
import { spellsPrefixOf } from './spelled-prefix.ts';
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
 * their own order, matched as the router matches them (`routeFlagsOf`), each that lands on a gated
 * route naming it (`DynamicRoute.gated`). No router of a build that declares a gate reads a
 * Pages Router data URL as the page it names: Next.js has one do so only for a build with a
 * middleware (`shouldNormalizeNextData`), which declares none (`gateIssues`).
 *
 * That holds of a path the router can read in one way. Where it can be read in more, which page it is
 * of is the Function's to say — which knows its routes, and whose reading is that of the version it
 * was built with — so every gated route a reading of it finds is counted (`gatedRoutesOf`): one is
 * the route whose gate is asked, whatever the Function then makes of the path, and of two neither
 * gate would answer for the other (`UndecidedGate`).
 *
 * A file the build ships is no route's, and what is asked for it as a file is answered before a gate
 * is looked for (`hostedFirst`). What gets here at a file's path is what the edge answers with no
 * file — a `POST`, a request for another deployment's — and the Function has most files' paths from no
 * one: it routes one as any other path, which a gated catch-all then takes. So a file's path is asked
 * of the gate its dynamic route has.
 *
 * The image optimizer's paths are no exception. What the edge answers there itself is answered
 * before a gate is looked for (`hostedFirst`, by `classifyImageRequest`), so a request that gets
 * here is the Function's to answer: of a method the edge has no optimizer for, say. Which names the
 * Function's router resolves as the optimizer's is the Function's own build's to say, and one built
 * before it knew a spelling finds a route for it. So the gate is the route's, as at any other path;
 * a Function that does know the spelling refuses the request itself, once the gate has passed it.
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

/**
 * What `gateFor` says of a request that may be of one of several gated routes. A gate says who may
 * have the route it is told of, and the Function might render another: a host answers the request
 * itself, with nothing of the application's.
 */
export interface UndecidedGate {
  /** The gated routes the request may be of. */
  readonly undecided: readonly string[];
}

const NO_RULES: readonly ReservedRoute[] = [];
const NO_ROUTES: ReadonlySet<string> = new Set();

/**
 * The status an entry says where the file is served at the path of a rewrite to it
 * (`edgeServedRewrites`). A file's own entry says none, and an error document's says its error's.
 */
const REWRITTEN_STATUS = 200;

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
 * The key of the page a pathname is found as: a route with a shell first, and then a pathname with
 * none (`isExactPathname`) — each as a route is (`pageKeyOf`), so that a page of its own the path also
 * spells wins as it does there.
 */
function exactKeyOf(manifest: ProjectManifest, pathname: string): string | undefined {
  const { exactPathnames } = manifest;
  return (
    exactRouteKey(manifest, pathname) ??
    (exactPathnames === undefined ? undefined : pageKeyOf(exactPathnames, pathname, manifest))
  );
}

/**
 * The gated route of the page a pathname is found as (`exactKeyOf`): `undefined` for a pathname that
 * is found as none, and for a page of a route with no gate.
 */
export function gatedPageAt(manifest: ProjectManifest, pathname: string): string | undefined {
  const key = exactKeyOf(manifest, pathname);
  return key === undefined ? undefined : gatedOf(manifest, key);
}

/**
 * Whether the page `key` a pathname is found as (`exactKeyOf`) is all it can be read as, by the
 * deployment's router whichever version of the runtime hands it its names. It is where the path is
 * the page's name as it is: a build that might serve that as another gated route is refused
 * (`gatedEitherWay`). It is where the page is one of its own and the path writes it as a URL does,
 * with a slash after it or none (`isPagePath`), and where the page is a member and the path escapes
 * nothing but values of its route's (`matchedAlike`). Any other escape is one that some version reads
 * and another does not.
 */
function namesPage(manifest: ProjectManifest, pathname: string, key: string): boolean {
  return (
    key === pathname ||
    (isOwnPage(manifest, key)
      ? isPagePath(pathname, key) || isPagePath(pathname, `${key}/`)
      : matchedAlike(manifest, pathname, key))
  );
}

/**
 * The gated routes of every name the router may read a pathname as (`readingsOfPath`). A gated route's
 * own name is one, in brackets (`/reports/[id]`): the router is handed it for its dynamic routes to
 * land on, and a request that names it was rendered as the route's, where the build had closed the
 * route (`dynamicParams = false`) and no dynamic route found the request.
 */
function gatedNamesOf(manifest: ProjectManifest, pathname: string): (string | undefined)[] {
  return readingsOfPath(pathname)
    .filter((name) => name === pathname || spellsPrefixOf(manifest.spelledPrefix, pathname, name))
    .map((name) => gatedOf(manifest, name));
}

/**
 * The file of the deployment's own build a pathname names, as the edge finds one (`findStaticFile`).
 * One kept from the deployment before is no name of this deployment's.
 */
function ownFileAt(manifest: ProjectManifest, pathname: string): StaticFileEntry | undefined {
  const file = findStaticFile(manifest, pathname);
  return file?.deploymentId === undefined || file.deploymentId === manifest.deployment.dplId
    ? file
    : undefined;
}

/**
 * The page whose props the edge answers a request for from storage (`pagesDataRequest`): one at the
 * manifest's `pagesDataPrefix` whose page holds the props the build wrote (`RouteEntry.pagesData`).
 * Any other request at a data URL — of an App Router page among them — is no request for those.
 */
function propsPageOf(manifest: ProjectManifest, url: URL, headers: Headers): string | undefined {
  const page = propsPageAt(manifest, url.pathname);
  if (page === undefined) return undefined;
  const entry = Object.hasOwn(manifest.routes, page) ? manifest.routes[page] : undefined;
  if (entry?.pagesData !== undefined) return page;
  const exact = findStaticPage(manifest, page);
  if (exact?.staticPagePrivacy === PAGES_FALLBACK_PRIVACY && exact.dataPathname === url.pathname)
    return page;
  const pageUrl = new URL(url.href);
  pageUrl.pathname = page;
  return findPagesFallback(manifest, pageUrl, headers)?.dataPathname === url.pathname
    ? page
    : undefined;
}

/** The gated route of the page whose props a request asks for (`propsPageOf`), found as the page is. */
function propsRouteOf(
  manifest: ProjectManifest,
  page: string,
  url: URL,
  headers: Headers,
): string | undefined {
  const key = exactKeyOf(manifest, page);
  if (key !== undefined) {
    return gatedOf(manifest, key);
  }
  if (ownFileAt(manifest, page) !== undefined) {
    return undefined;
  }
  const pageUrl = new URL(url.href);
  pageUrl.pathname = page;
  return routedDynamicRouteFor(manifest, pageUrl, headers)?.gated;
}

/** Each manifest's rules as its router has them (`routerRules`), by its reserved routes. */
const routerRulesOf = new WeakMap<readonly ReservedRoute[], ReservedRoute[]>();

/**
 * The rules of `next.config` a manifest reserves its dynamic routes from, as the router has them:
 * without the edge's own reservation of Next.js's namespace under a base path
 * (`nextNamespacePattern`), which keeps the edge from handing out a class's shell there. The router
 * routes `<basePath>/_next/…` to a catch-all as it does any other path.
 */
function routerRules(manifest: ProjectManifest): ReservedRoute[] {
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
 * The gated route the router's dynamic routes land a request on, where no rule claims it ahead of
 * them. A trailing slash is admitted to a dynamic route whatever the application keeps its pages
 * behind, as `functionFor` admits it: a redirect that would take it off is a rule ahead of the
 * filesystem, asked first.
 */
function landedRouteOf(manifest: ProjectManifest, url: URL, headers: Headers): string | undefined {
  const { localeRouting, routesAsWritten } = manifest;
  const rules = { localeRouting, reservedRoutes: routerRules(manifest), routesAsWritten };
  return pathIsReserved(rules, url, headers, false)
    ? undefined
    : routedDynamicRouteFor(manifest, url, headers)?.gated;
}

/** The routes of `found`, each once. */
function routesIn(found: readonly (string | undefined)[]): ReadonlySet<string> {
  return new Set(found.filter((route) => route !== undefined));
}

/**
 * The gated routes a request may be answered with the page of (above). A request is judged with
 * the `x-nextjs-data` the deployment's router judges it with (`routerDataHeaders`): at a Pages
 * Router data URL the one Next.js puts on it itself, as the edge judges one; and at any other none,
 * whatever the client sent — a rule that held for the client's own would claim no request the
 * router routes, and the gated page it seemed to claim was served with no gate asked. The edge
 * hands such a request on, as it does any that carries the header (`classifyRequest`).
 *
 * At the path of a rewrite to a file, the router lands the request on the file's own path, which the
 * manifest does not say, and which a Function that was not handed the file's name takes to a dynamic
 * route: any that is gated may be it.
 */
function gatedRoutesOf(manifest: ProjectManifest, url: URL, headers: Headers): ReadonlySet<string> {
  const { pathname } = url;
  const routed = routerDataHeaders(headers, isPagesDataRequestPath(basePathOf(manifest), pathname));
  if (isReserved(manifest, url, routed, true)) {
    return NO_ROUTES;
  }
  const file = ownFileAt(manifest, pathname);
  const page = propsPageOf(manifest, url, routed);
  if (page !== undefined) {
    return routesIn([
      propsRouteOf(manifest, page, url, routed),
      file === undefined ? undefined : landedRouteOf(manifest, url, routed),
    ]);
  }
  const key = file === undefined ? exactKeyOf(manifest, pathname) : undefined;
  if (key !== undefined && namesPage(manifest, pathname, key)) {
    return routesIn([gatedOf(manifest, key)]);
  }
  const landed =
    file?.status === REWRITTEN_STATUS
      ? (manifest.dynamicRoutes ?? []).map((route) => route.gated)
      : [landedRouteOf(manifest, url, routed)];
  return routesIn([...gatedNamesOf(manifest, pathname), ...landed]);
}

/**
 * The gate a request is asked of first (above), or `undefined` for none — whatever the request's
 * method: the application's Function renders a gated route for a `POST` as for a `GET`, so a host
 * asks the gate before it hands on a request of any method. Asked of a request the host does not
 * answer itself: an image it optimizes has been answered by then. `UndecidedGate` where no one gate
 * answers for the request, which goes to no Function then.
 */
export function gateFor(
  manifest: ProjectManifest,
  url: URL,
  headers: Headers,
): RouteGate | UndecidedGate | undefined {
  const { gates } = manifest;
  if (gates === undefined) {
    return undefined;
  }
  const routes = [...gatedRoutesOf(manifest, url, headers)];
  if (routes.length > 1) {
    return { undecided: routes };
  }
  const [route] = routes;
  const name = route !== undefined && Object.hasOwn(gates, route) ? gates[route] : undefined;
  return route === undefined || name === undefined ? undefined : { route, name };
}
