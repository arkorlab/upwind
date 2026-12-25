import {
  type ImagesConfig,
  type ImageSourceAddress,
  parseImageRedirect,
  redirectedSource,
} from '@stayingupwind/core/images';
import {
  findStaticFile,
  gateFor,
  isReserved,
  type ProjectManifest,
  staticFileBuildWithoutDpl,
  type StaticFileEntry,
} from '@stayingupwind/core/manifest';
import {
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_REWRITE_STATUS_HEADER,
  MIDDLEWARE_SET_COOKIE_HEADER,
  ORIGINAL_URL_HEADER,
  REDIRECTS_JUDGED_HEADER,
} from '@stayingupwind/core/paas';
import { sanitizePassthroughHeaders } from '@stayingupwind/core/request';
import { isDeadlineError, releaseStream } from '@stayingupwind/core/util';
import { withoutHostCredentials } from '@stayingupwind/host/credentials';

import { logWarn } from '../observability/logger.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { afterRedirects, headersAfterMiddleware, manifestAsLeft } from './hosted-route.ts';
import { withImagePatternRequests } from './image-pattern-requests.ts';
import { sourceRefusedUnder } from './image-source-identity.ts';
import { fetchRemote, type Followed } from './image-source-remote.ts';
import {
  abandoned,
  accepted,
  HTTP_LOOP_DETECTED,
  INTERNAL_INVALID,
  refused,
  SOURCE_FETCH_BUDGET_MS,
  SOURCE_READ,
  SOURCE_REDIRECTED,
  SOURCE_REFUSED,
  type SourceError,
  sourceLimit,
  type SourceRedirect,
  type SourceResult,
  timedOut,
} from './image-source-result.ts';
import { atSite, siteHostnameOf } from './image-source-site.ts';
import { imageWithin, releaseLateSource } from './image-stream.ts';
import { decideMiddleware, type MiddlewareContinued, middlewareMatches } from './middleware.ts';
import { readStaticFileStream, type StoredStream } from './static-file-read.ts';
import { dispatchesMade, dispatchesOf, fetchUpstream, functionOfRequest } from './upstream.ts';

export { imageSourceId } from './image-source-identity.ts';

/**
 * Where an image's source comes from, and the bytes of it.
 *
 * A file the build shipped is read from storage by its hash — a redeploy that changes the file
 * changes the hash — unless what Next.js runs ahead of its filesystem has a say on the file's own
 * path: a rule of `next.config` that claims it, or the application's middleware when its matchers
 * cover it. Next.js's optimizer asks its router for a source, and a file the middleware guards on
 * a request for the file is guarded behind the optimizer too; such a file is `gated`, and what it
 * amounts to is this deployment's answer for that path rather than the file itself. Any other
 * pathname of the application is asked of its Worker — a route handler that draws images, say —
 * and an absolute URL of the internet, each with the limits Next.js's own optimizer applies
 * (`fetchInternalImage`, `fetchExternalImage`). None of the client's headers travel with these:
 * the optimized image goes into a shared cache, so it has to be what an anonymous visitor would
 * have been given. Its cancellation still ends work nobody remains to read.
 */

/** What stands between the optimizer and a shipped file's path, if anything. */
type BlobGate = 'none' | 'reserved' | 'middleware';

export type ImageSource =
  | {
      readonly kind: 'blob';
      readonly file: StaticFileEntry;
      readonly href: string;
      readonly gate: BlobGate;
    }
  | { readonly kind: 'local'; readonly href: string }
  | { readonly kind: 'remote'; readonly href: string };

const HTTP_BAD_REQUEST = 400;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_INTERNAL_ERROR = 500;

/** A pathname parsed the way Next.js parses one: against a placeholder origin it never uses. */
const LOCAL_BASE = 'https://n';

/** The pathname as the loader encoded it, without the query the optimizer ignores for a file. */
function localPathname(href: string): string {
  return new URL(href, LOCAL_BASE).pathname;
}

/**
 * The source has no visitor's address, country or scheme to put back on its otherwise anonymous
 * request: what it answers is kept for every visitor, whichever scheme the one asking came over.
 */
