import type { ShellEncoding } from '@stayingupwind/core/artifact';
import {
  type ConfiguredHeaders,
  foldedHeadersFor,
  type ProjectManifest,
  type RouteEntry,
} from '@stayingupwind/core/manifest';
import type { LinkLaying, MiddlewareResult } from '@stayingupwind/core/paas';
import {
  EDGE_DEBUG_HEADER,
  EDGE_VALIDATED_HEADER,
  filterShellResponseHeaders,
  manifestIdPrefix,
  NO_STORE_CACHE_CONTROL,
  removeSharedCacheOverrides,
  varyOn,
} from '@stayingupwind/core/request';
import { replaceLegacyRecoverySource, type WireEncoding } from '@stayingupwind/host/splice';

import { serverTiming, type ServerTimingEntry } from '../observability/server-timing.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { acceptsNonce, applyNonceToHeaders, cspMarkers, mintCspNonce } from './csp-nonce.ts';
import { applyCspReporting } from './csp-reporting-headers.ts';
import type { DocumentInput } from './document.ts';
import { mergeScopedMiddlewareHeaders } from './responses.ts';

/** The headers a composed document goes out under: what it is, how it is encoded, who answered. */

const CACHE_CONTROL_HEADER = 'cache-control';
const CSP_HEADER = 'content-security-policy';
const SERVER_TIMING_HEADER = 'server-timing';
const CONTENT_ENCODING_HEADER = 'content-encoding';
const NEXT_CACHE_HEADER = 'x-nextjs-cache';
const LINK_HEADER = 'link';
export const ACCEPT_ENCODING_HEADER = 'accept-encoding';
export const USER_AGENT_HEADER = 'user-agent';
/**
 * The whole point of this response is that the shell reaches the client before the origin answers.
 * A response the runtime is left to compress is buffered by its compressor until there is enough
 * input to emit a block — which, for a PPR document, is when the continuation finally arrives. So
 * the runtime is never allowed to compress this response: the body is declared already encoded
 * (`encodeBody: 'manual'`), and what goes on the wire is one of four things. The bytes as they are,
 * when the client accepts nothing else. A shell compressed ahead of time at the highest quality
 * with the suffix framed behind it (see `@stayingupwind/host/splice`), the intended path — and, for
 * brotli when the application resumes the document and the client is one known to undo two codings
 * (`layered-clients.ts`), that same stream inside a second brotli layer that compresses the suffix
 * (`br, br`, see `live-compression.ts`). Or, when no such rendering can be used, the document
 * compressed on the way out and flushed every few kilobytes (`live-compression.ts` again), which
 * costs CPU per response but never holds a byte.
 */
export const IDENTITY_ENCODING = 'identity';
/**
 * Brotli applied twice, listed in the order applied (RFC 9110 §8.4): the rendering's stream, then
 * the layer that compresses its suffix. A client that chains its decoders undoes both, the outer
 * first; accepting `br` does not say a client does, so its user agent has to
 * (`layered-clients.ts`).
 */
const LAYERED_BROTLI_ENCODING = 'br, br';
/**
 * A document a resume completes holds what the application rendered for this one request, so
 * nothing may keep it — which is also what Next.js sends such a page with. `no-transform` tells any
 * intermediary the same thing `encodeBody: 'manual'` tells workerd.
 */
const RESUMED_DOCUMENT_CACHE_CONTROL = `${NO_STORE_CACHE_CONTROL}, no-transform`;
/**
 * A document complete without a resume is the same bytes for every visitor — the build's, or the
 * generation's — so the browser may keep it, as long as it asks again before using it: nothing here
 * is ever answered from a browser's cache unasked. What `no-cache` buys over `no-store` is the
 * back/forward cache, which Safari and Firefox refuse a `no-store` page and keep this one in.
 */
const COMPLETE_DOCUMENT_CACHE_CONTROL = 'private, no-cache, no-transform';
const NO_STORE_DIRECTIVE = 'no-store';

/** Whether a `cache-control` value has `no-store` among its directives. */
function saysNoStore(value: string): boolean {
  const directives = value.split(',').map((directive) => directive.split('=', 1)[0]?.trim());
  return directives.some((directive) => directive?.toLowerCase() === NO_STORE_DIRECTIVE);
}

