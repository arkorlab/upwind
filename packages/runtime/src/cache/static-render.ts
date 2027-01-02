import type { RouteEntryKind } from '@stayingupwind/core/cache';

import type { NodeHandler } from '../app-module.ts';
import { type BodyRead, captureGet } from '../capture-get.ts';
import { render404 } from '../error-pages.ts';
import { invokeNodeHandler, type Run } from '../node-bridge.ts';
import type { StaticRouteParameters } from '../route-parameters.ts';
import { type CapturedRender, type CaptureMeta, renderCaptured } from './capture.ts';
import { asRegeneration } from './context.ts';
import type { FirstBody } from './first-body.ts';
import type { HeldTags } from './held-tags.ts';
import type { AttemptReason } from './host.ts';
import type { RegenerationInput } from './regenerate.ts';
import { type StaticRender, staticPageRender } from './static-pages.ts';

/**
 * A static render of an entry: the render a regeneration publishes (`regenerate.ts`), and the one a
 * capture hands to the edge whole (`capture-invoke.ts`). Next.js is asked for the entry's pathname
 * in minimal mode, with a request of the render's own — no cookies, no body, no query, and of the
 * headers only the host and those Next.js lets an ISR render see — and what the render produced is
 * kept off what Next.js hands the platform (`renderCaptured`) rather than answered.
 */

/** Headers every static render is given, as a browser navigation carries them. */
const STATIC_REQUEST_HEADERS: Readonly<Record<string, string>> = {
  accept: 'text/html,application/xhtml+xml',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
};
/** Next.js's own scoping of its minimal-mode response cache to one invocation. */
const INVOCATION_HEADER = 'x-invocation-id';
/**
 * How Next.js is told that a regeneration was asked for rather than come due: the header it
 * compares against the build's own token (`checkIsOnDemandRevalidate`, `api-utils/index.ts`). It
 * is what `getStaticProps` reads as `revalidateReason: 'on-demand'`, where a render without it
 * reads `'stale'` however the regeneration came about.
 */
const ON_DEMAND_HEADER = 'x-prerender-revalidate';
// Next.js uses this origin during static export (export/routes/app-route.ts,
// cleanURL). Native fallbacks use their own origin partition.
const BUILD_ORIGIN = 'http://localhost:3000';

/**
 * The reasons that are somebody asking — `revalidate()`, and an invalidation of a tag — which the
 * render is told of through its regeneration context (Route Handlers) or header (pages).
 */
const ON_DEMAND_REASONS: ReadonlySet<AttemptReason> = new Set<AttemptReason>([
  'invalidated',
  'manual',
]);
const HTTP_SERVER_ERROR = 500;

/** What a static render renders, of which request, and in what context. */
export interface StaticRenderInput extends StaticRouteParameters {
  /** A configured native origin or a live GET (null), only for unbuilt native entries. */
  readonly fallbackOrigin?: string | null | undefined;
  /** The request that asked, for its host and the headers the render may see. */
  readonly request: Request;
  readonly handler: NodeHandler;
  readonly kind: RouteEntryKind;
  readonly firstBody?: FirstBody | undefined;
  /** The entry's pathname: what the render is asked for. */
  readonly pathname: string;
  /** The request headers Next.js lets the render see (`allowHeader`); none by default. */
  readonly allowHeader?: readonly string[] | undefined;
  /** The build's token, for a render somebody asked for (`ON_DEMAND_HEADER`); none by default. */
  readonly onDemandToken?: string | undefined;
  /** The render's own id, which Next.js scopes its response cache to (`INVOCATION_HEADER`). */
  readonly invocationId: string;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** The context the render runs in. */
  readonly run: Run;
}

/** What a static render came to. */
export interface StaticRendering {
  /** The request the render was given. */
  readonly request: Request;
  /** What it produced, as a cache keeps it; `undefined` where Next.js answered the render instead. */
  readonly captured: CapturedRender | undefined;
  /** The status the render's response answered with. */
  readonly answered: number | undefined;
  /** Cookies or content coding require the visitor's request. */
  readonly privateRoute: boolean;
}

/**
 * The URL a static render is handed: the entry's pathname, with the parameters routing would name
 * in its query where there are any (`StaticRenderInput.parameters`).
 */
function staticUrl(input: StaticRenderInput): string {
  const pathname = input.renderPathname ?? input.pathname;
  const { parameters } = input;
  return parameters === undefined
    ? pathname
    : `${pathname}?${new URLSearchParams(parameters).toString()}`;
}

/**
 * Use the URL the native server gave the live GET. A local listener can sit
 * behind a proxy. Substituting its address would bypass that proxy.
 */
function routeUrl(input: StaticRenderInput, pathname: string): URL {
  if (input.fallbackOrigin !== null) {
    const origin = input.fallbackOrigin ?? BUILD_ORIGIN;
    return new URL(`${origin}${pathname}`);
  }
  if (input.request.method !== 'GET') throw new Error('A native fallback needs its live GET');
  const url = new URL(input.request.url);
  url.pathname = pathname;
  url.search = '';
  return url;
}

