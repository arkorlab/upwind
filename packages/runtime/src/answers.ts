import type { RouteEntryDescriptor } from '@stayingupwind/core/cache';
import { CACHE_OUTCOME_HEADER } from '@stayingupwind/core/paas';
import { NULL_BODY_STATUSES, ROUTER_PROTOCOL_HEADERS } from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

import type { NodeHandler } from './app-module.ts';
import {
  cacheLifetimeOf,
  type CapturedRender,
  needsLiveGet,
  renderAppPage,
  renderCaptured,
} from './cache/capture.ts';
import { servable } from './cache/servable.ts';
import { foundDynamic } from './dynamic-misses.ts';
import type { GenerationSource } from './generation-source.ts';
import { bufferedGet, isBufferedGet } from './held-end.ts';
import { type Withheld, withheldFrom } from './incoming.ts';
import { invokeNodeHandler } from './node-bridge.ts';
import { withHeadersChanged } from './reframe.ts';
import {
  answerHeaders,
  PAGES_DATA,
  type Representation,
  ROUTE_BODY,
  SEGMENT_PREFIX,
} from './representations.ts';
import { entryParameters, resumeUrlOf, staticRenderParameters } from './route-parameters.ts';
import {
  baseRequestMeta,
  concatShell,
  NEXT_CACHE_HEADER,
  type NextCacheState,
  resume,
  type RoutedInput,
  stripPlatformHeaders,
} from './serve.ts';
import { findShell, generationPathname, getStore, isClassShell, type Store } from './store.ts';

/**
 * The visitor's answer from an entry's bytes — a render just made, or what a generation holds —
 * and a render made for the visitor alone, kept by no one: what `generations.ts` answers with,
 * whichever of those it has.
 */

const SET_COOKIE = 'set-cookie';

/** The entry a request names, and the handler that renders it. */
export interface Target {
  readonly descriptor: RouteEntryDescriptor;
  readonly handler: NodeHandler;
}

/** What a request wants of an entry: which output, for which URL. */
export interface Want {
  readonly representation: Representation;
  /** The path and query the resume renders for. */
  readonly url: string;
  /** A static RSC prefetch may use the captured payload without rendering its dynamic holes. */
  readonly prefetch?: boolean | undefined;
  /**
   * Whether a document stored with these headers is withheld from the visitor, who is sent the
   * page rendered whole instead (`withheldOf`): asked of a document alone, never of a payload or a
   * segment. Absent where no stored document is withheld from anyone.
   */
  readonly withheld?: Withheld | undefined;
}

/**
 * Who the documents this deployment stores are withheld from: where its build serves the agents
 * `htmlLimitedBots` names the stored document (`htmlLimitedBotPrerenders`, Next.js 16.5), a
 * document that went out without its metadata, from a visitor Next.js sends blocking metadata to
 * (`withheldFrom`) — whom Next.js's own platform renders the page whole for, and keeps nothing of.
 * `undefined` on a deployment whose build kept the list's condition in its routes: such a visitor is
 * rendered whole before any document is looked at (`serveDocument`).
 */
export function withheldOf(input: RoutedInput, store: Store): Withheld | undefined {
  const { config } = store.manifest;
  return config.htmlLimitedBotPrerenders === true
    ? withheldFrom(input.request, config.htmlLimitedBots)
    : undefined;
}

export interface Answer extends Want {
  readonly body: Uint8Array;
  readonly postponed: string | undefined;
  /** Whether the page leaves parts of itself to a resume: it has a postponed state. */
  readonly partial: boolean;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** Where the answer came from, said only of one complete without a resume (`NEXT_CACHE_HEADER`). */
  readonly cache: NextCacheState;
}

/** The visitor's answer: a document — a shell, then their own resume of it — or an output whole. */
export function answerWith(input: RoutedInput, handler: NodeHandler, answer: Answer): Response {
  const headers = answerHeaders(answer.representation, answer.headers, answer.partial);
  if (answer.postponed === undefined) {
    headers.set(NEXT_CACHE_HEADER, answer.cache);
  }
  const { status } = answer;
  // A `204` a handler answered is kept with the empty body it was captured as, and a `Response`
  // refuses a body under such a status even when it is empty.
  if (input.request.method === 'HEAD' || NULL_BODY_STATUSES.has(status)) {
    return new Response(null, { status, headers });
  }
  if (answer.postponed === undefined) {
    const complete = new Response(answer.body as BodyInit, { status, headers });
    return answer.representation === ROUTE_BODY
      ? bufferedGet(complete, answer.body.byteLength)
      : complete;
  }
  const rest = resume({ input, handler, postponed: answer.postponed, url: answer.url });
  return new Response(concatShell(answer.body, rest), { status, headers });
}

