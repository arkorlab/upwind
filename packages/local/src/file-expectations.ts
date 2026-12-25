import { createHash } from 'node:crypto';

import { headerRulesFor, isPageEntry, type StaticFileEntry } from '@stayingupwind/core/manifest';
import {
  EDGE_VALIDATED_HEADER,
  IMMUTABLE_CACHE_CONTROL,
  NO_STORE_CACHE_CONTROL,
  NULL_BODY_STATUS,
  NULL_BODY_STATUSES,
  REPRESENTATION_HEADERS,
  RSC_HEADER,
  RSC_VARY,
  SHARED_CACHE_CONTROL_HEADERS,
} from '@stayingupwind/core/request';
import { mergeScopedMiddlewareHeaders } from '@stayingupwind/edge/handlers/responses';
import { layStoredConfiguredOver } from '@stayingupwind/edge/internal/handlers/configured-headers.ts';

import {
  type CheckedStack,
  cookieFailure,
  cookieScopeOf,
  EDGE_HEADER,
  HTTP_OK,
  type KeptMiddlewareResult,
  stampedOf,
} from './answers.ts';
import { sharedCacheFailure } from './cache-control.ts';
import { fileNoncedOf } from './nonces.ts';
import type { Reading } from './reading.ts';
import { routedReads } from './routing-reads.ts';
import { blobBytesOf } from './shells.ts';

/**
 * What a file of the build is expected to be answered with (`files.ts`), as the edge serves it: its
 * bytes, the type it was written as or a rule sets, the entity tag it goes under, its coding, how it
 * is held, and every header the application set on it — a rule's, then the middleware's. A page
 * Next.js wrote as a file goes out with a nonce for a site that asks for one, as a document does:
 * its bytes with it stamped in them, under policies that name it, and nothing said of the bytes in
 * storage.
 */

/** How the edge has an answer held. */
type Holding =
  /** As immutable: a file the build marked so. */
  | { readonly kind: 'immutable' }
  /** By no shared cache: one visitor's answer. */
  | { readonly kind: 'private' }
  /** By nobody, the browser included: an answer no cache is to hand back (`keptByNobody`). */
  | { readonly kind: 'nobody' }
  /**
   * As the application set it — its middleware, or a rule of `next.config` — which the edge keeps
   * where nothing makes the answer one visitor's: `by` says which.
   */
  | { readonly kind: 'as-set'; readonly value: string; readonly by: string }
  /** Revalidated at every use: a file the build did not mark immutable, which may change. */
  | { readonly kind: 'revalidate' };

/** What the edge holds a file the build did not mark immutable as (`defaultCacheControl`). */
const REVALIDATE_CACHE_CONTROL = 'public, max-age=0, must-revalidate';
const ACCEPT_RANGES = 'accept-ranges';
/** What a rule of `next.config` cannot set on a file: the edge's to say (`ENTITY_HEADERS` there). */
const ENTITY_HEADERS: ReadonlySet<string> = new Set([
  ACCEPT_RANGES,
  'content-length',
  'content-range',
  'etag',
]);
/**
 * Headers of a file's answer judged on their own (`fileFailure`), or written by the edge over
 * whatever the application set: the rest of what it set goes out as it set it.
 */
const CACHE_CONTROL = 'cache-control';
const CONTENT_ENCODING = 'content-encoding';
const CONTENT_TYPE = 'content-type';
const JUDGED_APART: ReadonlySet<string> = new Set([
  ...ENTITY_HEADERS,
  // Of a page that goes out with a nonce, the names of the bytes it is not (`descriptionFailure`).
  CACHE_CONTROL,
  CONTENT_ENCODING,
  CONTENT_TYPE,
  EDGE_HEADER,
  EDGE_VALIDATED_HEADER,
  'set-cookie',
]);
/** Where the edge did not run the application's middleware on a request, which it answered alone. */
export const DID_NOT_RUN = 'did-not-run';
/** What the middleware decided, as the edge ran it, and `DID_NOT_RUN` where it did not run. */
export type Decided = KeptMiddlewareResult | typeof DID_NOT_RUN;

