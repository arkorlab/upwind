import {
  documentRewriteEntry,
  judgesRedirectsAhead,
  manifestAfterMiddleware,
  type ProjectManifest,
  rootRewriteEntry,
  type RouteEntry,
} from '@stayingupwind/core/manifest';
import {
  BYPASS_COOKIE_NAMES,
  bypassForHolds,
  hasBypassCookie,
  isAnonymousDocumentNavigation,
  PREFETCH_HINT_HEADERS,
  RSC_HEADER,
} from '@stayingupwind/core/request';
import { type HostCredentials, withoutHostCredentials } from '@stayingupwind/host/credentials';
import { runtimeCacheOf } from '@stayingupwind/host/delivery';

import type { GenerationKey } from '../cache/generation-loader.ts';
import {
  MAX_REMEMBERED_PATHNAME_CHARS,
  type RewriteSeen,
  rewriteSeenKey,
  routeSuspectKey,
} from '../memory/caches.ts';
import { isDemoted } from '../preview/pointer.ts';
import type { EdgeContext } from '../strategies/context.ts';
import type { HostedDocumentInput } from './hosted-document.ts';
import { handedHeaders, type MiddlewareContinued, type MiddlewareOutcome } from './middleware.ts';
import { readsCredentials, readsForwarding } from './routing-headers.ts';

/**
 * What a hosted document's route is judged by once it is settled, for a route the build proved and
 * for a member of a class it made no shell of alike: the request as the middleware left it, the
 * record the route is served from, whether the route is off the edge, and whether Next.js would
 * serve its prerender to the request at all.
 */

/**
 * The request as the middleware left it, or as it came: what the route's conditions are judged on.
 * As it came, on the headers it was classified on (`classifiedHeaders`), which have the host's
 * credentials taken off where a rule of the application's would read one, as the middleware's
 * request has them taken off: the application's routing is never handed them.
 */
export function requestAsLeft(
  input: {
    readonly url: URL;
    readonly request: Request;
    readonly classifiedHeaders?: Headers | undefined;
  },
  middleware: MiddlewareOutcome,
): { readonly url: URL; readonly headers: Headers } {
  return middleware.kind === 'continue'
    ? { url: middleware.url, headers: middleware.requestHeaders }
    : { url: input.url, headers: input.classifiedHeaders ?? input.request.headers };
}

/**
 * What the middleware decided, marked where the redirects of `next.config` were asked of the request
 * before it ran (`MiddlewareContinued.redirectsJudged`): every caller asks them first, and runs no
 * middleware for a request one claims, which Next.js answers ahead of it. Not where the manifest
 * does not say which of its rules those are (`judgesRedirectsAhead`), a deployment from before it
 * did: they are asked of the request as the middleware left it as well, as they always were.
 */
export function afterRedirects<Outcome extends { readonly kind: string }>(
  outcome: Outcome,
  manifest: ProjectManifest,
): Outcome {
  return outcome.kind === 'continue' && judgesRedirectsAhead(manifest)
    ? { ...outcome, redirectsJudged: true }
    : outcome;
}

/**
 * The manifest whose rules claim the request as the middleware left it, or as it came: without the
 * redirects where the middleware ran, which Next.js asks before it and of nothing it made of the
 * request (`afterRedirects`). For the rules alone: what is kept by the manifest is kept by the
 * deployment's own.
 */
export function manifestAsLeft(
  manifest: ProjectManifest,
  middleware: MiddlewareOutcome | undefined,
): ProjectManifest {
  return middleware?.kind === 'continue' ? manifestAfterMiddleware(manifest) : manifest;
}

/**
 * Whether the middleware left the request's headers as it was handed them — the request's own,
 * without the host's credentials (`withoutHostCredentials`) — every one with the value it had, and
 * none added. A cookie it set for the render counts as a change, as Next.js's router reads the
 * request with it.
 */
export function headersLeftAlone(
  asked: Headers,
  left: Headers,
  credentials: HostCredentials,
): boolean {
  const handed = withoutHostCredentials(new Headers(asked), credentials);
  let names = 0;
  for (const [name, value] of left) {
    if (handed.get(name) !== value) {
      return false;
    }
    names += 1;
  }
  return names === [...handed.keys()].length;
}

