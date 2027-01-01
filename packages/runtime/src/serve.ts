import type { Prerender } from '@stayingupwind/core/bundle';
import type { RouteEntryDescriptor } from '@stayingupwind/core/cache';
import {
  INVALIDATED_REVISION_HEADER,
  INVALIDATED_TAGS_HEADER,
  invalidatedTagsValue,
  PUBLISHED_ROUTES_HEADER,
  publishedRoutesValue,
  WINDOWED_REVISION_HEADER,
  WINDOWED_TAGS_HEADER,
} from '@stayingupwind/core/paas';
import {
  anyBypassHolds,
  NULL_BODY_STATUSES,
  PLATFORM_HEADER_PREFIX,
} from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

import type { NodeHandler } from './app-module.ts';
import type { BundleBlobReader } from './bundle-blobs.ts';
import type { InvalidatedTags, RequestWrites } from './cache/context.ts';
import type { CacheRuntime } from './cache/runtime.ts';
import { isDraftRequest } from './draft.ts';
import { invokeEdgeHandler } from './edge-invoke.ts';
import type { Entry, EntryTables } from './entries.ts';
import { NEVER_STORED, render404 } from './error-pages.ts';
import type { Routed } from './handoff.ts';
import { endAfter, type HeldEnd, isBufferedGet, withHeldEnd } from './held-end.ts';
import { isRscRequest, namedByList, stripPlatformHeaders } from './incoming.ts';
import { keptItsLength } from './kept-length.ts';
import { kindsOf } from './locale-tables.ts';
import { type FailureAnswer, invokeNodeHandler, type Run } from './node-bridge.ts';
import { withHeadersChanged } from './reframe.ts';
import { fetchRewrite } from './rewrite-fetch.ts';
import { resolvedParams } from './route-parameters.ts';
import { PagesHeaders } from './routing-headers.ts';
import type { Store } from './store.ts';

/**
 * What every way of answering a request is built from: the request as Next.js may see it, a
 * route rendered whole through whichever runtime it was built for, the headers a prerender is
 * served with, a resume of a shell, and a shell joined to the resume that completes it.
 */

export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
export const RSC_CONTENT_TYPE = 'text/x-component';
export const PRERENDER_HEADER = 'x-nextjs-prerender';
export const POSTPONED_HEADER = 'x-nextjs-postponed';
export const HTTP_OK = 200;
export const HTTP_NOT_FOUND = 404;
const HTTP_BAD_GATEWAY = 502;

export interface HandleInput extends EntryTables {
  readonly request: Request;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** The deployment's runtime cache; absent when it was given none. */
  readonly cache?: CacheRuntime | undefined;
  /**
   * One blob of this deployment's own bundle from the host that kept it; absent where the host
   * keeps none. Beside the cache rather than on it, because a bundle blob is not a cache entry
   * and a deployment with no cache still has a bundle (`bundle-blobs.ts`).
   */
  readonly blobs?: BundleBlobReader | undefined;
  /** The clock a test configuration handed the request; the wall clock otherwise. */
  readonly clock?: number | undefined;
  /**
   * Where the tags the request invalidates are kept, at once or with a window
   * (`RequestContext.invalidated`): a host that answers a failure of the request itself hands its
   * own, to say them on that answer too — the invalidation stands whatever became of the request
   * after it.
   */
  readonly invalidated?: InvalidatedTags | undefined;
}

/** A render's separate route parameters and final search query, as Next.js can consume them. */
export interface RenderParameters {
  readonly params: Readonly<Record<string, string | string[]>>;
  readonly query: Readonly<Record<string, string | string[]>>;
  /** Only a resume takes them: any other render reads the same off its URL (`readsAsUnresolved`). */
  readonly resumeOnly?: true | undefined;
}

/**
 * A request as it travels through the runtime: the URL the client asked for is read once, off the
 * request as the edge sent it, and stays with it through rewrites and the stripping of the
 * platform's headers.
 */
