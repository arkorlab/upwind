import { isPagesDataPathname } from '@stayingupwind/core/bundle';
import { type ImagesConfig, isImageOptimizerName } from '@stayingupwind/core/images';
import { isPageFile } from '@stayingupwind/core/manifest';
import {
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_ONLY_HEADER,
  pathFromHeaders,
  RESUME_PRERENDER_ESCAPED_HEADER,
  RESUME_PRERENDER_HEADER,
  ROUTED_HEADER,
} from '@stayingupwind/core/paas';
import { isWebSocketUpgrade } from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

import { withheldOf } from './answers.ts';
import { nowMs } from './cache/clock.ts';
import { type RequestContext, requestContextFor } from './cache/context.ts';
import { catchUpWithScope } from './cache/pulls.ts';
import { asksForCapture, handleCapture, keptByNobody } from './capture-invoke.ts';
import { decidedApart, delivered, handedOn } from './delivery.ts';
import { markPage, markStored } from './document-mark.ts';
import {
  blockingMetadataFirst,
  crawlerWantsWholePage,
  documentFromBuild,
  notFound,
  noteWithheld,
  postponedOf,
  renderWhole,
  afterRouting,
  staticFileResponse,
} from './documents.ts';
import { deferredEntryFor, type Entry, entryFor, hasEntry } from './entries.ts';
import { servedOrOtherwise } from './generation-fallback.ts';
import {
  handleDetached,
  handleForeground,
  outcomeOn,
  regenerateMode,
  withBackgroundRegeneration,
} from './generations.ts';
import {
  decodeHandOff,
  handedOver,
  handOffOf,
  handOver,
  requestChanges,
  type Routed,
} from './handoff.ts';
import { openImageCache } from './image-cache.ts';
import { imageCacheInputOf, imageFallback, imageSource, sourceResponse } from './image-fallback.ts';
import {
  edgeJudgedRedirects,
  edgeJudgesHeaderRules,
  edgeRewriteStatusOf,
  hasBody,
  isRscRequest,
  withoutRouteParameterKeys,
} from './incoming.ts';
import { isRead, methodNotAllowed, readsOnly } from './methods.ts';
import { answerMiddlewareOnly, MIDDLEWARE_ENTRY_ID } from './middleware-invoke.ts';
import { type Resolved, servePagesData, serveRouteHandler, serveRsc } from './outputs.ts';
import { documentGenerationSource } from './pages-fallback.ts';
import {
  misdirected,
  misdirectedAhead,
  misdirectedTo,
  ownerOfResolved,
  withoutPlacementHeaders,
} from './placement.ts';
import { pythonUploadLength } from './python-route.ts';
import { DEFAULT_PROXY_BODY_LIMIT, splitBody } from './request-body.ts';
import { routingOf, untraced, withRoutingOf } from './resolve-request.ts';
import { askedOf, resolvedOf } from './resolved.ts';
import { resumeParametersOf, resumeUrlOf } from './route-parameters.ts';
import { withRoutingHeaders, withRoutingHeadersOverProxied } from './routing-headers.ts';
import {
  landedRoute,
  noteLaterHeaderRules,
  parametersDecode,
  redirectedBeforeRouting,
  redirectResponse,
  routedHeaders,
  undecodedResponse,
  withHeaderRulesLeft,
  withRewriteStatus,
} from './routing.ts';
import { carriesResumeState, handleRuntimeResume } from './runtime-resume.ts';
import {
  answeredAtMiss,
  externalRewrite,
  type HandleInput,
  HTTP_NOT_FOUND,
  HTTP_OK,
  initUrlOf,
  INVALIDATIONS_RECORDED_WITHIN_MS,
  resume,
  type RoutedInput,
  withInvalidatedTags,
  withoutBody,
  withWritesLanded,
} from './serve.ts';
import { sourceInput } from './source-input.ts';
import { fileStatusOf } from './status-pages.ts';
import { entrypointKindOf, findShell, getStore, type Store } from './store.ts';
import { foundRoute, unrouted } from './unrouted.ts';
import { renderedBy, serveWithBody } from './with-body.ts';