const ANONYMOUS = {
  clientIp: undefined,
  clientCountry: undefined,
  clientScheme: undefined,
  logCorrelationId: undefined,
};

function anonymousSource(edge: EdgeContext): EdgeContext {
  return { ...edge, forwarding: { ...edge.forwarding, ...ANONYMOUS } };
}

/**
 * The gate on a shipped file's path, decided on the request the application would see for it and
 * before anything is served: a cached result is keyed by it, so a file kept under one path is
 * not handed out under another the middleware has a say on. Validation proves what is stored and
 * skips the middleware, as it does everywhere.
 */
function blobGate(edge: EdgeContext, manifest: ProjectManifest, href: string): BlobGate {
  const request = localRequest(edge, href);
  const url = new URL(request.url);
  if (isReserved(manifest, url, request.headers, true)) {
    return 'reserved';
  }
  if (!edge.validated && middlewareMatches(anonymousSource(edge), manifest, url, request.headers)) {
    return 'middleware';
  }
  return 'none';
}

/**
 * The file the build shipped at a source's path, as the deployment the optimizer's request names
 * (`dpl`) is answered with it — Next.js's loader puts the document's own on the optimizer's URL. A
 * build kept from the deployment before that answers only its own deployment's `dpl` (`dplOnly`)
 * is no file of a request naming another, or none: its path is this deployment's, and its routing
 * answers it, as it answers a request for the path (`staticFileBuildWithoutDpl`). A name both
 * builds have that is no content hash keeps the bytes the deployment before gave it beside this
 * build's (`previous`): a request naming that deployment is answered with those, as a request for
 * the file naming it is (`classifyStaticFile`), and its result is kept under their hash, not
 * under this build's. Any other build is the source whichever deployment the request names.
 */
function shippedSource(
  manifest: ProjectManifest,
  pathname: string,
  dpl: string | undefined,
): StaticFileEntry | undefined {
  const entry = findStaticFile(manifest, pathname);
  if (entry === undefined || dpl === entry.deploymentId) {
    return entry;
  }
  const { previous } = entry;
  const shared = entry.immutable && entry.dplOnly !== true;
  if (!shared && previous !== undefined && previous.deploymentId === dpl) {
    return { ...previous, immutable: false };
  }
  return staticFileBuildWithoutDpl(entry, manifest.deployment.dplId);
}

export function resolveImageSource(
  edge: EdgeContext,
  manifest: ProjectManifest,
  params: ImageSourceAddress,
  dpl: string | undefined,
): ImageSource {
  if (params.isAbsolute) {
    return { kind: 'remote', href: params.href };
  }
  const file = shippedSource(manifest, localPathname(params.href), dpl);
  if (file === undefined) {
    return { kind: 'local', href: params.href };
  }
  return { kind: 'blob', file, href: params.href, gate: blobGate(edge, manifest, params.href) };
}

/**
 * Why the source `params` name is refused before anything is fetched or kept: one of the
 * application's own — no file the build shipped (`resolveImageSource`) — of a route the build
 * declared a gate for (`gateFor`), as the source's request would be routed. What the optimizer
 * makes of a source is kept for every visitor, and every answer of a gated route is its gate's — so
 * such a source is refused in the words Next.js's optimizer has for an internal source that is no
 * image. `undefined` for any other source, and for every source of a deployment that declares no
 * gate, which is asked nothing more. Throws where the source's route cannot be found within what
 * the edge spends testing the application's patterns (`PatternBudgetExceededError`).
 */
export function gatedSourceRefusal(
  edge: EdgeContext,
  manifest: ProjectManifest,
  params: ImageSourceAddress,
  dpl?: string,
): SourceError | undefined {
  if (
    manifest.gates === undefined ||
    params.isAbsolute ||
    shippedSource(manifest, localPathname(params.href), dpl) !== undefined
  ) {
    return undefined;
  }
  const request = localRequest(edge, params.href);
  return gateFor(manifest, new URL(request.url), request.headers) === undefined
    ? undefined
    : { status: HTTP_BAD_REQUEST, message: INTERNAL_INVALID, requests: 0 };
}