export interface RoutedInput extends HandleInput {
  /** What Next.js is told the client asked for: `requestMeta.initURL`. */
  readonly initURL: string;
  /** The context every render of the request runs in: its clock and its platform hooks. */
  readonly run: Run;
  /**
   * The request was held for its scope's latest invalidation as it came in, and this isolate's view
   * of the tags is behind that still (`catchUpWithScope`): nothing holds it for the tags again.
   */
  readonly tagsLate?: boolean | undefined;
  /**
   * Whether the request's scope — the deployment's own — has had a tag of it invalidated since the
   * deployment went up, as the request said or its host did as it came in (`catchUpWithScope`):
   * `undefined` where neither said where the scope stands. Read where the build's output would
   * answer for a record that came late (`serveFromGeneration`).
   */
  readonly scopeInvalidated?: boolean | undefined;
  /** Parameters whose catch-all segment boundaries cannot be represented by a prefixed query. */
  readonly parameters?: RenderParameters | undefined;
  /**
   * The entry the request has had its regeneration of already: one in the foreground whose render
   * answered nothing, which leaves the request to the usual path. Nothing on that path begins
   * another of it (`serveFromGeneration`). The entry, not the request: the usual path can land on
   * another one — the class shell a member the edge asked to upgrade is answered from, the route
   * a rewrite leads to — whose own regeneration no one has begun.
   */
  readonly regenerated?: RouteEntryDescriptor | undefined;
  /**
   * Whether that regeneration failed — its render threw or answered a server error, or it was turned
   * away and the visitor's own render of the entry failed as well — of a generation the entry had:
   * the usual path answers from that generation, kept, rather than render it a third time
   * (`serveFromGeneration`).
   */
  readonly regenerationFailed?: true | undefined;
  /**
   * Whether the edge withheld the document it would have served the request
   * (`METADATA_WITHHELD_HEADER`), read off the request as the edge handed it on, before routing
   * leaves the edge's headers out of it (`noteWithheld`).
   */
  readonly metadataWithheld?: true | undefined;
  /**
   * Whether a middleware ran for the request. The edge answers a build-owned file or record no
   * longer as everyone's when one did — it may have read the request's cookies — and a host that
   * answers by the edge's rules (the native target) needs to know it as the edge does.
   *
   * This and the fields below are what this request's own routing came to, set by it: a request
   * routed within another — an image's source (`serveImageSource`) — starts without the outer one's.
   */
  readonly middlewareRan?: true | undefined;
  /**
   * What the middleware set on its answer, where it ran and let the request on: what the edge reads
   * apart from the rules' to answer a file as it does (`middlewareCacheControl`, `entityTagOf`) —
   * its own `ETag` and `Cache-Control` — where routing's merge of the two no longer tells them apart.
   */
  readonly middlewareHeaders?: Headers | undefined;
  /**
   * The request's headers as routing judged them, before a middleware changed them: what the edge
   * judges `next.config`'s header rules by (`headerRulesFor`), and what routing laid the rules'
   * headers by.
   */
  readonly askedHeaders?: Headers | undefined;
  /** Whether routing replaced the request body with the handler's side of a middleware split. */
  readonly bodySplit?: boolean | undefined;
  /** The original length of a Python upload handed over by the Function that routed it. */
  readonly handedOffBodyLength?: number | undefined;
  /**
   * The status the middleware continued with. A Pages handler starts with it; a prerender
   * gets it once the answer is made (`withRewriteStatus`).
   * The edge judges a file's validators and ranges under it (`underRewriteStatus`), and so does a
   * host that answers by the edge's rules.
   */
  readonly rewriteStatus?: number | undefined;
  /**
   * What routing collected to lay on the answer once it is made (`withRoutingHeaders`): the rules'
   * headers and the middleware's, as the router merged them. A host that answers a file by the edge's
   * rules judges it by what it will carry: the `Last-Modified` it is given, a cookie beside it.
   */
  readonly routingHeaders?: Headers | undefined;
  /** Headers a Pages handler can read, replace or remove on the Node response. */
  readonly pagesHeaders?: PagesHeaders | undefined;
}