/**
 * Request handling for a deployment's Function.
 *
 * The ways in, all chosen by the edge:
 * - middleware only: run `proxy.ts` and hand back its raw response, so the edge can apply the
 *   rewrite or cookies before serving a shell it holds itself;
 * - regenerate: the edge served a stale generation, or had none valid to serve, and asks for a
 *   new one — after a resume, in the foreground, or on its own;
 * - resume: the edge served a shell, the build's or a generation's, and wants the rest;
 * - capture: the edge wants a page rendered as a regeneration renders it, and what the render made
 *   handed back rather than the page, with none of it kept here (`capture-invoke.ts`);
 * - everything else: a full request, routed as Next.js would, with a shell streamed ahead of its
 *   resume whenever the build or the cache holds one.
 *
 * A prerendered route is never rendered from scratch for a visitor: its shell and postponed
 * state come from the build or a generation, and rendering only what they left out is both
 * faster and the only path the Workers runtime is known to complete. A route on Next.js's edge
 * runtime is the exception on both counts: its handler renders with nothing postponed, so it is
 * rendered whole, and the cache holds no generation of it.
 */

const HTTP_BAD_REQUEST = 400;
const HTTP_INTERNAL_ERROR = 500;
export type { HandleInput } from './serve.ts';

/** The edge holds the build's shell: return only the resumed part. */
async function handleResume(
  input: RoutedInput,
  store: Store,
  prerenderId: string,
): Promise<Response> {
  const prerender = store.prerendersById.get(prerenderId);
  if (prerender === undefined) {
    return new Response(`unknown prerender ${prerenderId}`, { status: HTTP_NOT_FOUND });
  }
  const entry = await entryFor(input, prerender.route);
  if (entry === undefined) {
    return new Response(`no entrypoint for ${prerender.route}`, { status: HTTP_NOT_FOUND });
  }
  // The edge is told which shells it may serve, and a route that cannot resume one is not among
  // them (`edgeServablePrerenders`): rendering the whole document here would send the client the
  // shell twice, so the platform hears that it asked for something it should not have.
  if (entry.kind === 'edge') {
    return new Response(`${prerender.route} is on the edge runtime and cannot resume a shell`, {
      status: HTTP_INTERNAL_ERROR,
    });
  }
  return resume({
    input,
    handler: entry.handler,
    postponed: postponedOf(store, prerender),
    url: resumeUrlOf(store, prerender.route, input.request),
    params: resumeParametersOf(store, prerender.route, input.request),
  });
}

/**
 * Serve a document: the shell from the cache or the build, then its resume, as one response. A
 * member of a route the build left to the first request for it (`fallback: 'blocking'`, a
 * parameter outside `generateStaticParams`) is rendered once and kept, as Next.js keeps it. A
 * route on the edge runtime has no generation: it is served as the build wrote it, or rendered.
 */

async function serveDocument(input: RoutedInput, store: Store, asked: Resolved): Promise<Response> {
  const rendered = await renderedBy(input, store, asked, deferredEntryFor);
  if (rendered === undefined) {
    return notFound(input, store, new URL(input.request.url));
  }
  // A handler of `pages/api` comes here too, whose answer is none of a page's (`markPage`).
  const answer = await documentOf(input, store, rendered);
  return markPage(store, rendered.resolved.route, answer, input.request);
}