/** The request a static render is given: the pathname without visitor headers or query. */
function staticRequest(input: StaticRenderInput): Request {
  const pathname = input.renderPathname ?? input.pathname;
  // A shared Route Handler has no application headers in its key. Its build
  // protocol fields come from this render alone, including on a native server
  // where the visitor's headers have not passed through the edge.
  if (input.kind === 'app-route') {
    const url = routeUrl(input, pathname);
    return new Request(url, {
      headers: {
        ...STATIC_REQUEST_HEADERS,
        host: url.host,
        [INVOCATION_HEADER]: input.invocationId,
      },
    });
  }
  const url = new URL(pathname, input.request.url);
  const headers = new Headers(STATIC_REQUEST_HEADERS);
  if (input.allowHeader !== undefined) {
    for (const name of input.allowHeader) {
      const value = input.request.headers.get(name);
      if (value !== null) {
        headers.set(name, value);
      }
    }
  }
  const host = input.request.headers.get('host');
  if (host !== null) headers.set('host', host);
  headers.set(INVOCATION_HEADER, input.invocationId);
  // Pages get their revalidateReason from this header. A Route Handler
  // can copy request headers into its public response. Keep its refresh
  // instruction in the regeneration context instead.
  if (input.onDemandToken !== undefined) {
    headers.set(ON_DEMAND_HEADER, input.onDemandToken);
  }
  return new Request(url, { headers });
}

/** Record a Pages miss on this capture alone, leaving the actual error render unchanged. */
function notFoundFor({ page }: CaptureMeta): typeof render404 {
  if (page === undefined) return render404;
  return (request, response, parsedUrl) => {
    page.missing = true;
    return render404(request, response, parsedUrl);
  };
}

/**
 * Render the entry statically and keep what a cache would; nothing is answered. A Pages Router
 * render that ends in `notFound: true` asks for `render404` here as on a visitor's request, and
 * what it writes is what is kept: without it, the line of text Next.js ends with was kept, and
 * served, in place of the application's not-found page.
 */
export async function renderStatically(input: StaticRenderInput): Promise<StaticRendering> {
  if (input.renderPathname === null) {
    throw new Error('A static render needs an addressable request path');
  }
  const request = staticRequest(input);
  const read: BodyRead = {};
  let answered: number | undefined;
  const invoke = async (meta: CaptureMeta): Promise<Response> => {
    // Only percent-sensitive App renders with configured rewrites supply this callback. It resolves
    // the synthetic static request in memory, preserving destination extras without visitor data.
    const query = input.prepareQuery === undefined ? undefined : await input.prepareQuery(request);
    const response = await invokeNodeHandler({
      handler: input.handler,
      captureGet: input.kind === 'app-route' ? (get, url) => captureGet(get, url, read) : undefined,
      request,
      url: staticUrl(input),
      requestMeta: {
        minimalMode: true,
        relativeProjectDir: '.',
        initURL: request.url,
        render404: notFoundFor(meta),
        ...(input.routeParams !== undefined && { params: input.routeParams }),
        ...(query !== undefined && { query }),
        ...meta.requestMeta,
      },
      waitUntil: input.waitUntil,
      run: input.run,
      expectNoResponse: meta.expectNoResponse,
    });
    answered = response.status;
    return response;
  };
  let privateRoute = false;
  let captured: CapturedRender | undefined;
  try {
    captured = await renderCaptured(
      input.kind,
      invoke,
      () => {
        privateRoute = true;
      },
      input.firstBody,
    );
    return { request, captured, answered, privateRoute };
  } finally {
    read.done?.(captured !== undefined);
  }
}

/**
 * A render that failed: one that threw — which the bridge answers with a server error — or that
 * answered one. What an expired entry's generation is kept answering for (`renderFailed`).
 */
export class RenderFailureError extends Error {
  constructor(status: number, options?: ErrorOptions) {
    super(`the render answered ${String(status)}`, options);
    this.name = 'RenderFailureError';
  }
}

/**
 * Render the entry statically (`renderStatically`) and keep what a cache would; nothing is
 * answered. The render's reads are a regeneration's (`asRegeneration`), each noted under the tags
 * it was judged under (`HeldTags`). An on-demand render tells pages through the build token
 * and Route Handlers through the regeneration context (`ON_DEMAND_REASONS`).
 */
export async function renderForRegeneration(
  input: RegenerationInput,
  attemptId: string,
  held: HeldTags,
  firstBody?: FirstBody,
): Promise<StaticRender | 'private-route' | undefined> {
  const { target } = input;
  const onDemand = ON_DEMAND_REASONS.has(target.reason);
  const refreshRoute =
    target.descriptor.kind === 'app-route' && (onDemand || target.refreshRouteData === true);
  const { request, captured, answered, privateRoute } = await renderStatically({
    request: input.request,
    handler: input.handler,
    kind: target.descriptor.kind,
    firstBody,
    fallbackOrigin: Object.hasOwn(target.descriptor, 'fallbackOrigin')
      ? input.runtime.fallbackOrigin
      : undefined,
    pathname: target.descriptor.pathname,
    parameters: target.parameters,
    routeParams: target.routeParams,
    renderPathname: target.renderPathname,
    prepareQuery: target.prepareQuery,
    allowHeader: target.allowHeader,
    onDemandToken: onDemand && !refreshRoute ? input.previewToken : undefined,
    invocationId: attemptId,
    waitUntil: input.waitUntil,
    run: (work) => {
      const kind = refreshRoute ? 'on-demand-route' : 'regeneration';
      return input.run(() => asRegeneration(() => held.run(work), kind));
    },
  });
  // A server error answered rather than kept is the render failing, as one kept is (`regenerate`):
  // not a page dynamic here, which answers what it renders, and not to be remembered as one.
  if (captured === undefined && answered !== undefined && answered >= HTTP_SERVER_ERROR) {
    throw new RenderFailureError(answered);
  }
  if (privateRoute) return 'private-route';
  if (captured === undefined) return undefined;
  return staticPageRender(input, request, captured);
}