/** Whether a source's result is the file itself, kept for as long as the file is. */
export function isContentAddressed(source: ImageSource): boolean {
  return source.kind === 'blob' && source.gate === 'none';
}

/**
 * The request the application sees for a source of its own: a bare GET at its own host, as
 * Next.js's optimizer makes one — at that host however the source spells its path. Resolved as a
 * URL, a path a parser reads as opening with two slashes names a host of its own
 * (`/\other.example/a.png`, or a tab between the slashes), and Next.js's router takes no host from
 * a path. So the request is the path and query the source resolves to, which the file is looked up
 * by (`localPathname`), at the host, as every request the edge forwards is (`forwardedUrl`).
 */
function localRequest(edge: EdgeContext, href: string, signal?: AbortSignal): Request {
  const { pathname, search } = new URL(href, LOCAL_BASE);
  return new Request(`https://${edge.forwarding.previewHost}${pathname}${search}`, {
    headers: {
      'x-forwarded-host': edge.forwarding.previewHost,
      'x-forwarded-proto': 'https',
      via: '1.1 arkor-edge',
    },
    redirect: 'manual',
    ...(signal !== undefined && { signal }),
  });
}

/**
 * The file the build shipped where a middleware rewrite lands a source, as a request rewritten to
 * it is served (`shippedFileAt`, in `hosted-static-file.ts`): the build a request naming no
 * deployment is answered with. `undefined` where the rewrite names no file.
 */
function shippedSourceAt(manifest: ProjectManifest, url: URL): StaticFileEntry | undefined {
  const entry = findStaticFile(manifest, url.pathname);
  return entry === undefined
    ? undefined
    : staticFileBuildWithoutDpl(entry, manifest.deployment.dplId);
}

/**
 * A source's request as the middleware left it, with the Worker told the middleware ran — and the
 * status it gave its rewrite, which the Worker answers the route under as one it ran the middleware
 * for itself (`MIDDLEWARE_REWRITE_STATUS_HEADER`), and the cookies it set, which the route reads as
 * the client's own: Next.js's router puts them on the request for the route a middleware rewrote
 * to (`resolve-routes.js`), and a passthrough hands them on so too (`markMiddlewareDone`).
 */
function rewrittenRequest(
  edge: EdgeContext,
  original: Request,
  middleware: MiddlewareContinued,
): Request {
  // Without what no application is handed, as a passthrough's request goes without it
  // (`buildPassthroughRequest`): the edge's own headers, which tell the Worker what to do, whether
  // the middleware named one among the request's or answered with one, the middleware protocol's,
  // and the host's credentials. Under the forwarding headers `localRequest` sends: the client's
  // address, country and scheme are no source's.
  const headers = withoutHostCredentials(
    sanitizePassthroughHeaders(middleware.requestHeaders, { ...edge.forwarding, ...ANONYMOUS }),
    edge.host.credentials,
  );
  headers.set(MIDDLEWARE_DONE_HEADER, '1');
  headers.set(ORIGINAL_URL_HEADER, original.url);
  if (middleware.redirectsJudged === true) {
    headers.set(REDIRECTS_JUDGED_HEADER, '1');
  }
  if (middleware.rewriteStatus !== undefined) {
    headers.set(MIDDLEWARE_REWRITE_STATUS_HEADER, String(middleware.rewriteStatus));
  }
  if (middleware.setCookie !== undefined) {
    headers.set(MIDDLEWARE_SET_COOKIE_HEADER, middleware.setCookie);
  }
  return new Request((middleware.written ?? middleware.url).href, {
    headers,
    redirect: 'manual',
    signal: original.signal,
  });
}

/** What a source of the application's own is fetched with. */
interface LocalContext {
  readonly edge: EdgeContext;
  readonly config: ImagesConfig;
  /** For the tables that say which app Worker a path is in, where the build split them. */
  readonly manifest: ProjectManifest;
  /** The optimizer's caller: no source or fallback remains wanted after it leaves. */
  readonly signal: AbortSignal;
  /** When the source's budget is spent: by the middleware, by its fetch, by where it leads. */
  readonly deadline: number;
}