async function documentOf(
  input: RoutedInput,
  store: Store,
  { entry, resolved }: { readonly entry: Entry; readonly resolved: Resolved },
): Promise<Response> {
  const shell = findShell(store, resolved.route, resolved.pathname);
  // A partially prerendered page streams its metadata after the shell. Next.js bypasses the shell
  // for a visitor it sends blocking metadata to and renders the page whole
  // (`shouldForceDynamicPPRRender`, in the page's handler), so the handler is asked for it
  // (`blockingMetadataFirst`, which takes every crawler for such a visitor before Next.js 16.3),
  // and for the whole of it whether it takes the visitor for one or not
  // (`renderWhole`). Not where the build left that bypass out of its routes
  // (`htmlLimitedBotPrerenders`, Next.js 16.5): such a visitor is served the stored document like
  // anyone else, and the page is rendered whole for it only where the document went out without its
  // metadata (`withheldOf`), or where the edge says it withheld one (`noteWithheld`) — the list
  // run only then, and as Next.js runs it. The bundle decides, whatever the edge in front
  // of it knows: an edge, or a host, from before the field passes every such visitor on, and it is
  // answered here.
  if (blockingMetadataFirst(input, store, shell)) {
    return renderWhole(input, entry, resolved.url);
  }
  const withheld = withheldOf(input, store);
  // Nothing kept the render; `documentFromBuild` answers a crawler with one all the same.
  const fromBuild = (): Promise<Response> =>
    documentFromBuild(input, store, resolved, { entry, status: HTTP_OK, withheld });
  if (shell === undefined || entry.kind !== 'node') {
    return fromBuild();
  }
  const crawled = crawlerWantsWholePage(store, shell, resolved, input.request);
  const generated = documentGenerationSource(store, shell, resolved, crawled);
  const source = withheld === undefined ? generated : { ...generated, withheld };
  return servedOrOtherwise(input, store, { source, handler: entry.handler }, async (renderLeft) => {
    const built = await fromBuild();
    return renderLeft ? answeredAtMiss(built) : built;
  });
}

/**
 * The source `/_next/image` names, unresized; the edge does the optimizing. The request is what
 * routing resolved — a rewrite may have led here. A path of the application is routed in full,
 * its middleware included: what protects `/private/avatar.png` protects it behind the optimizer
 * too, as under Next.js, whose optimizer asks its router the same way. Nothing of the client's
 * request goes to a URL of the internet, nor to the application.
 */
async function serveImageSource(
  input: RoutedInput,
  store: Store,
  images: ImagesConfig,
  routed: Pick<Routed, 'resolved' | 'source'>,
): Promise<Response> {
  const { resolved } = routed;
  const { request } = input;
  const query = new URL(resolved.url, request.url).searchParams;
  const fallback = imageFallback(request, query, images);
  if (fallback.kind === 'response') {
    return fallback.response;
  }
  const { params } = fallback;
  // Looked up before its source is asked for, where the target keeps images (`image-cache.ts`).
  const opening = openImageCache(imageCacheInputOf(input, store.manifest, params, images));
  const slot = opening === undefined ? undefined : await opening;
  if (slot?.hit !== undefined) return slot.hit;
  const source = await imageSource({
    request,
    params,
    images,
    routed: routed.source,
    route: (asked) => handleFull(sourceInput(input, asked), store),
    isElsewhere: (answer) => misdirectedTo(answer) !== undefined,
  });
  if (source.kind === 'refused') return source.response;
  const { response, internal } = source;
  return sourceResponse({ source: response, params, images, internal, request, keep: slot?.keep });
}

/**
 * A request routed whole: handed over by another app Function, or routed here. What routing answered
 * says where it left out the header rules ahead of the middleware for the edge to lay
 * (`withHeaderRulesLeft`) — the Function that handed a request over left them out of the routing it
 * hands over, as the same request's headers told it to — and a redirect ahead of routing carries
 * none to leave out. None is made of a request the edge asked the redirects of before it ran the
 * middleware (`edgeJudgedRedirects`).
 *
 * Its query goes on without the keys Next.js reads a route parameter from, which only routing
 * writes (`withoutRouteParameterKeys`): nothing after this — the middleware, routing, a handler — is
 * handed a client's. A client's own request comes here rid of them already, as it came in
 * (`handleRequest`), and goes on as the same request; one routed within it — an image's source,
 * named in the image's query — is rid of them here. Neither the edge nor the runtime sends one here
 * of its own: a render of a page by its path alone — a regeneration, a resume — hands the handler its
 * URL directly, and a Function that routed a request for another carries the URL routing came to in
 * the hand-off (`ROUTED_HEADER`), not in the request's.
 */
async function handleFull(given: RoutedInput, store: Store): Promise<Response> {
  const input = withoutRouteParameterKeys(given);
  const url = new URL(input.request.url);
  const handedOff = input.request.headers.get(ROUTED_HEADER);
  if (handedOff !== null) {
    return withHeaderRulesLeft(input.request, await serveHandedOff(input, store, url, handedOff));
  }
  const headers = routedHeaders(input.request, url, store.manifest.config.basePath);
  const redirected = edgeJudgedRedirects(input.request.headers)
    ? undefined
    : await redirectedBeforeRouting(store, { initURL: input.initURL, url }, headers);
  return (
    redirected ??
    withHeaderRulesLeft(input.request, await routeAndServe(input, store, url, headers))
  );
}