export { initUrlOf, resumeUrl, stripPlatformHeaders } from './incoming.ts';

/** Next.js normalizes these objects in place; each invocation owns its records and arrays. */
function copyValues(
  values: Readonly<Record<string, string | string[]>>,
): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
  );
}

export function baseRequestMeta(input: RoutedInput): Record<string, unknown> {
  const { parameters } = input;
  return {
    minimalMode: true,
    relativeProjectDir: '.',
    initURL: input.initURL,
    ...(parameters !== undefined &&
      parameters.resumeOnly !== true && {
        params: copyValues(parameters.params),
        query: copyValues(parameters.query),
      }),
    // What the Pages Router asks the platform for when a render ends in `notFound: true`, or
    // when a `fallback: false` route is asked for a member the build did not make.
    render404,
  };
}

/**
 * A valid draft or a matching build condition must be rendered for the request.
 *
 * The condition `next build` writes from `htmlLimitedBots` is judged as the list is, in any case
 * (`anyBypassHolds`). It is not asked of a payload, which a client's router reads, and no reader of
 * HTML alone. The condition decides as it is written, by case, of an agent the list is not run on,
 * and of a page the build finished: the metadata is in that document whoever is sent it, so a bot
 * the condition misses there is not worth a render.
 */
export function bypassesPrerender(
  store: Store,
  request: Request,
  prerender?: Prerender,
  url = request.url,
): boolean {
  if (isDraftRequest(store, request)) {
    return true;
  }
  if (prerender?.bypassFor === undefined) {
    return false;
  }
  const finished = prerender.body !== undefined && prerender.postponed === undefined;
  return anyBypassHolds(prerender.bypassFor, new URL(url, request.url), request.headers, {
    htmlLimitedBots: store.manifest.config.htmlLimitedBots,
    names: (list) => {
      if (isRscRequest(request)) {
        return false;
      }
      return finished ? undefined : namedByList(request, list);
    },
  });
}

/** How a Node.js render is answered beside what it sends (`InvokeInput`). */
export interface Invocation {
  /** The route's own answer to a render that fails before it sends anything. */
  readonly onFailure?: FailureAnswer | undefined;
  /** The status the response starts at, for a render that reads it. */
  readonly status?: number | undefined;
}

/** Values Next.js supplies only when the page and router left these fields unset (send-payload.ts). */
const PAGE_DEFAULTS = { 'content-type': HTML_CONTENT_TYPE, 'cache-control': NEVER_STORED };

/** Only the Pages Router's Node handlers share the router's ServerResponse. */
export function pagesHeadersFor(
  input: RoutedInput,
  store: Store,
  { resolved: { route }, headers, status }: Routed,
): PagesHeaders | undefined {
  if (
    (headers === undefined && status === undefined) ||
    input.app.entries[route] === undefined ||
    input.edge.entries[route] !== undefined
  )
    return undefined;
  const kind = kindsOf(store).get(route);
  if (kind !== 'pages' && kind !== 'pages-api') return undefined;
  return new PagesHeaders(
    headers ?? new Headers(),
    store,
    input.initURL,
    kind === 'pages' ? PAGE_DEFAULTS : undefined,
  );
}

/**
 * Render a route whole, through whichever runtime it was built for; a Node.js render is answered
 * as `how` says when it fails, and starts at the status `how` gives.
 */
export function invokeEntry(
  input: RoutedInput,
  entry: Entry,
  url: string | undefined,
  how: Invocation = {},
): Promise<Response> {
  const invocation = {
    request: input.request,
    url,
    requestMeta: baseRequestMeta(input),
    waitUntil: input.waitUntil,
  };
  return entry.kind === 'edge'
    ? input.run(() => invokeEdgeHandler({ ...invocation, handler: entry.handler }))
    : invokeNodeHandler({
        ...invocation,
        status: input.pagesHeaders === undefined ? undefined : input.rewriteStatus,
        ...how,
        handler: input.pagesHeaders?.wrap(entry.handler) ?? entry.handler,
        run: input.run,
      });
}