/**
 * What the application answered for a source of its own, by its Worker or its middleware. A redirect
 * says where the source is (`fetchImageSource`); any other answer that is not ok is refused under its
 * own status, as Next.js's optimizer refuses it (`fetchInternalImage`).
 */
function answered(
  response: Response,
  config: ImagesConfig,
  requests: number,
): SourceResult | SourceRedirect {
  const location = redirectedSource(response, LOCAL_BASE);
  if (location !== undefined) {
    releaseStream(response.body, SOURCE_REDIRECTED);
    return { kind: 'redirect', location, requests };
  }
  if (!response.ok) {
    releaseStream(response.body, SOURCE_REFUSED);
    return refused(response.status, INTERNAL_INVALID, requests);
  }
  return accepted(response, sourceLimit(config), INTERNAL_INVALID, requests);
}

/** A source from the application's Worker, `earlier` requests having been made for it already. */
async function fetchLocal(
  local: LocalContext,
  request: Request,
  earlier: number,
): Promise<SourceResult | SourceRedirect> {
  const { edge, config, signal } = local;
  if (signal.aborted) {
    return abandoned(earlier);
  }
  // A budget the middleware spent is a timed-out source, not a request sent and abandoned.
  const budgetMs = local.deadline - edge.runtime.now();
  if (budgetMs <= 0) {
    return timedOut(earlier);
  }
  // To the Worker the manifest's tables place the path in, as a passthrough is sent: one dispatch,
  // where the first Worker would only have named the one that holds it.
  const fn = functionOfRequest(edge.app, local.manifest, request);
  // A source past its budget is let go, not left rendering behind the refusal: nobody reads it.
  const controller = new AbortController();
  const signalled = new Request(request, {
    signal: AbortSignal.any([signal, controller.signal]),
  });
  const answer = fetchUpstream(edge.runtime, edge.app, signalled, {
    function: fn,
    scopeId: local.manifest.cache?.scopeId,
  });
  let response: Response;
  try {
    response = await imageWithin(answer, signal, budgetMs, SOURCE_READ);
  } catch (error) {
    controller.abort(error);
    releaseLateSource(answer);
    // Two where the Worker the first named failed, or was still out when the budget ran out: the
    // deadline's error is its own, so the dispatch is what says how far it got.
    const requests = earlier + dispatchesMade(answer);
    return isDeadlineError(error)
      ? timedOut(requests)
      : refused(HTTP_BAD_REQUEST, INTERNAL_INVALID, requests);
  }
  // Two where a split deployment's first Worker named the one that holds the source.
  return answered(response, config, earlier + dispatchesOf(response));
}

/** A shipped file from storage; its size is known, so one past the limit is refused unread. */
async function readBlob(
  local: LocalContext,
  file: StaticFileEntry,
  requests: number,
): Promise<SourceResult> {
  const { edge, config, signal } = local;
  if (signal.aborted) {
    return abandoned(requests);
  }
  const budgetMs = local.deadline - edge.runtime.now();
  if (budgetMs <= 0) {
    return timedOut(requests);
  }
  const refusedUnder = sourceRefusedUnder(file.status);
  if (refusedUnder !== undefined) {
    return refused(refusedUnder, INTERNAL_INVALID, requests);
  }
  if (file.byteLength > sourceLimit(config)) {
    return refused(HTTP_PAYLOAD_TOO_LARGE, INTERNAL_INVALID, requests);
  }
  // Storage's requests are the source's as well: the blob Worker's, the bucket's, or both.
  const stopped = new AbortController();
  const progress = {
    signal: AbortSignal.any([signal, stopped.signal]),
    requests: 0,
    ownsDeadline: true as const,
  };
  const pending = readStaticFileStream(edge, file, progress);
  let read: StoredStream;
  try {
    read = await imageWithin(pending, signal, budgetMs, SOURCE_READ);
  } catch (error) {
    stopped.abort(error);
    releaseLateSource(pending);
    const spent = requests + progress.requests;
    if (local.signal.aborted) {
      return abandoned(spent);
    }
    if (isDeadlineError(error)) {
      return timedOut(spent);
    }
    // The bucket failed, where the blob Worker did not answer with the bytes: Next.js's answer for
    // a source it could not fetch, rather than an exception that fails the whole request.
    logWarn('image source read failed', {
      sha256: file.sha256,
      detail: error instanceof Error ? error.message : String(error),
    });
    return refused(HTTP_INTERNAL_ERROR, INTERNAL_INVALID, spent);
  }
  const spent = requests + read.requests;
  if (read.body === undefined) {
    return refused(HTTP_BAD_REQUEST, INTERNAL_INVALID, spent);
  }
  return {
    kind: 'ok',
    source: { body: read.body, cacheControl: null, etag: `"${file.sha256}"`, requests: spent },
  };
}