/** Whether recorded headers carry a `cache-control` with `no-store` among its directives. */
function recordedNoStore(recorded: Readonly<Record<string, string>>): boolean {
  return Object.entries(recorded).some(
    ([name, value]) => name.toLowerCase() === CACHE_CONTROL_HEADER && saysNoStore(value),
  );
}

/**
 * What a composed document may be kept as: `no-store` for one a resume completes, and for one
 * whose recorded headers — the route's, or the generation's — say `no-store` themselves, as do the
 * headers a rule of `next.config` that matched the request sets (`recorded` holds both, the rules'
 * before the headers a shell does not carry, `cache-control` among them, are taken out), or whose
 * middleware's answer does as it let the request through (`middleware`: the merged response leaves
 * a middleware's `cache-control` out, so this is where it is heard); `no-cache` for any other
 * document complete without a resume. And `no-store` for every document of a project whose
 * delivery is private (`privateDelivery`): the back/forward cache `no-cache` lets a browser keep a
 * page in would bring a private page back by a history traversal once the host no longer lets its
 * visitor through, without the request the host would refuse.
 */
export function documentCacheControl(
  document: {
    readonly complete: boolean;
    readonly privateDelivery: boolean;
    readonly middleware?: Headers | undefined;
  },
  recorded: readonly Readonly<Record<string, string>>[],
): string {
  const noStore =
    document.privateDelivery ||
    saysNoStore(document.middleware?.get(CACHE_CONTROL_HEADER) ?? '') ||
    recorded.some((headers) => recordedNoStore(headers));
  return !noStore && document.complete
    ? COMPLETE_DOCUMENT_CACHE_CONTROL
    : RESUMED_DOCUMENT_CACHE_CONTROL;
}

/**
 * Name the shell's own render-blocking resources on `Link`, beside whatever the origin named.
 *
 * The values were read from the shell when the route was proved, and deduplicated against the
 * origin's `Link` there, so this is a join and a concatenation — the serving path never looks
 * inside a shell. A browser can start the stylesheet with the headers rather than after parsing
 * its way to it, and Cloudflare's Early Hints cache, when the zone has it on, replays them as a
 * `103` before this Worker runs at all.
 *
 * Not for a project that mints CSP nonces. Its policy is the one likely to name a nonce under
 * `style-src`, and a header-borne preload has no nonce to carry — it cannot be minted at proof
 * time and a `103` is sent before there is a response to mint one for. The opt-in is the whole
 * criterion, exactly as it is for using a pre-compressed rendering.
 *
 * Nor for a URI that answers with more than one thing: one the application's middleware matched,
 * whatever it did with this request. Nor for shadow validation, which answers on a live pathname
 * with a candidate nobody has promoted.
 */
function applyPreloads(headers: Headers, header: DocumentHeaderInput): void {
  const { entry, edge } = header;
  if (entry.preloads === undefined || edge.cspNonce) {
    return;
  }
  // Not for a URI that answers with more than one thing. A URI a middleware matched can answer
  // differently for the next visitor — it let this request through, and nothing here can say what
  // it would do with a cookie this one did not carry. Cloudflare's Early Hints cache is keyed by
  // the URI alone, so one visitor's `103` is replayed to the next, naming a stylesheet they were
  // never sent to.
  if (header.middleware !== undefined) {
    return;
  }
  // Nor for a validation request. It asks for the candidate on the pathname live visitors use, and
  // the `103` cache would keep what a deployment nobody has promoted — or one about to be turned
  // down — named on it. Validation leaves nothing in a shared cache; this is one of those.
  if (edge.validated) {
    return;
  }
  const added = entry.preloads.join(', ');
  const advertised = headers.get(LINK_HEADER);
  headers.set(
    LINK_HEADER,
    advertised === null || advertised === '' ? added : `${advertised}, ${added}`,
  );
}