/** A prerender's body as the build wrote it, under the headers it recorded and the type given. */
export function staticResponse(
  store: Store,
  prerender: Prerender,
  contentType: string,
  status: number,
): Response {
  // A build may write a route handler's `204` too, with the empty body it answered with.
  const body =
    prerender.body === undefined || NULL_BODY_STATUSES.has(status)
      ? null
      : store.readBlob(prerender.body.sha256);
  return new Response(body, {
    status,
    headers: prerenderHeaders(prerender, contentType),
  });
}

/**
 * The headers of a route handler's answer that say how its body travelled, which `next start` does
 * not send from 16.4.5 on (`FORBIDDEN_HEADERS`, `server/send-response.ts`), a body its cache holds
 * included: it answers a prerendered route by handing the recorded body and headers to that same
 * `sendResponse`.
 */
const CONTENT_LENGTH = 'content-length';
const ROUTE_FRAMING_HEADERS = ['content-encoding', CONTENT_LENGTH, 'transfer-encoding'] as const;

/**
 * A route handler's body as the build wrote it (`staticResponse`), without the framing its headers
 * recorded. Next.js records a route's answer as it was handed back (`export/routes/app-route.js`):
 * one that hands a `fetch` on unchanged is stored as the bytes Node.js's Fetch decoded, under the
 * coding they arrived with and their encoded length. Sent under those, a client fails to decode the
 * body, and on a connection kept for the next request the length ends the answer early and leaves
 * the rest to be read as another answer (GHSA-pc58-hwjq-p385). As in `next start`, a route that
 * compressed its own body is sent as plain bytes, and compressing is left to the server in front.
 * A generation's record is filtered so already (`generationResponseHeaders`); a page's headers
 * describe a document the build rendered itself, and are left as they are.
 */
export function routeBodyResponse(
  store: Store,
  prerender: Prerender,
  contentType: string,
  status: number,
): Response {
  const response = staticResponse(store, prerender, contentType, status);
  for (const name of ROUTE_FRAMING_HEADERS) {
    response.headers.delete(name);
  }
  return response;
}

/**
 * Where an answer complete from the cache came from, as Next.js says it (`x-nextjs-cache`): `HIT`
 * from the cache, `STALE` from it while it is regenerated, `MISS` rendered for the request. Its own
 * server sets it on a page answered whole, and not on one a resume completes; in minimal mode it
 * leaves the header to the platform (`build/templates/app-page.ts`).
 */
export const NEXT_CACHE_HEADER = 'x-nextjs-cache';
export type NextCacheState = 'HIT' | 'STALE' | 'MISS';

export function withCacheState(response: Response, state: NextCacheState): Response {
  response.headers.set(NEXT_CACHE_HEADER, state);
  return response;
}

/**
 * The caller's answer for a request whose entry's record did not come in time, where the entry is
 * rendered at a miss (`GenerationSource.onRenderLeft`): a render for the request is `MISS`, as
 * Next.js's own server says of a page it rendered for one, which minimal mode leaves to the
 * platform. An answer that says where it came from already — the build's own page, `HIT` — is left
 * as it is.
 */
export function answeredAtMiss(response: Response): Response {
  return response.headers.has(NEXT_CACHE_HEADER) ? response : withCacheState(response, 'MISS');
}

/**
 * Another origin's answer to a rewrite that leads there, as the origin gave it but for the headers
 * under the prefix the platform keeps for its own (`PLATFORM_HEADER_PREFIX`): the runtime says what
 * it has to say to the edge, and to itself, on the answer, and none of it is another origin's word.
 */
