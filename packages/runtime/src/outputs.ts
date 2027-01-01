import {
  pageOfDataPathname,
  pagesDataPathnameUnder,
  type Prerender,
  queryDependent,
  routeBodyUsesBuildHeaders,
  underBasePath,
} from '@stayingupwind/core/bundle';
import { isWebSocketUpgrade, MIDDLEWARE_PREFETCH_HEADER } from '@stayingupwind/core/request';

import { notFound, rscFromBuild } from './documents.ts';
import { deferredEntryFor, type Entry, entryFor } from './entries.ts';
import { servedOrOtherwise } from './generation-fallback.ts';
import { type GenerationSource, serveFromGeneration, speculative } from './generations.ts';
import { isMetadataOnlyRscRequest } from './incoming.ts';
import { notFoundData } from './pages-not-found.ts';
import { pythonAnswer } from './python-route.ts';
import { rscRepresentation } from './representations.ts';
import {
  answeredAtMiss,
  bypassesPrerender,
  HTTP_OK,
  invokeEntry,
  notFoundResponse,
  resume,
  routeBodyResponse,
  type RoutedInput,
  staticResponse,
  withCacheState,
} from './serve.ts';
import {
  hasGoRuntime,
  findShell,
  generationPathname,
  isClassShell,
  shellsOf,
  type Store,
} from './store.ts';
import { renderedBy, serveGoRoute } from './with-body.ts';

/**
 * The outputs of an entry beside its document, which the Function answers itself: a Pages Router
 * page's data route, an App Router page's payload and its prefetched segments, and a route handler
 * rendered at build. Each is served from the entry's current generation as the document is, from
 * the build's own output while the cache holds none, and by the handler where the build made
 * nothing to keep.
 *
 * A route on Next.js's edge runtime has no generation: it is rendered whole, as its handler
 * renders it, whatever the build wrote for it. What the render itself fetched is kept, in the
 * deployment's data cache, as any other render's is.
 */

const JSON_UTF8_TYPE = 'application/json; charset=utf-8';
const OCTET_STREAM = 'application/octet-stream';
const MATCHED_PATH_HEADER = 'x-nextjs-matched-path';
const NEVER_STORED = 'private, no-cache, no-store, max-age=0, must-revalidate';

/**
 * A client router's prefetch through a middleware, of a page whose props are not static: Next.js
 * renders nothing for it and answers `{}`, marked `x-middleware-skip`, with the page it matched
 * (`server/base-server.ts`); the navigation that follows asks for the props for real. Rendered and
 * answered with the props instead, the prefetch was the navigation's answer as well: the client
 * never asked again, and `getServerSideProps` ran for a link nobody followed.
 */
function prefetchSkipped(page: string): Response {
  return new Response(new TextEncoder().encode('{}'), {
    headers: {
      [MATCHED_PATH_HEADER]: page,
      'x-middleware-skip': '1',
      'cache-control': NEVER_STORED,
    },
  });
}

/**
 * The page a data route answers for, as Next.js names it to the client's router in
 * `x-nextjs-matched-path` (`route-modules/route-module.ts`, `server/base-server.ts`): the page the
 * build defines — `/[...path]` for a member of a dynamic route, not the member — under the locale its
 * route is under, and without the base path. The client reads a member's name back through the base
 * path twice (`getNextPathnameInfo`, then `removeBasePath`, which takes the base path's length off
 * unasked): under `/docs`, the member `/docs/first` came back as `/t`, and the catch-all's query as
 * `["t"]`. A page it is given as a pattern, it resolves from the URL it asked for instead.
 */
function matchedPathOf(store: Store, route: string): string {
  const { buildId, config } = store.manifest;
  return underBasePath(
    config.basePath,
    pageOfDataPathname(buildId, config.basePath, route) ?? route,
  );
}

export interface Resolved {
  readonly route: string;
  readonly pathname: string;
  readonly url: string;
  readonly parameters?: RoutedInput['parameters'];
}

/** The type a prerender's body was recorded with; a route handler's is whatever it answered. */
function recordedContentType(prerender: Prerender): string {
  const value = prerender.initialHeaders?.['content-type'];
  if (value === undefined) {
    return OCTET_STREAM;
  }
  return typeof value === 'string' ? value : (value[0] ?? OCTET_STREAM);
}