/**
 * A request routed as Next.js's router routes it, and answered by what it resolved to. The router
 * is handed the client's headers as `routedHeaders` leaves them.
 */
async function routeAndServe(
  input: RoutedInput,
  store: Store,
  url: URL,
  requestHeaders: Headers,
): Promise<Response> {
  const { request } = input;
  // Asked of the table, not of the module: a middleware the edge has already run is not loaded.
  const skipMiddleware =
    request.headers.get(MIDDLEWARE_DONE_HEADER) === '1' || !hasEntry(input, MIDDLEWARE_ENTRY_ID);
  const trace = untraced();
  // Split only where a middleware may read it: with none to run the router hands no body to
  // anything, and a side nobody reads would hold every byte the handler reads. Nor for a GET or a
  // HEAD, whose body no middleware is handed: workerd gives one that declares `Content-Length: 0` a
  // body all the same, and a request made anew with it is refused.
  const { proxyClientMaxBodySize } = store.manifest.config;
  const bodies = splitBody(
    request.body,
    skipMiddleware || !hasBody(request.method)
      ? undefined
      : { limit: proxyClientMaxBodySize ?? DEFAULT_PROXY_BODY_LIMIT, url: request.url },
  );
  /**
   * Let go of the side no handler will read.
   *
   * What the middleware read ahead of the handler is queued for the handler's side, so a routing
   * exit that leaves it unread keeps that part of the upload in the isolate, for an answer that
   * needs none of it.
   */
  const dropHandlerBody = (): void => {
    releaseStream(bodies.handler, 'routing exit: handler body unused');
  };
  const routed = await routingOf(input, store, {
    url,
    headers: requestHeaders,
    body: bodies.routing,
    skipMiddleware,
    skipHeaderRules: edgeJudgesHeaderRules(request.headers),
    skipRedirects: edgeJudgedRedirects(request.headers),
    trace,
  });
  const asked = askedOf(request, input.initURL, url, trace.rewrite);
  noteLaterHeaderRules(routed, edgeJudgesHeaderRules(input.request.headers));
  if (routed.middlewareResponded === true && trace.response !== undefined) {
    // The middleware's own answer may be streaming its side of the body back: that side stays.
    dropHandlerBody();
    return trace.response;
  }
  // The request as a middleware that ran handed it on, which an answer to it may have been told by
  // as much as by what the client sent: a host that answers by the edge's rules judges both, as the
  // edge does (`handedOn`). Not the middleware's own answer above, which the edge judges by the
  // client's alone.
  if (trace.requestHeaders !== undefined) {
    handedOn(request, trace.requestHeaders);
  }
  // A middleware that ran may still read its side after routing — work it left to `waitUntil` —
  // and that side holds no more than a proxy may read, so it stays. One that never ran leaves the
  // side to nothing, and nothing more is copied into it.
  if (!trace.invoked) {
    bodies.releaseRouting('routing done: no middleware ran');
  }
  if (routed.redirect !== undefined) {
    dropHandlerBody();
    return redirectResponse(
      routed.redirect.url.href,
      routed.redirect.status,
      routed.resolvedHeaders,
    );
  }
  if (!parametersDecode(routed.routeMatches)) {
    dropHandlerBody();
    return undecodedResponse(routed.resolvedHeaders);
  }
  const bodySplit = bodies.handler !== request.body;
  const forwarded: RoutedInput = {
    ...input,
    bodyReplaced: bodySplit,
    request: new Request(request, {
      headers: trace.requestHeaders ?? requestHeaders,
      // The handler's side of a body split for the middleware; one never split goes on as the
      // request's own, which the request hands over as it is copied.
      ...(bodySplit && { body: bodies.handler, duplex: 'half' }),
    }),
    // What this routing came to, each set whatever the input said: a request routed within another
    // — an image's source — is not the outer one's, and its middleware may not have run for it.
    middlewareRan: trace.invoked ? true : undefined,
    middlewareHeaders: trace.invoked ? trace.responseHeaders : undefined,
    askedHeaders: requestHeaders,
  };
  if (routed.externalRewrite !== undefined) {
    const splitUnder = bodySplit ? requestHeaders : undefined;
    const proxied = await externalRewrite(forwarded.request, routed.externalRewrite, splitUnder);
    return withRoutingHeadersOverProxied(request, proxied, routed.resolvedHeaders);
  }
  if (!foundRoute(store, routed)) {
    return unrouted(routed, forwarded, store, trace.rewrite ?? url);
  }
  return serveLanded(forwarded, store, url, {
    landed: landedRoute(store, routed.resolvedPathname, routed.invocationTarget),
    asked,
    headers: routed.resolvedHeaders,
    // The status the middleware gave its rewrite, whichever ran it: the edge names it where it did.
    status: trace.status ?? edgeRewriteStatusOf(request.headers),
    changes: () => requestChanges(requestHeaders, trace.requestHeaders),
  });
}