export async function externalRewrite(request: Request, target: URL): Promise<Response> {
  const headers = stripPlatformHeaders(request.headers);
  headers.delete('host');
  let response: Response;
  try {
    response = await fetchRewrite(target, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
      // Ended when the client leaves, whatever the method, as `next start` ends the request it
      // proxies (`proxy-request.js`): left to run, the origin works for nobody. On Workers this ends
      // nothing: workerd leaves the signal of an incoming request out of what is asked in its turn
      // (`request_signal_passthrough`), and a Function's date is from before it has one.
      signal: request.signal,
    });
  } catch {
    releaseStream(request.body, 'rewrite failed: handler body unused');
    // A name that does not resolve, a refused connection, a handshake that failed: the target is
    // unreachable, which is not the application failing. Left to propagate it would leave the
    // top-level catch reporting this app's own 500.
    return new Response('rewrite target unavailable', { status: HTTP_BAD_GATEWAY });
  }
  const answer = new Response(response.body, response);
  // The names chosen first: deleting from the iterator's own Headers would skip entries.
  const platform = [...answer.headers.keys()].filter((name) =>
    name.startsWith(PLATFORM_HEADER_PREFIX),
  );
  for (const name of platform) {
    answer.headers.delete(name);
  }
  return answer;
}

/** A plain 404, for a request that names nothing the deployment has. */
export function notFoundResponse(): Response {
  return new Response('Not Found', { status: HTTP_NOT_FOUND });
}

/**
 * The 404 Next.js answers a miss with when no page is rendered for it — a file under
 * `_next/static`, or a read by an image, a script or a font — with the headers its router sends
 * that miss (`server/lib/router-server.ts`). Without a `Cache-Control` of its own the edge would
 * give it `private, no-store` instead of Next.js's.
 */
export function plainNotFoundResponse(): Response {
  return new Response('Not Found', {
    status: HTTP_NOT_FOUND,
    headers: { 'cache-control': NEVER_STORED, 'content-type': 'text/plain; charset=utf-8' },
  });
}

export function prerenderHeaders(prerender: Prerender, contentType: string): Headers {
  const headers = new Headers();
  const initial = Object.entries(prerender.initialHeaders ?? {});
  for (const [name, value] of initial) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    } else {
      headers.set(name, value);
    }
  }
  headers.set('content-type', contentType);
  return headers;
}

/** The headers a document is served with: what the render recorded, minus the resume marker. */
export function documentHeaders(recorded: Readonly<Record<string, string>>): Headers {
  const headers = new Headers(recorded);
  headers.delete(POSTPONED_HEADER);
  headers.set('content-type', HTML_CONTENT_TYPE);
  headers.set('cache-control', 'private, no-store');
  return headers;
}

/**
 * Send the available shell without waiting for the continuation's headers. Its status is already
 * committed when the continuation arrives: a failed resume must fail the stream, never append an
 * error page to a successful document. A cancelled reader also releases a response arriving later.
 * It holds its own end for what is still out there (`withWritesLanded`).
 */
export function concatShell(
  shell: Uint8Array,
  rest: Promise<Response>,
): ReadableStream<Uint8Array> {
  const state: {
    reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    cancelled: boolean;
    ended: boolean;
    reason: unknown;
  } = { reader: undefined, cancelled: false, ended: false, reason: undefined };
  // Observe a rejection even when nobody has pulled the continuation yet.
  async function prepare(): Promise<{ ok: true } | { ok: false; error: unknown }> {
    try {
      const response = await rest;
      if (state.cancelled || !response.ok) {
        const { body } = response;
        if (body !== null) {
          void body.cancel(state.reason).catch(() => {
            // A body already closed or failed has nothing left to release.
          });
        }
        if (!state.cancelled) {
          throw new Error(`next-runtime: resume answered ${response.status}`);
        }
      } else {
        state.reader = response.body?.getReader();
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }
  const ready = prepare();
  const end: HeldEnd = {
    get open() {
      return !state.ended;
    },
    landed: undefined,
  };
  async function finish(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    state.ended = true;
    await end.landed?.();
    if (!state.cancelled) {
      controller.close();
    }
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(shell);
    },
    async pull(controller) {
      const outcome = await ready;
      if (state.cancelled) {
        return;
      }
      if (!outcome.ok) {
        controller.error(outcome.error);
        return;
      }
      if (state.reader === undefined) {
        await finish(controller);
        return;
      }
      const { done, value } = await state.reader.read();
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cancel may run while read is pending
      if (state.cancelled) {
        return;
      }
      if (done) {
        await finish(controller);
      } else {
        controller.enqueue(value);
      }
    },
    cancel(reason: unknown) {
      state.cancelled = true;
      state.reason = reason;
      return state.reader?.cancel(reason);
    },
  });
  return withHeldEnd(body, end);
}