/** `response`, saying what came of the regeneration behind it (`CACHE_OUTCOME_HEADER`). */
export function withOutcome(response: Response, outcome: string): Response {
  // Each complete GET has a fresh, mutable response of its own (answerWith).
  // Only its bytes are shared. Leave application and network responses alone.
  if (isBufferedGet(response.body)) {
    response.headers.set(CACHE_OUTCOME_HEADER, outcome);
    return response;
  }
  return withHeadersChanged(response, (headers) => {
    headers.set(CACHE_OUTCOME_HEADER, outcome);
  });
}

/** The output of a render a want names, as the render captured it. */
function renderedOutput(
  render: CapturedRender,
  representation: Representation,
): Uint8Array | undefined {
  if (representation === PAGES_DATA) {
    return render.data;
  }
  if (representation === 'rsc') {
    return render.rscData;
  }
  return representation.startsWith(SEGMENT_PREFIX)
    ? render.segments.get(representation.slice(SEGMENT_PREFIX.length))
    : render.html;
}

/**
 * The visitor's answer from a render; `undefined` when the render has no such output. A document
 * the render made that is withheld from the visitor (`Want.withheld`) is not sent: the page is
 * rendered whole for them instead, and that render is answered.
 */
export async function answerFromRender(
  input: RoutedInput,
  handler: NodeHandler,
  render: CapturedRender,
  want: Want,
): Promise<Response | undefined> {
  const resumed = resumeRsc(input, handler, want, render.postponed);
  if (resumed !== undefined) {
    return resumed;
  }
  // Rendered as the request came, with nothing to resume and nothing kept.
  if (want.representation === 'html' && want.withheld?.(render.headers) === true) {
    return resume({ input, handler, postponed: undefined, url: want.url });
  }
  const body = renderedOutput(render, want.representation);
  if (body === undefined) {
    return undefined;
  }
  return answerWith(input, handler, {
    ...want,
    body,
    postponed: want.representation === 'html' ? render.postponed : undefined,
    partial: render.postponed !== undefined,
    status: render.status,
    headers: render.headers,
    cache: 'MISS',
  });
}

/**
 * The visitor's answer from the render this isolate is publishing of the entry — the page every
 * request after its publish is answered with, already made — and told so; `undefined` where there
 * is none, where it is not one a visitor may be answered with, or where it has no output the
 * request wants.
 */
export async function answerFromPublishing(
  input: RoutedInput,
  handler: NodeHandler,
  render: CapturedRender | undefined,
  want: Want,
): Promise<Response | undefined> {
  if (render === undefined || !servable(render.status, render.headers)) {
    return undefined;
  }
  const answered = await answerFromRender(input, handler, render, want);
  return answered === undefined ? undefined : withOutcome(answered, 'publishing');
}

/**
 * A captured RSC payload contains only the static prerender. An actual navigation needs Next.js
 * to render the whole Flight response using this generation's resume cache and this visitor's
 * request. That response is complete in its own right: concatenating the captured payload would
 * duplicate its Flight records. Prefetches and individual segments keep their static artifacts.
 */
export function resumeRsc(
  input: RoutedInput,
  handler: NodeHandler,
  want: Want,
  postponed: string | Uint8Array | undefined,
): Promise<Response> | undefined {
  if (postponed === undefined || want.prefetch === true || want.representation !== 'rsc') {
    return undefined;
  }
  return resume({
    input,
    handler,
    postponed: typeof postponed === 'string' ? postponed : new TextDecoder().decode(postponed),
    url: want.url,
  });
}

/** What the edge asks for on a document's behalf: the document itself. */
export function documentWant(input: RoutedInput, store: Store, route: string): Want {
  return {
    representation: 'html',
    url: resumeUrlOf(store, route, input.request),
    withheld: withheldOf(input, store),
  };
}

/**
 * Render a visitor's App Router document once. A newly captured shell needs its resume; an
 * uncaptured response already answers this visitor, with their query and cookies intact.
 */