/** What a data request is for: the page, the data route's own name, and the URL to render at. */
interface DataTarget {
  readonly page: string;
  readonly data: string;
  readonly url: string;
}

/**
 * The data route a request resolved to, whichever way routing put it.
 *
 * A data URL the build left an output for resolves by its own name. One it did not — an unbuilt
 * member of a route with a fallback — is normalized to its page before the dynamic matchers run,
 * and the page is all the router hands back; the handler has to be told which of the two the
 * client asked for, since the `_next/data` prefix is what Next.js reads the kind of the request
 * from (`route-modules/route-module.ts`) and what makes it answer with props rather than a
 * document.
 */
function dataTargetOf(store: Store, resolved: Resolved): DataTarget {
  const { buildId, config } = store.manifest;
  const page = pageOfDataPathname(buildId, config.basePath, resolved.pathname);
  if (page !== undefined) {
    return { page, data: resolved.pathname, url: resolved.url };
  }
  const at = resolved.url.indexOf('?');
  const search = at === -1 ? '' : resolved.url.slice(at);
  const data = pagesDataPathnameUnder(buildId, config.basePath, resolved.pathname);
  return { page: resolved.pathname, data, url: `${data}${search}` };
}

/**
 * A Pages Router data route: the props of the page's current generation, as the page's own
 * `getStaticProps` returned them. The route resolves to the data template of a page; the page's
 * entry is the one served, under its own pathname.
 *
 * A page whose props come from `getServerSideProps` is the other shape: the build gives its data
 * route an entrypoint of its own, nothing is kept of it, and it renders for every request.
 */
export async function servePagesData(
  input: RoutedInput,
  store: Store,
  resolved: Resolved,
): Promise<Response> {
  const target = dataTargetOf(store, resolved);
  const template = store.prerendersByPathname.get(resolved.route);
  // No prerender: props from `getServerSideProps`, through the route's own entrypoint — and for a
  // middleware's prefetch of them, nothing at all (`prefetchSkipped`).
  if (template === undefined) {
    const own = await entryFor(input, resolved.route);
    if (own === undefined) {
      return notFoundData();
    }
    return input.request.headers.has(MIDDLEWARE_PREFETCH_HEADER)
      ? prefetchSkipped(matchedPathOf(store, resolved.route))
      : invokeEntry(input, own, target.url);
  }
  // A prerendered page's props, an SSG fallback's included, come from its current generation or the
  // build, whatever entrypoint the route has besides: the page's own, where routing normalized an
  // unbuilt data URL to it, would render past the generation every visitor gets.
  const entry = await entryFor(input, template.route);
  if (entry === undefined) {
    return notFoundData();
  }
  const shell = findShell(store, template.route, target.page);
  // A draft or a bypass condition asks the page for the props it would render now: neither the
  // build's output nor a generation of it is an answer (`draft.ts`).
  if (
    entry.kind === 'edge' ||
    bypassesPrerender(store, input.request, template, target.url) ||
    bypassesPrerender(store, input.request, shell, target.url) ||
    // Props that depend on a query the route does not name: the build's data answered one query,
    // not this request's, and no generation stands for it either (`serveFromGeneration`).
    queryDependent(
      store.prerendersByPathname.get(target.page) ?? shell,
      template.route,
      target.page,
    )
  ) {
    return invokeEntry(input, entry, target.url);
  }
  const built = store.prerendersByPathname.get(target.data);
  const source: GenerationSource = {
    route: template.route,
    pathname: target.page,
    url: target.url,
    representation: 'pages-data',
    dataPathname: target.data,
    onMiss: built?.body === undefined ? 'render' : 'build',
  };
  return servedOrOtherwise(input, store, { source, handler: entry.handler }, async (renderLeft) => {
    if (built?.body !== undefined) {
      return withCacheState(
        staticResponse(store, built, JSON_UTF8_TYPE, built.initialStatus ?? HTTP_OK),
        'HIT',
      );
    }
    const answer = await invokeEntry(input, entry, target.url);
    return renderLeft ? answeredAtMiss(answer) : answer;
  });
}

/**
 * Next.js leaves a blocking fallback unclassified even when it classifies built GETs. Only
 * a route with outputs can have such a fallback. serveFromGeneration matches the pattern and
 * checks its header and query dependencies before a read. A built body can answer without
 * a generation, so check its dependencies and bypasses here too.
 */