export interface ResumeInput {
  readonly input: RoutedInput;
  readonly handler: NodeHandler;
  /** The state to resume from; absent for a page complete at render time. */
  readonly postponed: string | undefined;
  readonly url?: string | undefined;
  /** The request Next.js sees; the routed request, stripped of the platform's headers, by default. */
  readonly request?: Request | undefined;
  /** Route parameters for a resume no routing named them for (`resumeParametersOf`). */
  readonly params?: RenderParameters['params'] | undefined;
}

/** Render what the prerender left out; the response body is the suffix only. */
export function resume(r: ResumeInput): Promise<Response> {
  const request =
    r.request ??
    new Request(r.input.request, { headers: stripPlatformHeaders(r.input.request.headers) });
  const { parameters } = r.input;
  const params = r.params ?? parameters?.params;
  return invokeNodeHandler({
    handler: r.handler,
    request,
    url: r.url,
    requestMeta: {
      ...baseRequestMeta(r.input),
      ...(r.postponed !== undefined && {
        postponed: r.postponed,
        ...(params !== undefined && { params: resolvedParams(params) }),
        ...(parameters !== undefined && { query: copyValues(parameters.query) }),
      }),
    },
    waitUntil: r.input.waitUntil,
    run: r.input.run,
  });
}

/** A `HEAD` is answered with the response's status and headers alone, whatever produced it. */
export function withoutBody(request: Request, response: Response): Response {
  if (request.method !== 'HEAD' || response.body === null) {
    return response;
  }
  // Released, not awaited: a stalled cancellation must not hold back completed headers.
  releaseStream(response.body, 'HEAD: body not sent');
  return new Response(null, response);
}

// How long a response waits for the host to record what its request invalidated, from the moment the
// request asked for it: kept beside what holds the response for it (`InvalidatedTags`).
export { INVALIDATIONS_RECORDED_WITHIN_MS } from './cache/context.ts';

/**
 * The headers a response tells the edge its request's invalidations under: the tags of one kind,
 * and beside them the revision that bounds them.
 */
interface InvalidationHeaders {
  readonly tags: string;
  readonly revision: string;
}

/** For what the request invalidated at once, and for what it invalidated with a window. */
const AT_ONCE: InvalidationHeaders = {
  tags: INVALIDATED_TAGS_HEADER,
  revision: INVALIDATED_REVISION_HEADER,
};
const WINDOWED: InvalidationHeaders = {
  tags: WINDOWED_TAGS_HEADER,
  revision: WINDOWED_REVISION_HEADER,
};
const INVALIDATION_HEADERS = [
  AT_ONCE.tags,
  AT_ONCE.revision,
  WINDOWED.tags,
  WINDOWED.revision,
  PUBLISHED_ROUTES_HEADER,
];

/**
 * Say `told` on `headers` under `names`: nothing for no tags, and no revision where none bounds
 * them.
 */
function tellInvalidated(
  headers: Headers,
  names: InvalidationHeaders,
  told: { readonly tags: ReadonlySet<string>; readonly revision: number | undefined },
): void {
  if (told.tags.size === 0) {
    return;
  }
  headers.set(names.tags, invalidatedTagsValue(told.tags));
  if (told.revision !== undefined) {
    headers.set(names.revision, String(told.revision));
  }
}