export async function renderDocumentForVisitor(
  input: RoutedInput,
  handler: NodeHandler,
  url: string,
): Promise<Response> {
  const render = await renderAppPage((meta) => {
    return invokeNodeHandler({
      handler,
      request: input.request,
      url,
      requestMeta: { ...baseRequestMeta(input), ...meta.requestMeta },
      waitUntil: input.waitUntil,
      run: input.run,
      expectNoResponse: meta.expectNoResponse,
    });
  });
  if (render instanceof Response) {
    return render;
  }
  return answerWith(input, handler, {
    representation: 'html',
    url,
    body: render.html,
    postponed: render.postponed,
    partial: render.postponed !== undefined,
    status: render.status,
    headers: render.headers,
    cache: 'MISS',
  });
}

/**
 * Only the handler invoked with this visitor's request can set their cookies. Give Next.js a
 * fresh invocation ID so its minimal-mode cache cannot replay another visitor's response.
 */
export async function renderPrivateRoute(
  input: RoutedInput,
  handler: NodeHandler,
  url: string,
): Promise<Response> {
  const headers = stripPlatformHeaders(input.request.headers);
  headers.set('x-invocation-id', crypto.randomUUID());
  const response = await invokeNodeHandler({
    handler,
    request: new Request(input.request, { headers }),
    url,
    requestMeta: baseRequestMeta(input),
    waitUntil: input.waitUntil,
    run: input.run,
  });
  // Use the usual output filter, restoring only real cookies from the live response. Leave
  // them as separate fields so that a comma in an Expires attribute stays with its cookie.
  const allowed = answerHeaders(ROUTE_BODY, Object.fromEntries(response.headers), false);
  // The bridge streams this response as the handler encoded it. Only stored bytes lose the
  // original transmission's coding. Keep the live stream and its encoding together.
  const encoding = response.headers.get('content-encoding');
  if (encoding !== null) allowed.set('content-encoding', encoding);
  if (input.request.method === 'HEAD') {
    for (const cookie of response.headers.getSetCookie()) allowed.append(SET_COOKIE, cookie);
    releaseStream(response.body, 'a HEAD is answered without the body');
    return new Response(null, { status: response.status, headers: allowed });
  }
  return withHeadersChanged(response, (out) => {
    const removed = [...out.keys()].filter((name) => name !== SET_COOKIE && !allowed.has(name));
    for (const name of removed) out.delete(name);
    for (const [name, value] of allowed) out.set(name, value);
  });
}

/**
 * A render off its response for this visitor alone, streamed as it is rendered: a Pages Router
 * page's, at its data route when its data is what is wanted, or a route handler's. `undefined`
 * when it turns out to be dynamic here, as a capture would have said.
 */
async function streamForVisitor(
  input: RoutedInput,
  target: Target,
  want: Want,
  headers: Headers,
): Promise<Response | undefined> {
  // One output is all such a render is, and a payload or a segment is none it has, as a capture
  // of it found: a page's is the only kind that has those.
  if (want.representation === 'rsc' || want.representation.startsWith(SEGMENT_PREFIX)) {
    return undefined;
  }
  const path = want.representation === PAGES_DATA ? want.url : target.descriptor.pathname;
  const response = await invokeNodeHandler({
    handler: target.handler,
    request: new Request(new URL(path, input.request.url), { headers }),
    url: path,
    requestMeta: baseRequestMeta(input),
    waitUntil: input.waitUntil,
    run: input.run,
  });
  if (cacheLifetimeOf(response) === undefined) {
    releaseStream(response.body, 'dynamic here: the usual path answers');
    return undefined;
  }
  if (want.representation === ROUTE_BODY && needsLiveGet(response.headers)) {
    releaseStream(response.body, 'this handler needs the original request');
    return renderPrivateRoute(input, target.handler, want.url);
  }
  const init = {
    status: response.status,
    headers: answerHeaders(want.representation, Object.fromEntries(response.headers), false),
  };
  // The render is a `GET`'s, as a generation's is: a `HEAD` is told what that says of the entity,
  // as `answerWith` tells it, and is sent none of it.
  if (input.request.method === 'HEAD') {
    releaseStream(response.body, 'a HEAD is answered without the body');
    return new Response(null, init);
  }
  return new Response(response.body, init);
}

/**
 * What the entry's own render is told of the request (`baseRequestMeta`): of its parameters, the
 * entry's where it is a class's, which leaves some unresolved. The visitor's values of those would
 * be in a shell that is then resumed for them as if they were not.
 */
function entryRequestMeta(
  input: RoutedInput,
  { route, pathname }: RouteEntryDescriptor,
): Record<string, unknown> {
  const { parameters } = input;
  if (parameters === undefined || !isClassShell(pathname, route)) {
    return baseRequestMeta(input);
  }
  const params = entryParameters(getStore(), route, pathname);
  return baseRequestMeta({
    ...input,
    parameters: params === undefined ? undefined : { params, query: parameters.query },
  });
}