/** Where routing landed a request, and what it collected on the way. */
interface Landing {
  readonly landed: ReturnType<typeof landedRoute>;
  readonly asked: ReturnType<typeof askedOf>;
  readonly headers: Headers | undefined;
  readonly status: number | undefined;
  /** What the middleware changed of the request headers, for a Function the request is handed to. */
  readonly changes: () => ReturnType<typeof requestChanges>;
}

/** A request routing landed on a route: answered here, or handed to the Function that holds it. */
async function serveLanded(
  forwarded: RoutedInput,
  store: Store,
  url: URL,
  landing: Landing,
): Promise<Response> {
  const { route, target } = landing.landed;
  const routed: Routed = {
    resolved: resolvedOf(store, route, target, landing.asked),
    // At the path `images.path` advertises, or at Next.js's own (`imageOptimizerNames`).
    image: isImageOptimizerName(store.manifest.config, route),
    headers: landing.headers,
    status: landing.status,
  };
  const owner = ownerOfResolved(store, routed.resolved);
  if (owner !== undefined) {
    const length = pythonUploadLength(forwarded, store, routed.resolved);
    return misdirected(owner, ...handOver(forwarded.request.body, routed, landing.changes, length));
  }
  const answer = await answerResolved(forwarded, store, url, routed);
  // An image whose source another Function holds: the image request goes there, routed as it was,
  // with the routing its source came to here.
  const source = misdirectedTo(answer);
  if (source === undefined) {
    return answer;
  }
  releaseStream(answer.body, 'image source handed on');
  const sourceRouted = answer.headers.get(ROUTED_HEADER) ?? undefined;
  return misdirected(source, null, handOffOf({ ...routed, source: sourceRouted }, landing.changes));
}

/** The answer for a routed request: the image route's, or the resolved route's, with routing's headers. */
async function answerResolved(
  forwarded: RoutedInput,
  store: Store,
  url: URL,
  routed: Routed,
): Promise<Response> {
  const { resolved } = routed;
  const { images } = store.manifest.config;
  if (images !== undefined && routed.image) {
    const image = await serveImageSource(forwarded, store, images, routed);
    // Handed on as it came where its source is another Function's: the hand-off knows the answer
    // itself (`misdirectedTo`), which one made again for the mark would not be (coderabbit).
    return misdirectedTo(image) === undefined
      ? withRoutingHeaders(decidedApart(image), routed.headers)
      : image;
  }
  // The status this routing named, and the headers it collected: never an outer request's.
  const asked: RoutedInput = {
    ...forwarded,
    parameters: resolved.parameters,
    rewriteStatus: routed.status,
    routingHeaders: routed.headers,
  };
  const answer = withRoutingHeaders(
    await serveResolved(asked, store, resolved, url),
    routed.headers,
  );
  return afterRouting(asked, withRewriteStatus(store, resolved.route, answer, routed.status));
}

/**
 * A request another app Function routed and handed over (`handoff.ts`): answered from where its
 * routing left off — the middleware has run, and its decisions are on the request as it left them —
 * and answered as misdirected once more if it reached a Function that does not hold its route
 * either, which only the edge's own mistake can come to and which it does not follow twice.
 */