/** Where the shell came from and how the document goes out. */
export interface ShellDelivery {
  readonly source: string;
  readonly lookupMs: number;
  /** The `content-encoding` the client negotiated — applied twice when `outbound` is `layered`. */
  readonly encoding: ShellEncoding | typeof IDENTITY_ENCODING;
  /** What the splice puts on the wire: a pre-compressed head, or the bytes as they are. */
  readonly wire: WireEncoding;
  /**
   * What happens to the wire on the way out. `none`: it goes as it is — identity, or a rendering's
   * single layer. `live`: the wire is identity but the encoding is not, so the document is
   * compressed on the way out. `layered`: a brotli rendering's wire goes inside a second brotli
   * layer that compresses the suffix; only ever for a document the application resumes.
   */
  readonly outbound: 'none' | 'live' | 'layered';
  /**
   * The client's user agent chose between `layered` and `none` (`layered-clients.ts`), so the
   * response varies by it as it does by `accept-encoding`.
   */
  readonly variesByAgent: boolean;
}

/**
 * What reading the route's delivery record cost: a served record's own lookup, with where it came
 * from (`memory`, `cache-api`, `kv`), or the lookup that found none to serve, with why (`no-record`,
 * `corrupt`, `unsupported`, `record-unavailable`), the build's shell answering in its place.
 */
export interface RecordTiming {
  readonly lookupMs: number;
  readonly description: string;
}

/** `enc=` on `x-arkor-edge`, and the metric's encoding: which of the four paths answered. */
export function encodingMarker(shell: ShellDelivery): string {
  switch (shell.outbound) {
    case 'live': {
      return `${shell.encoding}-live`;
    }
    case 'layered': {
      return `${shell.encoding}-${shell.encoding}`;
    }
    case 'none': {
      return shell.encoding;
    }
  }
}

/** The `content-encoding` the body goes out under. */
function contentEncodingOf(shell: ShellDelivery): string {
  return shell.outbound === 'layered' ? LAYERED_BROTLI_ENCODING : shell.encoding;
}

export interface DocumentHeaderInput {
  readonly entry: RouteEntry;
  /** A complete document never has a recovery script appended. */
  readonly complete: boolean;
  /** The shell and configured headers already prepared before starting its continuation. */
  readonly headers: Headers;
  readonly edge: EdgeContext;
  /** The shell strategy that answered, named on `x-arkor-edge` beside where the bytes came from. */
  readonly strategyId: string;
  readonly shell: ShellDelivery;
  /**
   * The nonce minted for the document (`documentNonce`), which its policies are given here;
   * `undefined` for a document the edge stamps none into.
   */
  readonly nonce: string | undefined;
  /** What `x-arkor-edge` says about the document beyond the shell that answered it. */
  readonly hosted: string;
  /** What the application's middleware set, when the edge ran it and it let the request on. */
  readonly middleware: Extract<MiddlewareResult, { kind: 'continue' }> | undefined;
  /** How the middleware's `Link` meets the one the document is prepared with (`documentLinkLaying`). */
  readonly linkLaying: LinkLaying;
  /**
   * Where a hosted application's document complete without a resume came from, as Next.js says it
   * (`x-nextjs-cache`): `HIT` from the cache, `STALE` from it while it is regenerated. Its own
   * server says nothing of a page a resume completes, and neither is anything said here then.
   */
  readonly nextCache: 'HIT' | 'STALE' | undefined;
  /** What the document may be kept as (`documentCacheControl`). */
  readonly cacheControl: string;
  /** The delivery record read for the route, if one was. */
  readonly record: RecordTiming | undefined;
}

/**
 * Whether the policies a document goes out under have somewhere for a nonce (`acceptsNonce`): those
 * prepared for it (`replayedDocumentHeaders`) — the build's, with the rules `next.config` matched on
 * this request laid over them — and what the middleware set laid over those, as `documentHeaders`
 * lays it, where one of its own replaces the document's. Nothing else that function does changes a
 * policy but the recovery script's hash, which has no say in where a nonce goes; so this is asked
 * before the document's resume is dispatched, which is handed the nonce it renders with.
 */
function takesNonce(
  headers: Headers,
  edge: EdgeContext,
  middleware: DocumentHeaderInput['middleware'],
): boolean {
  if (middleware === undefined) {
    return acceptsNonce(headers);
  }
  const laid = new Headers(headers);
  // Only its policies are read here, which no laying of a `Link` changes.
  mergeScopedMiddlewareHeaders(laid, middleware.responseHeaders, edge.forwarding, 'over');
  return acceptsNonce(laid);
}