/** The shared forwarded view for a changed middleware request and a shell-less member lookup. */
export function headersAfterMiddleware(
  input: { readonly request: Request; readonly edge: Pick<EdgeContext, 'host' | 'forwarding'> },
  middleware: MiddlewareOutcome,
): Headers | undefined {
  return middleware.kind === 'continue' &&
    (middleware.rewritten ||
      !headersLeftAlone(
        input.request.headers,
        middleware.requestHeaders,
        input.edge.host.credentials,
      ))
    ? handedHeaders(input.edge, middleware.requestHeaders)
    : undefined;
}

/** Only after raw Flight intent: confirm the headers the Function actually receives. */
export function middlewareRequestsFlight(
  edge: EdgeContext,
  middleware: MiddlewareContinued,
  routedHeaders: Headers | undefined,
): boolean {
  return (routedHeaders ?? handedHeaders(edge, middleware.requestHeaders)).get(RSC_HEADER) === '1';
}

/**
 * The record to read for a route: when the deployment has a runtime cache, the route an entry
 * in it, and the policy serves from records. A validation request proves the build's shell and
 * reads none.
 */
export function generationKeyOf(
  input: { readonly manifest: ProjectManifest; readonly edge: EdgeContext },
  entry: RouteEntry,
): GenerationKey | undefined {
  const { manifest } = input;
  const scope = manifest.cache;
  if (scope === undefined || entry.cache === undefined || input.edge.validated) {
    return undefined;
  }
  if (runtimeCacheOf(input.edge.policy).generations !== 'on') {
    return undefined;
  }
  return { scopeId: scope.scopeId, entryId: entry.cache.entryId };
}

/**
 * Why a route the manifest proves is not to be split here, if it is not: demoted on the pointer —
 * the host has the word, which every isolate reads — or condemned in this isolate, until that word
 * arrives. Both under the route's own name: the pointer lookup checked the client's pathname, and a
 * class shell goes under its template, a rewrite target under the pathname rewritten to.
 */