/** The bytes a file goes out with. */
interface ExpectedBytes {
  readonly sha256: string;
  readonly byteLength: number;
  /** What it says of how many they are (`Content-Length`). */
  readonly said: string | undefined;
}

/** Of a page asked for its headers alone, which say no length: its bytes are a nonce's to change. */
const NO_BYTES: ExpectedBytes = { sha256: '', byteLength: 0, said: undefined };

/** What a file is expected to be served with, where `next.config` and the middleware have a say. */
export interface FileExpectation {
  readonly status: number;
  /**
   * Its bytes, as the build wrote them, whose length it says — or with the nonce it goes out with
   * stamped in them, of which it says none. Nothing where the build holds no such bytes to stamp.
   */
  readonly bytes: ExpectedBytes | undefined;
  /** Why the edge did otherwise of a nonce on it than the site's setting has it do (`fileNoncedOf`). */
  readonly misnonced: string | undefined;
  /**
   * Range support belongs to the stored representation, before a rewrite changes its status: what
   * the edge says of it (`Accept-Ranges`) where the middleware set nothing in its place
   * (`advertisedRanges`). A file it says `none` of is answered whole, whatever range or validator
   * it is asked on (`answersAsItself` in the edge): one of an error's status, or a page that goes
   * out with a nonce.
   */
  readonly ranges: 'bytes' | 'none';
  /** Only a captured rewrite of a base-200 file can remove the representation's body. */
  readonly bodylessRewrite: boolean;
  /** The type it is served as: what a rule sets on it, or the type it was written as. */
  readonly type: string;
  /**
   * The entity tag it is served under: its digest's, or one the middleware set in its place, which
   * the edge keeps (`entityTagOf`) — a rule sets none (`ENTITY_HEADERS`). None for a page that goes
   * out with a nonce, each answer's bytes being its own.
   */
  readonly etag: string | undefined;
  /**
   * The coding it is said to be in: none, as the edge stores a file and sends it to a request that
   * accepts it as it is (`accept-encoding: identity`), but for one a rule of `next.config` names,
   * which the request then accepts (`acceptingItsCoding`).
   */
  readonly encoding: string | undefined;
  readonly holding: Holding;
  /**
   * Every header the application set on the file, as the edge lays them on its answer: a rule's,
   * but the edge's own (`ENTITY_HEADERS`), then the middleware's over them
   * (`mergeScopedMiddlewareHeaders`) — a cookie of either scoped as the edge scopes it
   * (`cookieScopeOf`), and none of the edge's own headers the middleware set.
   */
  readonly set: Headers;
}

/**
 * How the edge has a file's answer held (`cacheControlFor` in the edge): where the middleware ran,
 * as it set `Cache-Control` itself — where nothing makes the answer one visitor's, a rule the
 * request selected (`conditioned`) or a cookie beside it — and kept from shared caches otherwise;
 * where it did not, kept from them for a rule the request selected, and the file's own otherwise,
 * or a rule's.
 */
function holdingOf(
  file: StaticFileEntry,
  rules: { readonly conditioned: boolean; readonly cacheControl: string | undefined },
  answer: Reading,
  middleware: Decided,
): Holding {
  if (middleware !== DID_NOT_RUN) {
    const shareable = !rules.conditioned && answer.headers['set-cookie'] === undefined;
    const own =
      middleware.kind === 'continue'
        ? (middleware.responseHeaders.get(CACHE_CONTROL) ?? undefined)
        : undefined;
    if (shareable && own !== undefined) {
      return { kind: 'as-set', value: own, by: "the middleware's own" };
    }
    return { kind: 'private' };
  }
  if (rules.conditioned) {
    return { kind: 'private' };
  }
  // A rule's own `Cache-Control` stands over the file's, as the rule wrote it.
  if (rules.cacheControl !== undefined) {
    return { kind: 'as-set', value: rules.cacheControl, by: 'the one a rule of next.config sets' };
  }
  return { kind: file.immutable ? 'immutable' : 'revalidate' };
}