/** What of a document says whether the edge mints it a nonce, and whether its policy takes one. */
type Stamped = Pick<DocumentInput, 'edge' | 'entry' | 'generation' | 'middleware'>;

/**
 * Whether a document is one the edge may stamp a nonce into; see `documentNonce` below.
 *
 * Only a route the runtime cache has an entry for — for a hosted build, nearly every prerender —
 * and so the build's own shell of such a route as well, validation included: a validation
 * compares a document of a project that opted in with the nonces taken out. A route without an
 * entry goes out as its build wrote it, opt-in or no. And a gate's shell, whatever entry serves
 * it (`gatedEntryOf`): a render every visitor is answered, whose nonce would be every visitor's.
 */
function mintsNonce({ edge, entry, generation }: Stamped): boolean {
  return edge.cspNonce && (entry.cache !== undefined || generation?.gate !== undefined);
}

/**
 * The nonce a document goes out with, where it is one the edge stamps (`mintsNonce`) and the policy
 * it goes out under has somewhere for one (`takesNonce`): minted before its resume is dispatched,
 * which is handed it to render with (`continuationRequest`). That policy is known by then — the
 * build's, narrowed by the rules `next.config` matched on this request, and replaced where the
 * middleware set one of its own — and minting is a draw of sixteen random bytes, which puts nothing
 * in front of the shell: it was drawn ahead of the first byte all along.
 */
export function documentNonce(input: Stamped, headers: Headers): string | undefined {
  if (!mintsNonce(input)) {
    return undefined;
  }
  const middleware = input.middleware?.kind === 'continue' ? input.middleware : undefined;
  return takesNonce(headers, input.edge, middleware) ? mintCspNonce() : undefined;
}

/**
 * What the folded rules give each route (`foldedHeadersFor`), worked out once per manifest and
 * route in this isolate: the same few rules, judged against the same pathname, on every request.
 */
type FoldedByRoute = Map<string, Readonly<Record<string, string>>>;
const foldedByManifest = new WeakMap<ProjectManifest, FoldedByRoute>();

export function foldedHeadersOf(
  manifest: ProjectManifest,
  pathname: string,
): Readonly<Record<string, string>> | undefined {
  if (manifest.foldedHeaderRules === undefined) {
    return undefined;
  }
  let routes = foldedByManifest.get(manifest);
  if (routes === undefined) {
    routes = new Map();
    foldedByManifest.set(manifest, routes);
  }
  let folded = routes.get(pathname);
  if (folded === undefined) {
    folded = foldedHeadersFor(manifest, pathname) ?? {};
    routes.set(pathname, folded);
  }
  return folded;
}

const asSetByManifest = new WeakMap<ProjectManifest, ProjectManifest>();

/**
 * `manifest` with its folded rules as the application set them: each its pattern and its headers,
 * without the form a deploy lays beside them for a document a resume completes (`documentHeaders`).
 * What a document complete in itself, which no recovery script follows, is laid with. Made once
 * per manifest in this isolate.
 */
export function foldedAsSet(manifest: ProjectManifest): ProjectManifest {
  const rules = manifest.foldedHeaderRules;
  if (rules === undefined) {
    return manifest;
  }
  let asSet = asSetByManifest.get(manifest);
  if (asSet === undefined) {
    asSet = {
      ...manifest,
      foldedHeaderRules: rules.map(({ sourceRegex, headers }) => ({ sourceRegex, headers })),
    };
    asSetByManifest.set(manifest, asSet);
  }
  return asSet;
}

/**
 * The application's headers before middleware, from those recorded with what is served — the
 * route's, or the generation's the runtime cache answered with; reused after checking its final
 * recovery policy.
 */
export function replayedDocumentHeaders(
  recorded: Readonly<Record<string, string>>,
  rules: ConfiguredHeaders,
): Headers {
  const headers = new Headers(filterShellResponseHeaders(Object.entries(recorded)));
  // The rules judged now, in their own order, over what was folded in at deployment: the later
  // of two rules naming one header wins, as in the application's own router.
  const configured = filterShellResponseHeaders(Object.entries(rules.headers));
  for (const [name, value] of Object.entries(configured)) {
    headers.set(name, value);
  }
  return headers;
}