/**
 * The shipped file a source the middleware let on is answered with: the file itself, or the one
 * shipped where it rewrote the source to (`shippedSourceAt`). None where the Worker answers it —
 * a path the rewrite names no file at, or a request the middleware changed, by its path or by its
 * headers, that a rule ahead of the filesystem claims as it left it (greptile): Next.js's router
 * runs its `beforeFiles` rewrites after the middleware, as a document's route is looked up after
 * it (`hostedEntry`). A request it left as it came was judged by the gate already (`blobGate`), and
 * the redirects by that alone (`manifestAsLeft`).
 */
function shippedAfterMiddleware(
  local: LocalContext,
  source: Extract<ImageSource, { kind: 'blob' }>,
  request: Request,
  middleware: MiddlewareContinued,
): StaticFileEntry | undefined {
  const routed = headersAfterMiddleware({ request, edge: local.edge }, middleware);
  const rules = manifestAsLeft(local.manifest, middleware);
  if (routed !== undefined && isReserved(rules, middleware.url, routed, true)) {
    return undefined;
  }
  return middleware.rewritten ? shippedSourceAt(local.manifest, middleware.url) : source.file;
}

/**
 * A file the build shipped, from storage — once what Next.js runs ahead of its filesystem has had
 * its say on the file's own path, as it has on a request for the file. A rule of `next.config`
 * that claims the path before the filesystem makes the Worker's answer the source. The
 * middleware, when its matchers cover the path, sees it as an anonymous visitor asks for it: what
 * it lets through is the file; a path it rewrites to is the file shipped there, from storage as a
 * request rewritten to it is served — the Worker carries none of `_next/static` — and any other
 * path is asked of the Worker, which is told the middleware ran, as is a request it changed that a
 * rule ahead of the filesystem claims (`shippedAfterMiddleware`); a status the middleware gave its
 * rewrite is the answer's, whether a file's (`sourceRefusedUnder`) or the Worker's
 * (`rewrittenRequest`); what it answers itself is the source as the Worker's own answer would be
 * (`answered`). A middleware whose own Worker failed is asked of the application's
 * (`decideMiddleware`), which carries none of `_next/static` and could not answer for the file
 * itself. When the edge still cannot say what the middleware decided — both failed, or it rewrote
 * to another origin — the Worker is asked for the file's path and runs the middleware itself, as it
 * does for a document. The middleware and all that follows it, a retry of a failed one included,
 * share the budget a source has (`LocalContext.deadline`).
 */
async function fetchBlob(
  local: LocalContext,
  source: Extract<ImageSource, { kind: 'blob' }>,
  earlier: number,
): Promise<SourceResult | SourceRedirect> {
  const { edge } = local;
  const request = localRequest(edge, source.href, local.signal);
  if (source.gate === 'reserved') {
    return fetchLocal(local, request, earlier);
  }
  if (source.gate === 'none') {
    return readBlob(local, source.file, earlier);
  }
  const decided = await decideMiddleware(edge, request, local.deadline);
  const outcome = afterRedirects(decided.outcome, local.manifest);
  const requests = earlier + decided.dispatches;
  switch (outcome.kind) {
    case 'skipped': {
      return readBlob(local, source.file, requests);
    }
    case 'continue': {
      const ship = () => shippedAfterMiddleware(local, source, request, outcome);
      const shipped = withImagePatternRequests(requests, ship);
      if (shipped === undefined) {
        const asked = { ...local, manifest: manifestAsLeft(local.manifest, outcome) };
        return fetchLocal(asked, rewrittenRequest(edge, request, outcome), requests);
      }
      return readBlob(
        local,
        outcome.rewriteStatus === undefined
          ? shipped
          : { ...shipped, status: outcome.rewriteStatus },
        requests,
      );
    }
    case 'responded': {
      return answered(outcome.response, local.config, requests);
    }
    case 'external-rewrite':
    case 'failed': {
      return fetchLocal(local, request, requests);
    }
  }
}