/** The router Vary fields of the request that reaches the file after middleware. */
function appendRouterVary(
  laid: Headers,
  routed: Headers,
  middleware: KeptMiddlewareResult | undefined,
): void {
  const requestHeaders = middleware?.kind === 'continue' ? middleware.requestHeaders : routed;
  if (requestHeaders.get(RSC_HEADER) === '1') {
    laid.append('vary', RSC_VARY);
  }
}

/**
 * The request for a file accepting the coding a rule of `next.config` names for it, where one does:
 * a file compressed before the build is served in it. Cloudflare's front line, and Miniflare in its
 * place, undoes the coding of an answer for a client that does not accept it, and such an answer
 * holds neither the file's bytes nor the word of how they are coded.
 */
export function acceptingItsCoding(
  stack: CheckedStack,
  url: URL,
  headers: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const laid = new Headers();
  const configured = headerRulesFor(stack.manifest, url, routedReads(url, headers));
  layStoredConfiguredOver(laid, configured, cookieScopeOf(stack), ENTITY_HEADERS);
  const coding = laid.get(CONTENT_ENCODING);
  return coding === null ? headers : { ...headers, 'accept-encoding': coding };
}

/** The files of a manifest that are pages Next.js wrote as one (`isPageEntry`), by their entries. */
const pagesOf = new WeakMap<
  Readonly<Record<string, StaticFileEntry>>,
  ReadonlySet<StaticFileEntry>
>();

/** Whether a file of the stack's manifest is a page Next.js wrote as one. */
function isPage(stack: CheckedStack, file: StaticFileEntry): boolean {
  const { staticFiles } = stack.manifest;
  if (staticFiles === undefined) {
    return false;
  }
  let pages = pagesOf.get(staticFiles);
  if (pages === undefined) {
    const named = Object.entries(staticFiles).filter(([key, entry]) => isPageEntry(key, entry));
    pages = new Set(named.map(([, entry]) => entry));
    pagesOf.set(staticFiles, pages);
  }
  return pages.has(file);
}

/** A file's bytes as the build wrote them, with `nonce` stamped in them as the edge stamps it. */
async function stampedBytesOf(
  stack: CheckedStack,
  file: StaticFileEntry,
  nonce: string,
): Promise<ExpectedBytes | undefined> {
  const built = blobBytesOf(stack, file.sha256);
  if (built === undefined) {
    return undefined;
  }
  const stamped = await stampedOf(stack, built, nonce);
  const sha256 = createHash('sha256').update(stamped).digest('hex');
  return { sha256, byteLength: stamped.byteLength, said: undefined };
}

/**
 * What a file is expected to be answered with for the request it was asked by: as the rules of
 * `next.config` and the middleware have it (`plainExpectationOf`) — and, a page that goes out with a
 * nonce, with it in its bytes and in its policies, for the one visitor it was minted for, or for
 * nobody to keep where it was asked for its headers alone (`layPageNonce` in the edge).
 */
export async function expectationOf(
  stack: CheckedStack,
  url: URL,
  file: StaticFileEntry,
  read: {
    readonly headers: Readonly<Record<string, string>>;
    readonly answer: Reading;
    readonly middleware: Decided;
    /** Whether it was asked for its headers alone (`HEAD`). */
    readonly head?: boolean;
  },
): Promise<FileExpectation> {
  const plain = plainExpectationOf(stack, url, file, read);
  const page = stack.cspNonce !== undefined && plain.encoding === undefined && isPage(stack, file);
  const nonced = await fileNoncedOf(stack, read.answer, plain.set, page);
  if (nonced.kind !== 'minted') {
    return nonced.kind === 'failed' ? { ...plain, misnonced: nonced.reason } : plain;
  }
  const { laid, nonce } = nonced;
  for (const name of REPRESENTATION_HEADERS) {
    laid.delete(name);
  }
  return {
    ...plain,
    bytes: read.head === true ? NO_BYTES : await stampedBytesOf(stack, file, nonce),
    ranges: 'none',
    etag: undefined,
    holding: { kind: read.head === true ? 'nobody' : 'private' },
    set: laid,
  };
}