async function serveHandedOff(
  input: RoutedInput,
  store: Store,
  url: URL,
  value: string,
): Promise<Response> {
  const handOff = decodeHandOff(value);
  if (handOff === undefined) {
    return new Response('the routing handed over does not read', { status: HTTP_BAD_REQUEST });
  }
  const resolved: Resolved = handOff;
  const owner = ownerOfResolved(store, resolved);
  if (owner !== undefined) {
    return misdirected(owner, input.request.body, value);
  }
  const headers = routedHeaders(input.request, url, store.manifest.config.basePath);
  const forwarded: RoutedInput = { ...input, ...handedOver(input.request, headers, handOff) };
  return answerResolved(forwarded, store, url, {
    resolved,
    image: handOff.image === true,
    source: handOff.source,
    headers: new Headers(handOff.headers.map(([name, field]): [string, string] => [name, field])),
    status: handOff.status,
  });
}

/** The answer for a resolved route: a shipped file, a handler, or a document or RSC render. */
async function serveResolved(
  input: RoutedInput,
  store: Store,
  resolved: Resolved,
  asked: URL,
): Promise<Response> {
  const { request } = input;
  const file = store.staticFiles.get(resolved.route);
  if (file !== undefined) {
    // A file answers a read and nothing else; the edge sends every other method here. Refused
    // before anything is read.
    if (!isRead(request.method)) {
      return methodNotAllowed();
    }
    const status = fileStatusOf(store, resolved.route);
    const answer = await staticFileResponse(input, store, file, status);
    if (answer !== undefined) {
      if (isPageFile(file.pathname, file.blob.contentType)) {
        markStored(answer.headers);
      }
      return decidedApart(answer);
    }
  }
  if (hasBody(request.method)) {
    if (readsOnly(store, resolved, request)) {
      return methodNotAllowed();
    }
    return (await serveWithBody(input, store, resolved)) ?? methodNotAllowed();
  }
  // Read off the route when routing resolved to a data output of the build, and off the pathname
  // the client asked for otherwise: a data URL the build left no output for is normalized to its
  // page before the dynamic matchers run, and the page is all the router hands back. The request
  // still says `_next/data`, and that is what the answer has to be.
  const { basePath } = store.manifest.config;
  if (
    isPagesDataPathname(basePath, resolved.route) ||
    isPagesDataPathname(basePath, asked.pathname)
  ) {
    return servePagesData(input, store, resolved);
  }
  if (entrypointKindOf(store, resolved.route) === 'app-route') {
    return serveRouteHandler(input, store, resolved);
  }
  if (isRscRequest(request)) {
    return serveRsc(input, store, resolved);
  }
  return serveDocument(input, store, resolved);
}

/** A resume, of the build's shell or of a generation's; regenerated behind when the edge asks. */
async function handleAnyResume(
  input: RoutedInput,
  store: Store,
  prerenderId: string | null,
): Promise<Response> {
  const response = await (prerenderId === null
    ? handleRuntimeResume(input, store)
    : handleResume(input, store, prerenderId));
  return await withBackgroundRegeneration(input, store, response);
}

async function routeRequest(input: RoutedInput): Promise<Response> {
  const { request } = input;
  if (request.headers.get(MIDDLEWARE_ONLY_HEADER) === '1') {
    return answerMiddlewareOnly(input);
  }
  if (__ARKOR_FUNCTION_KIND__ === 'middleware') {
    return new Response('middleware function', { status: HTTP_NOT_FOUND });
  }
  const store = getStore();
  // A handshake is always decided by this request's route, never an HTTP generation, capture or
  // resume protocol. Routing and middleware still decide which route may accept it.
  if (isWebSocketUpgrade(request)) return handleFull(input, store);
  const elsewhere = misdirectedAhead(store, request);
  if (elsewhere !== undefined) {
    return asksForCapture(request) ? keptByNobody(elsewhere) : elsewhere;
  }
  // Ahead of every mode that may keep something: a capture keeps nothing, whatever else it says.
  if (asksForCapture(request)) {
    return handleCapture(input, store);
  }
  const mode = regenerateMode(request);
  if (mode === 'detached') {
    return await handleDetached(input, store);
  }
  if (mode === 'foreground') {
    const foreground = await handleForeground(input, store);
    if (foreground.response !== undefined) {
      return withRoutingOf(input, store, foreground.response);
    }
    // The regeneration answered nothing — a render dynamic here, a lease held elsewhere and a
    // render of the visitor's own that was dynamic too — and the usual path answers. That path
    // reads the same expired record and regenerated again from it: a second lease, and a second
    // render that could say nothing the first did not. So too where it failed: the usual path reads
    // the generation it would have replaced, as it reads any, and answers from it, kept.
    const usual = { ...input, ...foreground.usual };
    return outcomeOn(await handleFull(usual, store), foreground.outcome);
  }
  const prerenderId =
    pathFromHeaders(request.headers, RESUME_PRERENDER_HEADER, RESUME_PRERENDER_ESCAPED_HEADER) ??
    null;
  if (prerenderId !== null || carriesResumeState(request)) {
    return handleAnyResume(input, store, prerenderId);
  }
  return handleFull(noteWithheld(input, store), store);
}