/** The optimizer's request, as far as where a source leads is judged by it. */
interface SourceRequest extends Pick<LocalContext, 'manifest' | 'signal'> {
  /** The URL the client asked at, which tells the site's own from another host's (`atSite`). */
  readonly url: string;
  /** The deployment it names, where it names one (`resolveImageSource`). */
  readonly dpl: string | undefined;
}

/** A source, and the edge at the hostname of the site it is asked at. */
interface LocatedSource {
  readonly edge: EdgeContext;
  readonly source: ImageSource;
}

/**
 * Where a redirect of a source of the application's own leads: judged as the source a request names
 * is (`optimized`, in `hosted-image.ts`), a gate on its route included, but by the patterns, which
 * Next.js asks of no redirect.
 */
function redirectedTo(
  edge: EdgeContext,
  config: ImagesConfig,
  { location, requests }: SourceRedirect,
  { manifest, url, dpl }: SourceRequest,
): LocatedSource | SourceResult {
  const asked = new URL(url);
  const isOwn = (named: URL): boolean => siteHostnameOf(edge.host, named, asked) !== undefined;
  const target = parseImageRedirect(location, config, isOwn);
  if (target.kind === 'invalid') {
    return refused(HTTP_BAD_REQUEST, target.errorMessage, requests);
  }
  return withImagePatternRequests(requests, () => {
    const { sourceEdge, params } = atSite(edge, target, asked);
    const gated = gatedSourceRefusal(sourceEdge, manifest, params, dpl);
    return gated === undefined
      ? { edge: sourceEdge, source: resolveImageSource(sourceEdge, manifest, params, dpl) }
      : { kind: 'error', error: { ...gated, requests } };
  });
}

/**
 * A source, from wherever it is and wherever its redirects lead, followed as Next.js's optimizer
 * follows them: up to the configured count, of which one that leads to the internet has what is left
 * (`fetchRemote`). All of it within the budget of one source.
 */
export async function fetchImageSource(
  edge: EdgeContext,
  config: ImagesConfig,
  source: ImageSource,
  request: SourceRequest,
): Promise<SourceResult> {
  const { manifest, signal, url } = request;
  const deadline = edge.runtime.now() + SOURCE_FETCH_BUDGET_MS;
  let at: LocatedSource = { edge, source };
  let requests = 0;
  for (let hops = config.maximumRedirects; ; hops -= 1) {
    if (signal.aborted) {
      return abandoned(requests);
    }
    const answer = await fetchAt(
      at,
      { config, manifest, signal, deadline, url },
      { hops, earlier: requests },
    );
    if (answer.kind !== 'redirect') {
      return answer;
    }
    ({ requests } = answer);
    if (hops === 0) {
      return refused(HTTP_LOOP_DETECTED, INTERNAL_INVALID, requests);
    }
    const next = redirectedTo(at.edge, config, answer, request);
    if ('kind' in next) {
      return next;
    }
    at = next;
  }
}

/** One place a source is asked for at, and what it answers: the source, or where that is instead. */
function fetchAt(
  { edge, source }: LocatedSource,
  context: Omit<LocalContext, 'edge'> & Pick<SourceRequest, 'url'>,
  followed: Followed,
): Promise<SourceResult | SourceRedirect> {
  switch (source.kind) {
    case 'blob': {
      const asked = source.gate === 'middleware' ? anonymousSource(edge) : edge;
      return fetchBlob({ ...context, edge: asked }, source, followed.earlier);
    }
    case 'local': {
      const asked = localRequest(edge, source.href, context.signal);
      return fetchLocal({ ...context, edge }, asked, followed.earlier);
    }
    case 'remote': {
      return fetchRemote({ ...context, edge }, source.href, followed);
    }
  }
}