/**
 * A static render for this visitor alone, when the entry cannot be regenerated right now (a
 * lease held elsewhere, a host out of reach, a render too large for any generation): the
 * entry as a regeneration would have made it, kept by no one. `undefined` when it turns out to be
 * dynamic here.
 *
 * Only a page's render is captured for it, since the answer is assembled from it: a shell, then
 * the visitor's own resume. A Pages Router page's render and a route handler's are the answer as
 * they stand, and are streamed rather than read whole first — read, a body too large to publish
 * would be held whole again, on every request, for as long as the entry could not be published.
 */
export async function renderForVisitor(
  input: RoutedInput,
  target: Target,
  want: Want,
  captureFailure?: 'fallback',
): Promise<Response | undefined> {
  const headers = stripPlatformHeaders(input.request.headers);
  headers.delete('cookie');
  const { kind, pathname } = target.descriptor;
  if (kind !== 'app-page') {
    return streamForVisitor(input, target, want, headers);
  }
  // Rendered as a regeneration renders the page — the document, whatever the visitor asked for of
  // it. Given a prefetch's or a navigation's own headers, Next.js answers the segment or the payload
  // itself and captures nothing (`builtSegment`), and the visitor was left the build's answer, an
  // older generation's or none; captured whole, the render holds the payload and every segment, and
  // the visitor is sent the one it asked for (`answerFromRender`).
  for (const name of ROUTER_PROTOCOL_HEADERS) {
    headers.delete(name);
  }
  const url = new URL(pathname, input.request.url);
  let render: CapturedRender | undefined;
  try {
    render = await renderCaptured(kind, (meta) => {
      return invokeNodeHandler({
        handler: target.handler,
        request: new Request(url, { headers }),
        url: pathname,
        requestMeta: { ...entryRequestMeta(input, target.descriptor), ...meta.requestMeta },
        waitUntil: input.waitUntil,
        run: input.run,
        expectNoResponse: meta.expectNoResponse,
      });
    });
  } catch (error) {
    if (captureFailure !== 'fallback') throw error;
    input.cache?.log('completed RSC visitor capture failed');
    return undefined;
  }
  // Only the static capture may fall back: a visitor's failing resume keeps its own error.
  return render === undefined ? undefined : answerFromRender(input, target.handler, render, want);
}

/**
 * An ordinary cold RSC navigation still needs the static stage of its completed class when the
 * authority read is unavailable. Capture it for this visitor alone, as when a lease is held
 * elsewhere: a generic build resume can leave the newly resolved parameters dynamic. Only the selected
 * class is eligible; request-specific bypass and query guards have already run in the caller.
 */
export function renderCompletedRscForVisitor(
  job: { readonly input: RoutedInput; readonly store: Store; readonly target: Target },
  source: GenerationSource,
  once: boolean,
): Promise<Response | undefined> {
  const { input, store, target } = job;
  const { descriptor } = target;
  if (
    !once ||
    source.onMiss !== 'render' ||
    input.request.method !== 'GET' ||
    descriptor.kind !== 'app-page' ||
    source.representation !== 'rsc' ||
    source.prefetch === true ||
    input.request.headers.has(store.manifest.routing.rsc.prefetchHeader) ||
    input.cache === undefined ||
    foundDynamic(input.cache, descriptor)
  ) {
    return Promise.resolve(undefined);
  }
  const pathname = new URL(source.url, input.request.url).pathname;
  const shell = findShell(store, descriptor.route, pathname);
  if (
    shell === undefined ||
    shell.body !== undefined ||
    shell.ensureStatic === 'navigation' ||
    descriptor.pathname === shell.pathname ||
    !isClassShell(descriptor.pathname, descriptor.route) ||
    generationPathname(shell, pathname) !== descriptor.pathname ||
    // Keep escaped catch-all classes, and a visitor's parameters handed over apart from the path,
    // on the usual path: this capture inherits the visitor's metadata, whose concrete parameters
    // must not replace the class's unresolved placeholders.
    (input.parameters !== undefined && input.parameters.resumeOnly !== true) ||
    staticRenderParameters(store, descriptor.route, descriptor.pathname).routeParams !== undefined
  ) {
    return Promise.resolve(undefined);
  }
  return renderForVisitor(input, target, source, 'fallback');
}