function reusableRouteBody(
  input: RoutedInput,
  store: Store,
  resolved: Resolved,
  built: Prerender | undefined,
): boolean {
  if ((built?.routeType ?? 'route') !== 'route' || isWebSocketUpgrade(input.request)) return false;
  if (built?.body === undefined) {
    // An unbuilt member can have a distinct HEAD export. Never turn it into a synthetic
    // GET or answer it from one the fallback has already published.
    return (
      input.request.method === 'GET' &&
      input.cache !== undefined &&
      shellsOf(store, resolved.route) !== undefined
    );
  }
  return (
    routeBodyUsesBuildHeaders(built) &&
    !bypassesPrerender(store, input.request, built, resolved.url) &&
    !queryDependent(built, resolved.route, resolved.pathname)
  );
}

/**
 * A static GET handler may have a built response or block on its first render for this path.
 * A handler without either output runs for the request without a cache read.
 */
export async function serveRouteHandler(
  input: RoutedInput,
  store: Store,
  resolved: Resolved,
): Promise<Response> {
  if (hasGoRuntime && store.goRoutes?.has(resolved.route) === true) {
    return serveGoRoute(input, resolved);
  }
  const python = pythonAnswer(input, store, resolved);
  if (python !== undefined) return python;
  const built = store.prerendersByPathname.get(resolved.pathname);
  const reusable = reusableRouteBody(input, store, resolved, built);
  // A record or the build's body can answer even the first request on a cold isolate without
  // evaluating the application's module. Dynamic handlers keep their eager lookup.
  const lookup = reusable ? deferredEntryFor : entryFor;
  const entry = await lookup(input, resolved.route);
  if (entry === undefined) return notFoundResponse();
  if (!reusable || entry.kind === 'edge') return invokeEntry(input, entry, resolved.url);
  const current = await serveFromGeneration(
    input,
    store,
    {
      route: resolved.route,
      pathname: resolved.pathname,
      url: resolved.url,
      representation: 'route-body',
      onMiss: built?.body === undefined ? 'render' : 'build',
    },
    entry.handler,
  );
  if (current !== undefined) return current;
  if (built?.body === undefined) return invokeEntry(input, entry, resolved.url);
  return withCacheState(
    routeBodyResponse(store, built, recordedContentType(built), built.initialStatus ?? HTTP_OK),
    'HIT',
  );
}

/**
 * Where a React Server Components request of a page is answered from: the entry its document is
 * (`serveDocument`), and what to do where the cache holds none.
 *
 * A member the build did not render of a route whose every navigation is static (`ensureStatic`)
 * is rendered once and kept, as its document is: Next.js answers it with a blocking render rather
 * than a dynamic one (`isDynamicRSCRequest`, in the page's handler), and resuming the class's state
 * here answered nothing at all. A member of a route that blocks, of whose class the build made no
 * shell, is kept under the shell its class completes to (`completedShell`); a prefetch of it before
 * anything is kept is answered from the class's own output — which leaves out what its parameters
 * hold up, a root layout that reads one — and the entry is rendered behind that answer, for the
 * requests after it. A request with no prefetch header and no built shell also captures the render
 * first when its generation key is concrete or completes more of the class's parameters: Next.js's
 * static Flight output can then be reused by the client on later visits. An unchanged class key
 * and other prefetch modes keep the native RSC path. Requests already recognized as speculative
 * keep their background render.
 */
function rscSource(
  input: RoutedInput,
  store: Store,
  shell: Prerender | undefined,
  resolved: Resolved,
): GenerationSource {
  const blocking = shell?.ensureStatic === 'navigation' && shell.pathname !== resolved.pathname;
  const unbuilt = shell !== undefined && shell.body === undefined;
  const prefetch = input.request.headers.get(store.manifest.routing.rsc.prefetchHeader);
  const want = {
    representation: rscRepresentation(input.request, store),
    url: resolved.url,
    prefetch: prefetch === '1',
  };
  let pathname = resolved.pathname;
  if (shell !== undefined && !blocking) {
    pathname = generationPathname(shell, resolved.pathname);
  }
  let onMiss: GenerationSource['onMiss'] = 'build';
  if (blocking || (shell?.body !== undefined && pathname !== shell.pathname)) {
    onMiss = 'render';
  } else if (unbuilt && speculative(want)) {
    onMiss = 'behind';
  } else if (
    unbuilt &&
    prefetch === null &&
    (!isClassShell(pathname, shell.route) || pathname !== shell.pathname)
  ) {
    onMiss = 'render';
  }
  // Under the route the build filed the shell under, which its entry is keyed by, as a document is.
  return { route: shell?.route ?? resolved.route, pathname, ...want, onMiss };
}