/**
 * What the rules of `next.config` set on a file, as the edge applies them to the request it was
 * asked with (`headerRulesFor`).
 */
function plainExpectationOf(
  stack: CheckedStack,
  url: URL,
  file: StaticFileEntry,
  read: {
    readonly headers: Readonly<Record<string, string>>;
    readonly answer: Reading;
    readonly middleware: Decided;
  },
): FileExpectation {
  const routed = routedReads(url, read.headers);
  const configured = headerRulesFor(stack.manifest, url, routed);
  const scope = cookieScopeOf(stack);
  const laid = new Headers();
  layStoredConfiguredOver(laid, configured, scope, ENTITY_HEADERS);
  const rules = {
    conditioned: configured.conditioned,
    cacheControl: laid.get(CACHE_CONTROL) ?? undefined,
  };
  const type = laid.get(CONTENT_TYPE) ?? file.contentType;
  const encoding = laid.get(CONTENT_ENCODING) ?? undefined;
  const middleware = read.middleware === DID_NOT_RUN ? undefined : read.middleware;
  const own = middleware?.kind === 'continue' ? middleware.responseHeaders.get('etag') : null;
  const status = file.status ?? HTTP_OK;
  if (middleware?.kind === 'continue') {
    // In place of a rule's `Link`, as the edge lays it on a file (`applicationHeaders`).
    mergeScopedMiddlewareHeaders(laid, middleware.responseHeaders, scope, 'over');
  }
  appendRouterVary(laid, routed, middleware);
  return {
    status:
      status === HTTP_OK && middleware?.kind === 'continue'
        ? (middleware.rewriteStatus ?? status)
        : status,
    bytes: { sha256: file.sha256, byteLength: file.byteLength, said: String(file.byteLength) },
    misnonced: undefined,
    ranges: status === HTTP_OK ? 'bytes' : 'none',
    bodylessRewrite:
      status === HTTP_OK &&
      middleware?.kind === 'continue' &&
      middleware.rewriteStatus !== undefined &&
      NULL_BODY_STATUSES.has(middleware.rewriteStatus),
    type,
    etag: own ?? `"${file.sha256}"`,
    encoding,
    holding: holdingOf(file, rules, read.answer, read.middleware),
    set: laid,
  };
}

/**
 * Why a file's answer does not describe it as it should: its coding, which a browser undoes and
 * fails on bytes in none; the tag it revalidates it by, another or none leaving it the wrong bytes
 * or none; and every header the application set (`setHeaderFailure`). An answer that a browser
 * already holds the file (`304`, `unmodified`) may leave its coding unsaid, as what describes the
 * bytes it does not send — but one it says updates what the browser holds, so it has to be the
 * file's.
 */
function descriptionFailure(
  answer: Reading,
  expected: FileExpectation,
  unmodified: boolean,
): string | undefined {
  const encoding = answer.headers[CONTENT_ENCODING];
  if (encoding !== expected.encoding && !(unmodified && encoding === undefined)) {
    const wanted =
      expected.encoding === undefined
        ? 'none, to a request that accepts identity alone'
        : `${expected.encoding}, as a rule of next.config sets`;
    return `answered with Content-Encoding ${encoding ?? 'none'}, not ${wanted}`;
  }
  const { etag } = answer.headers;
  if (etag !== expected.etag) {
    return `answered under the entity tag ${etag ?? 'none'}, not ${expected.etag ?? 'none'}`;
  }
  return storedNameFailure(answer, expected) ?? setHeaderFailure(answer, expected);
}

/**
 * Why a page that goes out with a nonce, and so under no entity tag, says of itself what is true of
 * its bytes in storage alone — a date or a digest a rule of `next.config` or the middleware gave it.
 */