/**
 * What `routed` comes to, once the host has recorded what the request invalidated, or the bound of
 * each invalidation from when the request asked for it has gone by (`InvalidatedTags`,
 * `INVALIDATIONS_RECORDED_WITHIN_MS`) — its headers not before then: whoever made the request moves
 * on once they come. A Server Action's render goes on while the host records what the action
 * invalidated (`invalidateOnce`, in `cache/handlers.ts`), so what is waited for here is what is left
 * of that bound once the render has answered, not the bound again; and a render that failed waits
 * too: its failure is answered with what the request invalidated as well (`function.ts`), as the
 * change the action made stands whatever became of its render.
 */
async function onceRecorded(context: RequestContext, routed: Promise<Response>): Promise<Response> {
  try {
    return await routed;
  } finally {
    await context.invalidated.recorded(INVALIDATIONS_RECORDED_WITHIN_MS);
  }
}

/**
 * Answer a request a deployment's Function was handed: in the context it runs in (`run`) — its
 * clock, its `waitUntil`, what it invalidates and writes — brought up to where its scope's tags
 * stand first (`catchUpWithScope`), routed, and answered once what it invalidated is recorded
 * (`onceRecorded`), telling the edge what it invalidated, at once and with a window
 * (`withInvalidatedTags`), with the end of its body held for the cache writes it handed over
 * (`withWritesLanded`).
 *
 * Its query is rid of the keys Next.js reads a route parameter from as it comes in
 * (`withoutRouteParameterKeys`), and it is one request from there on, whatever answers it: what is
 * noted of it on the way by the request itself — the request headers its middleware handed on
 * (`handedOn`) — is there for the request it is answered for (`delivered`). Rid of them further in,
 * on a copy, the middleware's word was noted for the copy and never read, and where the runtime
 * decides what a shared cache may keep (`native/delivery.ts`), an answer to credentials the
 * middleware handed on went out as everyone's.
 */
export async function handleRequest(given: HandleInput): Promise<Response> {
  const handled = withoutRouteParameterKeys(given);
  const context = requestContextFor({
    tables: { app: handled.app, edge: handled.edge, waitUntil: handled.waitUntil },
    runtime: handled.cache,
    request: handled.request,
    startedAt: handled.clock ?? nowMs(),
    waitUntil: handled.waitUntil,
    clock: handled.clock,
    invalidated: handled.invalidated,
  });
  return context.run(async () => {
    const { cache, request, waitUntil } = handled;
    const scope = cache === undefined ? {} : await catchUpWithScope(cache, request, waitUntil);
    const initURL = initUrlOf(request);
    const input: RoutedInput = { ...handled, ...scope, initURL, run: context.run };
    // Not answered before the host has recorded what the request invalidated — its headers neither,
    // nor a failure's (`onceRecorded`).
    const routed = withoutPlacementHeaders(await onceRecorded(context, routeRequest(input)));
    const answered = withoutBody(
      handled.request,
      withInvalidatedTags(delivered(handled.request, routed), context.invalidated),
    );
    // Without a cache there is nothing to write, and nothing to wait for.
    return handled.cache === undefined ? answered : withWritesLanded(answered, context.writes);
  });
}