/**
 * How the middleware's `Link` meets the one a document is prepared with (`replayedDocumentHeaders`)
 * from what was recorded and the rules judged on this request (`rules`). Ahead of it where it is
 * the page's own: the preloads React named as the page rendered, which Next.js appends after what
 * its router collected (`app-page-runtime.ts`). In its place where routing may have put it there,
 * as Next.js's router keeps the middleware's in place of a rule's (`resolve-routes.ts`): a rule
 * judged on this request that names one, laid over the page's as the document was prepared, or a
 * rule naming one that a build the edge does not route folded into what it recorded
 * (`foldedHeaderRules`), where the two cannot be told apart. Which routes such a rule was folded
 * into is not judged here: any one of them takes the page's too, as every `Link` did before the
 * page's went out beside the middleware's. Of a middleware that names none, or an empty one, which
 * Next.js's router skips, nothing is looked at.
 */
export function documentLinkLaying(
  manifest: ProjectManifest,
  rules: Readonly<Record<string, string>>,
  middleware: { readonly kind: string; readonly responseHeaders?: Headers } | undefined,
): LinkLaying {
  if (
    middleware?.kind !== 'continue' ||
    (middleware.responseHeaders?.get(LINK_HEADER) ?? '') === ''
  ) {
    return 'ahead';
  }
  // Judged, a rule's names are lower case (`headerRulesFor`); folded, as the application wrote them.
  if (Object.hasOwn(rules, LINK_HEADER)) return 'over';
  const folded = manifest.foldedHeaderRules?.some(({ headers }) =>
    Object.keys(headers).some((name) => name.toLowerCase() === LINK_HEADER),
  );
  return folded === true ? 'over' : 'ahead';
}

/** Only the final enforcing policy of a document that may append recovery is rotated. */
function currentRecoveryPolicy(headers: Headers, complete: boolean): void {
  if (complete) return;
  const policy = headers.get(CSP_HEADER);
  if (policy === null) return;
  const current = replaceLegacyRecoverySource(policy);
  if (current !== policy) headers.set(CSP_HEADER, current);
}

/**
 * A middleware that times its own work says so in `Server-Timing` as well, and the merge set its
 * list in place of the edge's. Both stand, in one header: what the application measured, then what
 * the request waited on at the edge. One the middleware set empty is no list of its own, and the
 * edge's goes out alone.
 */
function joinServerTiming(headers: Headers, middlewareHeaders: Headers, timing: string): void {
  const own = middlewareHeaders.get(SERVER_TIMING_HEADER)?.trim();
  if (own !== undefined) {
    headers.set(SERVER_TIMING_HEADER, own === '' ? timing : `${own}, ${timing}`);
  }
}

/**
 * `Server-Timing`: what the document waited on, in the order it came to — the pointer, the
 * manifest, the middleware, the record — and where the shell came from. `pre` is cumulative from
 * native handler entry until prerequisite reads were ready, not another cost beside ptr/man.
 * `mwd` is the native subrequest-to-headers interval inside the outer `mw` interval. A boundary
 * the host did not provide is left out. These overlap and use Cloudflare's I/O clock; synchronous
 * CPU can read as zero. Nothing waits on a timing, and none is added to infer total TTFB.
 */
function timingEntries(header: DocumentHeaderInput): ServerTimingEntry[] {
  const { timings } = header.edge;
  const entries: ServerTimingEntry[] = [];
  if (timings.pointerMs !== undefined) {
    entries.push({ name: 'ptr', durationMs: timings.pointerMs });
  }
  if (timings.manifestMs !== undefined) {
    entries.push({ name: 'man', durationMs: timings.manifestMs });
  }
  if (timings.manifestOnlyMs !== undefined) {
    entries.push({ name: 'mf', durationMs: timings.manifestOnlyMs });
  }
  if (timings.policyMs !== undefined) {
    entries.push({ name: 'pol', durationMs: timings.policyMs });
  }
  if (timings.prerequisiteMs !== undefined) {
    entries.push({ name: 'pre', durationMs: timings.prerequisiteMs });
  }
  if (timings.middlewareMs !== undefined) {
    entries.push({ name: 'mw', durationMs: timings.middlewareMs });
  }
  if (timings.middlewareDispatchMs !== undefined) {
    entries.push({ name: 'mwd', durationMs: timings.middlewareDispatchMs });
  }
  if (header.record !== undefined) {
    const { lookupMs, description } = header.record;
    entries.push({ name: 'rec', durationMs: lookupMs, description });
  }
  entries.push({
    name: 'shell',
    durationMs: header.shell.lookupMs,
    description: header.shell.source,
  });
  return entries;
}