function storedNameFailure(answer: Reading, expected: FileExpectation): string | undefined {
  const named =
    expected.etag === undefined
      ? REPRESENTATION_HEADERS.find((name) => answer.headers[name] !== undefined)
      : undefined;
  return named === undefined
    ? undefined
    : `answered with ${named}, which names the bytes in storage, though it goes out with a nonce in them`;
}

/**
 * Why a file's answer does not carry a header as the application set it: a rule of `next.config`,
 * or its middleware — but for what is judged apart, and, where the answer is one visitor's, what a
 * shared cache reads ahead of `Cache-Control`, which the edge takes off then.
 */
function setHeaderFailure(answer: Reading, expected: FileExpectation): string | undefined {
  const unshared = expected.holding.kind === 'private' || expected.holding.kind === 'nobody';
  for (const [name, value] of expected.set) {
    if (JUDGED_APART.has(name) || (unshared && SHARED_CACHE_CONTROL_HEADERS.includes(name))) {
      continue;
    }
    const sent = answer.headers[name];
    const answered = Array.isArray(sent) ? sent.join(', ') : sent;
    if (answered !== value) {
      return `answered with ${name} ${answered ?? 'none'}, not the ${value} the application set`;
    }
  }
  // Each cookie apart, as it is set and sent.
  return cookieFailure(answer, expected.set.getSetCookie());
}

/** Why a file's whole answer is not the bytes, the status and the account of itself expected of it. */
export function fileFailure(answer: Reading, expected: FileExpectation): string | undefined {
  const { bytes, misnonced, status } = expected;
  if (answer.status !== status) {
    return `answered ${answer.status}, not ${status}`;
  }
  if (misnonced !== undefined) {
    return misnonced;
  }
  if (expected.bodylessRewrite) {
    return nullBodyFailure(answer) ?? describedFailure(answer, expected, false);
  }
  if (bytes === undefined) {
    return 'its bytes are missing from the build, or are not the blob its digest names';
  }
  if (answer.sha256 !== bytes.sha256) {
    return `answered ${answer.length} bytes other than its own ${bytes.byteLength}`;
  }
  return lengthFailure(answer, bytes, '') ?? describedFailure(answer, expected, false);
}

/** Why an answer does not say the length of the file, which a download's progress is read by. */
function lengthFailure(
  answer: Reading,
  bytes: ExpectedBytes,
  asked: '' | ' HEAD',
): string | undefined {
  const length = answer.headers['content-length'];
  const wanted =
    bytes.said === undefined ? 'none, as a page a nonce goes into' : `the file's ${bytes.said}`;
  return length === bytes.said
    ? undefined
    : `answered${asked} with Content-Length ${length ?? 'none'}, not ${wanted}`;
}

/** No stored body's framing survives a bodyless rewrite; a 205 may still declare its empty size. */
function nullBodyFailure(answer: Reading): string | undefined {
  if (answer.length > 0) {
    return 'answered with a body under a status that carries none';
  }
  const length = answer.headers['content-length'];
  return length === undefined || (length === '0' && answer.status === NULL_BODY_STATUS.resetContent)
    ? undefined
    : 'answered with Content-Length under a status that carries no body';
}

/**
 * Why a file's answer to a request for its headers alone (`HEAD`) is not the whole file's, as the
 * edge answers one from the manifest rather than storage (`metadataResponse`): its status, no body,
 * the file's length — which a client asks for its headers to learn — and what the whole file says
 * of itself.
 */
export function fileHeadFailure(answer: Reading, expected: FileExpectation): string | undefined {
  if (answer.status !== expected.status) {
    return `answered HEAD with ${answer.status}, not ${expected.status}`;
  }
  if (answer.length > 0) {
    return 'answered HEAD with a body';
  }
  if (expected.bodylessRewrite) {
    return nullBodyFailure(answer) ?? describedFailure(answer, expected, false);
  }
  const unsaid =
    expected.bytes === undefined ? undefined : lengthFailure(answer, expected.bytes, ' HEAD');
  if (unsaid !== undefined) {
    return unsaid;
  }
  const described = describedFailure(answer, expected, false);
  return described === undefined ? undefined : `asked for with HEAD, ${described}`;
}