/**
 * `response`, telling the edge the tags the request invalidated at once
 * (`INVALIDATED_TAGS_HEADER`): every one the host recorded before its headers were written — those
 * it recorded while they waited (`INVALIDATIONS_RECORDED_WITHIN_MS`), a Server Action's as a route
 * handler's: Next.js runs a route handler's revalidations behind its response, and an action's page
 * renders while the host records what the action invalidated (`invalidateOnce`). And, under a
 * header of their own, the ones it invalidated with a window (`WINDOWED_TAGS_HEADER`): never under
 * the first, which tells the edge they are expired, and has the page a window leaves stale rendered
 * before it is served. Never what the application said under any of those names, which are the
 * platform's to say.
 */
export function withInvalidatedTags(response: Response, invalidated: InvalidatedTags): Response {
  const { windowed, published } = invalidated;
  const said = INVALIDATION_HEADERS.some((name) => response.headers.has(name));
  // A network error (`Response.error()`, status 0) has no headers to carry anything on.
  if (
    response.status === 0 ||
    (!said && published === undefined && invalidated.tags.size === 0 && windowed.tags.size === 0)
  ) {
    return response;
  }
  return withHeadersChanged(response, (headers) => {
    for (const name of INVALIDATION_HEADERS) {
      headers.delete(name);
    }
    tellInvalidated(headers, AT_ONCE, invalidated);
    tellInvalidated(headers, WINDOWED, windowed);
    if (published !== undefined)
      headers.set(PUBLISHED_ROUTES_HEADER, publishedRoutesValue(published));
  });
}

/**
 * How long the end of a response waits for the cache writes its request handed over behind it
 * (`RequestWrites`): past this its body ends all the same, and the writes go on in `waitUntil` as
 * they did. Shorter than a write waits for the one of its key ahead of it (`WRITE_PATIENCE_MS`).
 *
 * 4.5 s from 2026-10-28, 2 s until then. Measured on a host that day, a first render's publish
 * held its response's end 1.0–1.6 s with nothing else running, and under a full run's load
 * outlasted the 2 s: the request after the response, in another isolate, found the entry's lease
 * held, rendered the page itself, and answered a document of its own. Only the end waits, and only
 * while a write is out; the first byte is the same.
 */
export const WRITES_LAND_WITHIN_MS = 4500;

/**
 * `response`, ending only once the cache writes its request handed over have landed
 * (`RequestWrites`), or `WRITES_LAND_WITHIN_MS` have gone by. The bytes pass as they come: the
 * first byte is not held, the end is. A response without a body ends with its headers, so those
 * wait instead — a redirect, or a `204`, that the request wrote behind — where any write is out.
 *
 * A body of a stated length ends at its last byte for whoever reads it, whatever its stream does
 * after, and writes can be handed over until that byte — the Node bridge answers once the headers
 * are committed — so the response goes without one, and its end is the stream's. It is made from
 * the response itself, which keeps what a runtime holds of one beside its status and headers: on
 * workerd, a body the application encoded itself (`encodeBody: 'manual'`).
 *
 * But a shipped file a host sends as the edge sends one keeps its length (`keepsItsLength`): the
 * edge answers a file with it whatever the request wrote, and nothing of the file waits on a write.
 * Its end still waits for them, as every answer's does.
 *
 * A body the runtime writes itself waits at its own end (`endAfter`), rather than be piped through a
 * stream that does.
 */
export async function withWritesLanded(
  response: Response,
  writes: RequestWrites,
): Promise<Response> {
  if (response.body === null) {
    await writes.landed(WRITES_LAND_WITHIN_MS);
    return response;
  }
  // Reading the bytes of a captured GET cannot enqueue any more writes.
  // Forward the fixed body directly unless a separate data write needs its end.
  if (!writes.pending && isBufferedGet(response.body)) {
    await writes.landed(WRITES_LAND_WITHIN_MS);
    response.headers.delete(CONTENT_LENGTH);
    return response;
  }
  const landed = (): Promise<void> => writes.landed(WRITES_LAND_WITHIN_MS);
  const body = endAfter(response.body, landed)
    ? response.body
    : response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: landed }));
  const held = new Response(body, response);
  if (!keptItsLength(response)) {
    held.headers.delete(CONTENT_LENGTH);
  }
  return held;
}