export function documentHeaders(header: DocumentHeaderInput): Headers {
  const { entry, edge, shell, headers, nonce } = header;
  headers.set('content-type', entry.shell.contentType);
  if (header.nextCache !== undefined) {
    headers.set(NEXT_CACHE_HEADER, header.nextCache);
  }
  headers.set(CACHE_CONTROL_HEADER, header.cacheControl);
  // `identity` names no coding only where a client says what it accepts (RFC 9110 §12.5.3). On a
  // response, no coding is said by sending no `content-encoding` at all.
  const coding = contentEncodingOf(shell);
  if (coding === IDENTITY_ENCODING) {
    headers.delete(CONTENT_ENCODING_HEADER);
  } else {
    headers.set(CONTENT_ENCODING_HEADER, coding);
  }
  const timing = serverTiming(timingEntries(header));
  headers.set(SERVER_TIMING_HEADER, timing);
  const manifestPrefix = manifestIdPrefix(edge.manifestId);
  // `policy` lets validation assert that it exercised the candidate it asked for.
  const encoded = shell.encoding === IDENTITY_ENCODING ? '' : `;enc=${encodingMarker(shell)}`;
  if (edge.validated) {
    headers.set(EDGE_VALIDATED_HEADER, '1');
  }
  // Last, so nothing above can drop them: what the middleware set is part of what the application
  // answers with, whether the edge or its Worker composes the document.
  if (header.middleware !== undefined) {
    const { responseHeaders } = header.middleware;
    mergeScopedMiddlewareHeaders(headers, responseHeaders, edge.forwarding, header.linkLaying);
    joinServerTiming(headers, responseHeaders, timing);
  }
  // Old immutable deployments permitted the previous default script. Rotate only that source,
  // after every replacing policy has had its say, without parsing policies or walking their rules.
  currentRecoveryPolicy(headers, header.complete);
  // Every composed document is one visitor's — `documentCacheControl` says `private` whatever else
  // it says — so the lifetimes a rule or the middleware gave shared caches go: `CDN-Cache-Control`
  // and its kin outrank `cache-control` for exactly those caches, and one honouring them would hand
  // this visitor's document, cookie and all, to the next.
  removeSharedCacheOverrides(headers);
  // After them, and added to theirs: a `Vary` the middleware set says what the application's answer
  // turns on, and cannot say what the edge's does — the coding, and whether it goes in two layers,
  // were chosen here from the client's own headers.
  varyOn(headers, ACCEPT_ENCODING_HEADER);
  if (shell.variesByAgent) {
    varyOn(headers, USER_AGENT_HEADER);
  }
  // Only now, every policy that replaces the build's having had its say: the rules `next.config`
  // matched on this request, laid as the headers were prepared, and the middleware's, laid above —
  // the policy the nonce was minted for (`takesNonce`). Decided from the build's copy alone, a rule
  // that adds a placeholder would have none, and the body would be stamped with a nonce a replacing
  // policy does not allow.
  if (nonce !== undefined) {
    applyNonceToHeaders(headers, nonce, edge.cspNonceMode, edge.cspStrictDynamic);
  }
  const csp = cspMarkers(
    nonce,
    edge.cspNonce ? edge.cspNonceMode : undefined,
    edge.cspStrictDynamic,
  );
  headers.set(
    EDGE_DEBUG_HEADER,
    `shell;strategy=${header.strategyId};src=${shell.source};m=${manifestPrefix};policy=${edge.policy.id}${csp}${encoded}${header.hosted}`,
  );
  applyPreloads(headers, header);
  applyCspReporting(headers, edge.cspReportingPath);
  return headers;
}