/**
 * What the answer says of ranges of the file (`Accept-Ranges`): what the middleware set where it set
 * it, which the edge lays over its own account (`fileHeaders`, Codex) as it does the rest of the
 * middleware's headers; the edge's account of the stored representation otherwise (`ranges`). A
 * range of the file is served all the same, and asked for apart (`ranges.ts`).
 */
function advertisedRanges(expected: FileExpectation): string {
  return expected.set.get(ACCEPT_RANGES) ?? expected.ranges;
}

/**
 * Why a file's answer does not say of it what it should, whatever its body: the type it is served
 * as — which an answer that the browser already holds the file (`unmodified`) may leave unsaid, as
 * it may its coding — what describes it (`descriptionFailure`), and how it is held.
 */
export function describedFailure(
  answer: Reading,
  expected: FileExpectation,
  unmodified: boolean,
): string | undefined {
  if (expected.misnonced !== undefined) {
    return expected.misnonced;
  }
  // A browser refuses a module, a style sheet or a font served as another type.
  const type = answer.headers[CONTENT_TYPE];
  if (type !== expected.type && !(unmodified && type === undefined)) {
    return `answered as ${type ?? 'no type'}, not ${expected.type}`;
  }
  // Whether a range of it is asked for, as the edge says of a file it answers as itself — or as the
  // middleware said it in the edge's place (`advertisedRanges`).
  const ranges = answer.headers[ACCEPT_RANGES];
  const wanted = advertisedRanges(expected);
  if (ranges !== wanted && !(unmodified && ranges === undefined)) {
    return `answered with Accept-Ranges ${ranges ?? 'unsaid'}, not ${wanted}`;
  }
  return descriptionFailure(answer, expected, unmodified) ?? holdingFailure(answer, expected);
}

/** What a verdict says of an answer that says nothing of how it may be kept. */
const UNSAID_CACHE_CONTROL = 'with no Cache-Control';

/** Why a file's answer is not held as the edge holds it (`Holding`). */
function holdingFailure(answer: Reading, expected: FileExpectation): string | undefined {
  const cacheControl = answer.headers[CACHE_CONTROL];
  switch (expected.holding.kind) {
    case 'revalidate': {
      // As the edge holds a file that may change from one deployment to the next (`robots.txt`):
      // kept, but asked about again at every use.
      return cacheControl === REVALIDATE_CACHE_CONTROL
        ? undefined
        : `not answered as one revalidated at every use (${REVALIDATE_CACHE_CONTROL}), but ${cacheControl ?? UNSAID_CACHE_CONTROL}`;
    }
    case 'immutable': {
      // As the edge holds an immutable file: a year, never revalidated — not merely `immutable`,
      // which beside no lifetime, or a lifetime of none, is stale at once.
      return cacheControl === IMMUTABLE_CACHE_CONTROL
        ? undefined
        : `not answered as immutable (${IMMUTABLE_CACHE_CONTROL}), but ${cacheControl ?? UNSAID_CACHE_CONTROL}`;
    }
    case 'private': {
      // The edge takes off what a shared cache reads ahead of `Cache-Control` here.
      return sharedCacheFailure(answer, () => false);
    }
    case 'nobody': {
      // And keeps it from the browser too.
      return cacheControl === NO_STORE_CACHE_CONTROL
        ? sharedCacheFailure(answer, () => false)
        : `not kept by nobody (${NO_STORE_CACHE_CONTROL}), but ${cacheControl ?? UNSAID_CACHE_CONTROL}`;
    }
    case 'as-set': {
      const { value, by } = expected.holding;
      return cacheControl === value
        ? undefined
        : `answered with Cache-Control ${cacheControl ?? 'none'}, not ${by}, ${value}`;
    }
  }
}