/**
 * Serve a React Server Components request: resume from the current generation's state for a
 * navigation, serve its static payload for a prefetch, or fall back to the build's state.
 *
 * A regeneration commits the payload and every prefetched segment it produced beside the
 * document. Answering these from the build while documents come from a newer generation is how a
 * client navigation lands on a page assembled out of two of them.
 */
export async function serveRsc(
  input: RoutedInput,
  store: Store,
  asked: Resolved,
): Promise<Response> {
  const rendered = await renderedBy(input, store, asked, deferredEntryFor);
  if (rendered === undefined) {
    return notFound(input, store, new URL(input.request.url));
  }
  const { entry, resolved } = rendered;
  if (entry.kind === 'node') {
    const shell = findShell(store, resolved.route, resolved.pathname);
    // A shared static payload contains page segments this navigation already has. In minimal
    // mode Next.js needs postponed metadata to keep the request tree and render only its head;
    // an empty state selects that dynamic render for an unbuilt PPR member. Concrete prerenders
    // and ensureStatic navigations must keep their static path: Next.js strips their Flight
    // headers even when postponed metadata is supplied (`isDynamicRSCRequest`).
    if (
      store.manifest.config.cacheComponents === true &&
      shell?.renderingMode === 'PARTIALLY_STATIC' &&
      shell.pathname !== resolved.pathname &&
      shell.ensureStatic !== 'navigation' &&
      isMetadataOnlyRscRequest(input.request, store.manifest.routing.rsc.prefetchHeader)
    ) {
      return resume({ input, handler: entry.handler, postponed: '', url: resolved.url });
    }
    const source = rscSource(input, store, shell, resolved);
    return servedOrOtherwise(input, store, { source, handler: entry.handler }, (renderLeft) =>
      rscWithoutGeneration(input, store, { entry, resolved, shell, source }, renderLeft),
    );
  }
  return rscFromBuild(input, store, { entry, resolved });
}

/**
 * A navigation's payload where the entry's generation answered nothing: rendered live for a member
 * the build left to its first request, and otherwise from the build's state. Where its record did
 * not come in time (`renderLeft`), what either renders is a render at a miss, and says so.
 */
async function rscWithoutGeneration(
  input: RoutedInput,
  store: Store,
  asked: {
    readonly entry: Extract<Entry, { readonly kind: 'node' }>;
    readonly resolved: Resolved;
    readonly shell: Prerender | undefined;
    readonly source: GenerationSource;
  },
  renderLeft: boolean,
): Promise<Response> {
  const { entry, resolved, shell, source } = asked;
  // A newly completed class falls back to its original RSC resume state if no captured answer
  // is available. Blocking members still need the live entry: their class's state answers none
  // of the member's Flight. Keep that existing fallback, including literal placeholder URLs.
  const completedClass =
    shell !== undefined &&
    shell.body === undefined &&
    shell.ensureStatic !== 'navigation' &&
    source.pathname !== shell.pathname &&
    isClassShell(source.pathname, shell.route);
  if (completedClass || source.onMiss !== 'render') {
    return rscFromBuild(input, store, { entry, resolved }, renderLeft);
  }
  // A cold member can reject its static render (for example, synchronous time after a
  // parameter resolves). Minimal mode otherwise tries that static render again. An empty
  // postponed state asks Next.js for the live Flight response without claiming a shell to
  // resume; it must not turn a static prefetch or ensureStatic navigation dynamic.
  const answer =
    store.manifest.config.cacheComponents === true &&
    shell?.ensureStatic !== 'navigation' &&
    !speculative(source)
      ? await resume({ input, handler: entry.handler, postponed: '', url: resolved.url })
      : await invokeEntry(input, entry, resolved.url);
  return renderLeft ? answeredAtMiss(answer) : answer;
}