export function offTheEdge(
  edge: EdgeContext,
  entry: Pick<RouteEntry, 'pathname'>,
): 'demoted' | 'suspect' | undefined {
  const { demotedRoutes } = edge;
  // Tested before the clock is read: a pointer that demotes nothing costs this and nothing more.
  if (demotedRoutes !== undefined && isDemoted(demotedRoutes, entry.pathname, edge.runtime.now())) {
    return 'demoted';
  }
  const key = routeSuspectKey(edge.projectId, edge.manifestId, entry.pathname);
  return edge.runtime.memory.suspects.get(key) === true ? 'suspect' : undefined;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** A single lookup, even when a broader prefix would also match. */
function prefixFor(manifest: ProjectManifest, pathname: string) {
  const single = manifest.documentRewriteHint;
  if (single !== undefined) return matchesPrefix(pathname, single.fromPrefix) ? single : undefined;
  if (manifest.documentRewriteHints === undefined) return;
  let best: ProjectManifest['documentRewriteHint'];
  for (const hint of manifest.documentRewriteHints) {
    if (
      (best === undefined || hint.fromPrefix.length > best.fromPrefix.length) &&
      matchesPrefix(pathname, hint.fromPrefix)
    )
      best = hint;
  }
  return best;
}

/** A prefix predicts only a concrete, individually indexed page with a resumable generation. */
function prefixHintEntry(input: HostedDocumentInput): RouteEntry | undefined {
  const { manifest, url, request, edge } = input;
  const { pathname } = url;
  if (pathname.length > MAX_REMEMBERED_PATHNAME_CHARS || edge.privateDelivery) return undefined;
  const hint = prefixFor(manifest, pathname);
  if (hint === undefined) return undefined;

  if (
    !isAnonymousDocumentNavigation(request.method, request.headers) ||
    edge.host.credentials.headers.some((name) => request.headers.has(name))
  )
    return undefined;
  return documentRewriteEntry(manifest, hint.toPrefix + pathname.slice(hint.fromPrefix.length));
}

/** The existing root hint admits navigations whose middleware can choose a locale from a cookie. */
function rootHintEntry({ request, manifest }: HostedDocumentInput): RouteEntry | undefined {
  const { headers } = request;
  return request.method === 'GET' &&
    headers.get('sec-fetch-dest') === 'document' &&
    headers.get('sec-fetch-mode') === 'navigate' &&
    PREFETCH_HINT_HEADERS.every((name) => !headers.has(name))
    ? rootRewriteEntry(manifest)
    : undefined;
}

/** A cold navigation can overlap one record read with middleware, which still decides what is served. */
export function rewriteHintTarget(
  input: HostedDocumentInput,
  seen: RewriteSeen | undefined,
): { readonly entry: RouteEntry; readonly pathname: string; readonly guessed: true } | undefined {
  const { manifest, classification, edge } = input;
  const pathname = input.url.pathname;
  if (
    seen !== undefined ||
    (pathname === '/'
      ? manifest.rootRewriteHint === undefined
      : manifest.documentRewriteHint === undefined &&
        manifest.documentRewriteHints === undefined) ||
    classification.kind !== 'passthrough' ||
    classification.reason !== 'route-not-proved'
  )
    return undefined;

  const entry = pathname === '/' ? rootHintEntry(input) : prefixHintEntry(input);
  if (entry === undefined || offTheEdge(edge, entry) !== undefined) return undefined;
  if (generationKeyOf(input, entry) === undefined) return undefined;
  // Claim before starting the read. Even if middleware redirects every visitor, concurrent and
  // subsequent requests share the same bound as a learned rewrite (one memo lifetime).
  edge.runtime.memory.rewritesSeen.set(rewriteSeenKey(edge.manifestId, pathname), {
    kind: 'hint-attempted',
  });
  return { entry, pathname: entry.pathname, guessed: true };
}

/** Fixed cookie names, matched only at a Set-Cookie boundary, including after an Expires comma. */
// eslint-disable-next-line security/detect-non-literal-regexp -- Fixed core cookie-name list.
const MIDDLEWARE_BYPASS_COOKIE = new RegExp(
  // eslint-disable-next-line unicorn/prefer-string-raw -- Avoid a new module startup tag call.
  `(?:^|,)\\s*(?:${BYPASS_COOKIE_NAMES.join('|')})\\s*=`,
  'u',
);

type BypassConditions = NonNullable<RouteEntry['bypassFor']>;
const bypassReaders = new WeakMap<
  BypassConditions,
  { readonly credentials: HostCredentials; readonly reads: boolean }
>();

/** Normalize only conditions forwarding can change, caching the condition scan with the manifest. */
function bypassHeaders(
  edge: EdgeContext,
  conditions: BypassConditions | undefined,
  headers: Headers,
): Headers {
  if (conditions === undefined) return headers;
  const { credentials } = edge.host;
  const known = bypassReaders.get(conditions);
  const reads =
    known?.credentials === credentials
      ? known.reads
      : conditions.some(
          (condition) => readsCredentials(condition, credentials) || readsForwarding(condition),
        );
  if (known?.credentials !== credentials) bypassReaders.set(conditions, { credentials, reads });
  return reads ? handedHeaders(edge, headers) : headers;
}

/**
 * Whether Next.js itself would not serve the prerender to this request (`bypassFor`), or the
 * request is in draft mode.
 *
 * The two are the same thing said twice, because `next build` says it only once: it records
 * `bypassFor` for an App Router page and nothing for a Pages Router one, whose draft is entered
 * through the same two cookies. The classification read the cookies the client sent; these are
 * the ones the middleware left, which it is free to set itself.
 *
 * The user-agent condition `next build` writes from `htmlLimitedBots` is asked of the bounded judge
 * the classification asks, not run as the application wrote it, and not of a page the build
 * finished (`bypassForHolds`); every other condition is run as Next.js's router runs it, at a cost
 * its shape does not bound.
 */
export function bypassed(
  input: { readonly manifest: ProjectManifest; readonly edge: EdgeContext },
  entry: RouteEntry,
  left: ReturnType<typeof requestAsLeft>,
  middleware: MiddlewareOutcome,
): boolean {
  // The recovery cookie is edge-owned and deliberately removed from the application's view.
  if (hasBypassCookie(left.headers)) {
    return true;
  }
  if (
    middleware.kind === 'continue' &&
    middleware.setCookie !== undefined &&
    MIDDLEWARE_BYPASS_COOKIE.test(middleware.setCookie)
  ) {
    return true;
  }
  const headers =
    middleware.kind === 'continue'
      ? bypassHeaders(input.edge, entry.bypassFor, left.headers)
      : left.headers;
  return bypassForHolds(entry, left.url, headers, input.manifest);
}
