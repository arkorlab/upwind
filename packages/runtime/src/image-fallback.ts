import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  allowedImageDestination,
  BYPASS_IMAGE_TYPES,
  detectImageType,
  IMAGE_SIGNATURE_BYTES,
  type ImageRequestParams,
  imageResponseHeaders,
  type ImagesConfig,
  normalizeImageHostname,
  parseImageRedirect,
  parseImageRequest,
  redirectedSource,
  sourceSizeLimit,
  SVG,
  upstreamMaxAge,
} from '@stayingupwind/core/images';
import { ROUTED_HEADER } from '@stayingupwind/core/paas';
import {
  isBodyLimitError,
  limitBody,
  readBoundedBody,
  releaseStream,
} from '@stayingupwind/core/util';

import type { ImageCacheInput, KeptImage } from './image-cache.ts';
import { encodeImage, type EncodedImage, holdsImage } from './image-encoder.ts';
import { ImageDestinationError } from './image-source-error.ts';
import { fetchImageSource } from './image-source-fetch.ts';

/**
 * `/_next/image` reaching the Function itself.
 *
 * The edge optimizes images; the Function has no encoder (`image-encoder.ts`, which a target with
 * no edge in front of it fills in). But the edge proxies everything while it
 * has no manifest to serve from — before a first deployment activates, while a manifest cannot
 * be read — and a page must not lose its images for that. So a request that gets this far —
 * asked for directly, or rewritten here by a rule of `next.config` — is answered with the source
 * itself, unresized: a path of the application from the application, through its router and its
 * middleware; a URL from the internet, fetched here rather than handed to the browser, whose
 * `img-src` may name this origin alone. The parameters are checked as the optimizer checks
 * them, the bytes are looked at as the optimizer looks at them, and the answer carries the
 * headers the optimizer would have given it, so nothing goes out this way that it would have
 * refused, nor without the sandbox it puts an SVG in, nor past the size it would have stood for.
 */

const HTTP_NOT_MODIFIED = 304;
const HTTP_BAD_REQUEST = 400;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_INTERNAL_ERROR = 500;
const HTTP_GATEWAY_TIMEOUT = 504;
const HTTP_LOOP_DETECTED = 508;
/** How long a source may take to yield its first bytes, redirects included; Next.js's own budget. */
const SOURCE_BUDGET_MS = 7000;
const UPSTREAM_INVALID = '"url" parameter is valid but upstream response is invalid';
const INTERNAL_INVALID = '"url" parameter is valid but internal response is invalid';
const SOURCE_REDIRECTED = 'image source redirected';
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);
const FORWARDED_HOST_HEADER = 'x-forwarded-host';
/** What the edge says of itself on a request it forwards; the one part of it a source's request keeps. */
const FORWARDING_HEADERS: readonly string[] = [FORWARDED_HOST_HEADER, 'x-forwarded-proto', 'via'];

export type ImageFallback =
  | { readonly kind: 'response'; readonly response: Response }
  /** The source is the application's own, to be asked of its router. */
  | { readonly kind: 'local'; readonly params: ImageRequestParams }
  /** The source is a URL of the internet, to be fetched. */
  | { readonly kind: 'remote'; readonly params: ImageRequestParams };

function refusal(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store' },
  });
}

/**
 * What the request asks for, checked as the optimizer checks it. An image is read and nothing
 * else: a method with a body is refused before it could reach a handler of the application as one.
 */
export function imageFallback(
  request: Request,
  query: URLSearchParams,
  images: ImagesConfig,
): ImageFallback {
  if (!READ_METHODS.has(request.method)) {
    const response = new Response('Method Not Allowed', {
      status: HTTP_METHOD_NOT_ALLOWED,
      headers: { allow: 'GET, HEAD' },
    });
    return { kind: 'response', response };
  }
  const parsed = parseImageRequest(query, request.headers.get('accept'), images, (url) =>
    isApplicationUrl(request, url),
  );
  if (parsed.kind === 'invalid') {
    return { kind: 'response', response: refusal(HTTP_BAD_REQUEST, parsed.errorMessage) };
  }
  return { kind: parsed.params.isAbsolute ? 'remote' : 'local', params: parsed.params };
}

/**
 * What the target keeps the image a request asks for under, and when it may keep it
 * (`image-cache.ts`): read off the request as routing left it — whether a middleware had a say on it —
 * and the deployment that answers the application's own paths. On Workers nothing is kept, and the
 * opener given this waits on nothing.
 */
export function imageCacheInputOf(
  input: {
    readonly request: Request;
    readonly middlewareRan?: true | undefined;
    readonly waitUntil: (promise: Promise<unknown>) => void;
  },
  deployment: { readonly deploymentId: string },
  params: ImageRequestParams,
  images: ImagesConfig,
): ImageCacheInput {
  return {
    request: input.request,
    params,
    images,
    deploymentId: deployment.deploymentId,
    middlewareRan: input.middlewareRan === true,
    waitUntil: input.waitUntil,
  };
}

/**
 * The request the router sees for a source of the application's own: a bare GET, as Next.js's
 * optimizer makes one, and as the edge makes one — nothing of the client's, since what a source
 * answers is for every visitor, and only the platform's word on the host it is served at.
 */
export function sourceRequest(client: Request, href: string): Request {
  const headers = new Headers();
  for (const name of FORWARDING_HEADERS) {
    const value = client.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return new Request(new URL(href, client.url).href, { headers });
}

const PORT_SUFFIX = /^:\d*$/u;
const INVALID_HOST_CHARACTER = /[\s#%/?@[\\\]^|]/u;
const NON_ASCII = /\P{ASCII}/u;
/**
 * The names of the machine itself. Next.js tells a handler its request came to `localhost`, whichever
 * of them it came to (`NextURL`), so a URL built on that is one of this server too.
 */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/u;

function canonicalHostLiteral(authority: string): string | undefined {
  const probe = `http://${authority}`;
  return URL.canParse(probe) ? normalizeImageHostname(new URL(probe).hostname) : undefined;
}

function parseForwardedHostEntry(raw: string): string | undefined {
  const entry = raw.trim();
  if (entry === '') {
    return undefined;
  }
  if (entry.startsWith('[')) {
    const close = entry.indexOf(']');
    const after = close === -1 ? undefined : entry.slice(close + 1);
    if (after === undefined || (after !== '' && !PORT_SUFFIX.test(after))) {
      return undefined;
    }
    const bracketed = entry.slice(0, close + 1);
    return canonicalHostLiteral(bracketed) ?? bracketed.toLowerCase();
  }
  const colon = entry.indexOf(':');
  if (colon !== -1 && entry.includes(':', colon + 1)) {
    return undefined;
  }
  const host = colon === -1 ? entry : entry.slice(0, colon);
  if (host === '' || INVALID_HOST_CHARACTER.test(host)) {
    return undefined;
  }
  if (NON_ASCII.test(host)) {
    return canonicalHostLiteral(host) ?? normalizeImageHostname(host);
  }
  return normalizeImageHostname(host);
}

/** The names this application answers at: its own, and the one the edge forwards. */
export function applicationHosts(request: Request): ReadonlySet<string> {
  const hosts = new Set([normalizeImageHostname(new URL(request.url).hostname)]);
  const forwarded = request.headers.get(FORWARDED_HOST_HEADER);
  if (forwarded !== null) {
    for (const part of forwarded.split(',')) {
      const host = parseForwardedHostEntry(part);
      if (host !== undefined && host !== '') {
        hosts.add(host);
      }
    }
  }
  return hosts;
}

/**
 * Whether a URL is this application's: at a name it answers at (`applicationHosts`), and at the port
 * the request reached it on, one it was forwarded from, or its scheme's own. Another port of the
 * same name is another server, as an application's next to this one on a machine is.
 */
function isApplicationUrl(request: Request, url: URL): boolean {
  const { port } = url;
  const forwarded = request.headers.get(FORWARDED_HOST_HEADER)?.split(',') ?? [];
  if (
    port !== '' &&
    port !== new URL(request.url).port &&
    forwarded.every((host) => !host.trim().endsWith(`:${port}`))
  ) {
    return false;
  }
  const hostname = normalizeImageHostname(url.hostname);
  const own = applicationHosts(request);
  return (
    own.has(hostname) || (LOOPBACK.test(hostname) && [...own].some((host) => LOOPBACK.test(host)))
  );
}

/**
 * A source fetched: its answer, and whether it is the application's own or a URL's of the internet;
 * or the answer to the request for the image that asking for it came to instead.
 */
type FetchedSource =
  | { readonly kind: 'ok'; readonly response: Response; readonly internal: boolean }
  | { readonly kind: 'refused'; readonly response: Response };

function refused(status: number, message: string): FetchedSource {
  return { kind: 'refused', response: refusal(status, message) };
}

function isOwnHost(url: URL, ownHosts: ReadonlySet<string>): boolean {
  const hostname = normalizeImageHostname(url.hostname);
  return [...ownHosts].some((own) => normalizeImageHostname(own) === hostname);
}

/**
 * A redirect the optimizer will not follow: off the web, to a local address the configuration
 * does not allow (as Next.js judges each hop), or back to this application, which would have it
 * ask itself. A URL of this application that redirects within it is one the request named, and may:
 * anywhere but to the optimizer.
 */
function redirectRefused(
  target: URL,
  from: URL,
  ownHosts: ReadonlySet<string>,
  images: ImagesConfig,
): boolean {
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return true;
  }
  if (!allowedImageDestination(images, target)) {
    return true;
  }
  return (
    isOwnHost(target, ownHosts) &&
    (!isOwnHost(from, ownHosts) ||
      parseImageRedirect(target.href, images, () => true).kind === 'invalid')
  );
}

async function fetchHop(
  fetchImpl: typeof fetch | undefined,
  url: URL,
  deadline: number,
  dangerouslyAllowLocalIP: boolean,
): Promise<FetchedSource> {
  const remaining = Math.max(1, deadline - Date.now());
  try {
    const signal = AbortSignal.timeout(remaining);
    const response = await (fetchImpl === undefined
      ? fetchImageSource(url, signal, dangerouslyAllowLocalIP)
      : fetchImpl(url.href, { redirect: 'manual', signal }));
    return { kind: 'ok', response, internal: false };
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return refused(
        HTTP_GATEWAY_TIMEOUT,
        '"url" parameter is valid but upstream response timed out',
      );
    }
    return refused(
      error instanceof ImageDestinationError ? HTTP_BAD_REQUEST : HTTP_INTERNAL_ERROR,
      UPSTREAM_INVALID,
    );
  }
}

export interface RemoteSourceInput {
  readonly href: string;
  readonly images: ImagesConfig;
  /** The names this application answers at; a redirect to one from another host is refused. */
  readonly ownHosts: ReadonlySet<string>;
  /** How many redirects it may lead through: the configured count, unless some were followed already. */
  readonly redirects?: number;
  /** How to reach the internet; the platform's `fetch` unless a test says otherwise. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * A URL of the internet, as Next.js's optimizer fetches one: nothing of the client's forwarded,
 * redirects followed up to the configured count and without checking each hop against the
 * patterns again — but never off the web, and never back to this application, which would have
 * it ask itself.
 */
export async function fetchRemoteSource(input: RemoteSourceInput): Promise<FetchedSource> {
  const { images, ownHosts, fetchImpl } = input;
  const deadline = Date.now() + SOURCE_BUDGET_MS;
  let url = new URL(input.href);
  // The patterns name the hosts an application meant to allow, not where they point. Checked on
  // the first destination as well as on every hop; see `allowedImageDestination`.
  if (!allowedImageDestination(images, url)) {
    return refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID);
  }
  for (let hops = input.redirects ?? images.maximumRedirects; ; hops -= 1) {
    const hop = await fetchHop(fetchImpl, url, deadline, images.dangerouslyAllowLocalIP);
    if (hop.kind === 'refused') {
      return hop;
    }
    const location = redirectedSource(hop.response, url.href);
    if (location === undefined) {
      return hop;
    }
    releaseStream(hop.response.body, SOURCE_REDIRECTED);
    if (hops === 0) {
      return refused(HTTP_LOOP_DETECTED, UPSTREAM_INVALID);
    }
    const target = new URL(location, url);
    if (redirectRefused(target, url, ownHosts, images)) {
      return refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID);
    }
    url = target;
  }
}

export interface ImageSourceInput {
  /** The client's request for the image. */
  readonly request: Request;
  readonly params: ImageRequestParams;
  readonly images: ImagesConfig;
  /** The routing the source came to in the app Function that handed the image here, if one did. */
  readonly routed: string | undefined;
  /** The application's answer for a request of its own, routed whole. */
  readonly route: (source: Request) => Promise<Response>;
  /** Whether that answer says another app Function holds what was asked for (`misdirectedTo`). */
  readonly isElsewhere: (answer: Response) => boolean;
}

/**
 * The source a request for an image names. One of the application's own is asked of its router, and
 * its redirects followed as Next.js's optimizer follows them (`fetchInternalImage`): up to the
 * configured count, within the application — by its own URL too, which is asked for here and not
 * over the network, where it may be an address only this server knows — and out to the internet.
 */
export async function imageSource(input: ImageSourceInput): Promise<FetchedSource> {
  const { request, params, images, route, isElsewhere } = input;
  const ownHosts = applicationHosts(request);
  if (params.isAbsolute) {
    return fetchRemoteSource({ href: params.href, images, ownHosts });
  }
  const named = sourceRequest(request, params.href);
  // Routed already, by the Function that handed the image here: answered from there.
  if (input.routed !== undefined) {
    named.headers.set(ROUTED_HEADER, input.routed);
  }
  let response = await route(named);
  // A source another app Function holds is that Function's to fetch: the request for the image goes
  // there whole, and its source is local when it arrives (`answerResolved`).
  if (isElsewhere(response)) {
    return { kind: 'refused', response };
  }
  const isOwn = (url: URL): boolean => isApplicationUrl(request, url);
  for (let hops = images.maximumRedirects; ; hops -= 1) {
    const location = redirectedSource(response, request.url);
    if (location === undefined) {
      return { kind: 'ok', response, internal: true };
    }
    releaseStream(response.body, SOURCE_REDIRECTED);
    if (hops === 0) {
      return refused(HTTP_LOOP_DETECTED, INTERNAL_INVALID);
    }
    const target = parseImageRedirect(location, images, isOwn);
    if (target.kind === 'invalid') {
      return refused(HTTP_BAD_REQUEST, target.errorMessage);
    }
    if (target.isAbsolute && !isOwn(new URL(target.href))) {
      return fetchRemoteSource({ href: target.href, images, ownHosts, redirects: hops - 1 });
    }
    response = await route(sourceRequest(request, target.href));
    // The image is this Function's by now: handed on whole, it would begin at its first source again.
    if (isElsewhere(response)) {
      return refused(HTTP_BAD_REQUEST, INTERNAL_INVALID);
    }
  }
}

/**
 * The status the optimizer refuses a source with: the source's own when that is an error, else 500
 * (`ImageError`), and 400 for one that is ok and carries nothing.
 */
function refusalStatus(source: Response): number {
  if (source.ok) {
    return HTTP_BAD_REQUEST;
  }
  return source.status >= HTTP_BAD_REQUEST ? source.status : HTTP_INTERNAL_ERROR;
}

interface SourceResponseInput {
  readonly source: Response;
  readonly params: ImageRequestParams;
  readonly images: ImagesConfig;
  /** The source is a path of the application, refused in the words the optimizer has for one. */
  readonly internal: boolean;
  /**
   * The client's request: a `HEAD` is answered without the body, and one that holds the image
   * already, where the target answers a validator itself (`holdsImage`), with a 304.
   */
  readonly request: Request;
  /**
   * Keep the image made, where the target keeps the images it makes (`image-cache.ts`); on Workers
   * none is given, and nothing more is done. An image kept carries an entity tag, as the edge's
   * does: the source's own, or one of its bytes where it has none.
   */
  readonly keep?: ((image: KeptImage) => void) | undefined;
}

/** The source's bytes, whole, or the refusal they amount to. */
type SourceBytes = { readonly bytes: Uint8Array } | { readonly refusal: Response };

/**
 * The whole of a source, read before anything is answered — as the optimizer reads one, and as
 * the edge does — so a size the source did not declare is judged here, as a refusal, rather than
 * met halfway through an answer already committed.
 */
async function readSource(
  body: ReadableStream<Uint8Array>,
  limit: number,
  invalid: string,
): Promise<SourceBytes> {
  let read;
  try {
    read = await readBoundedBody(limitBody(body, limit), {
      limit,
      // One budget in two places: nothing is answered until this read is done, so a source that
      // went quiet and one that is merely slow cost the caller the same thing, and neither may
      // outlast what the whole answer is allowed.
      stallMs: SOURCE_BUDGET_MS,
      budgetMs: SOURCE_BUDGET_MS,
    });
  } catch (error) {
    const status = isBodyLimitError(error) ? HTTP_PAYLOAD_TOO_LARGE : HTTP_INTERNAL_ERROR;
    return { refusal: refusal(status, invalid) };
  }
  if (read.kind === 'over-limit') {
    releaseStream(read.body, 'image source too large');
    return { refusal: refusal(HTTP_PAYLOAD_TOO_LARGE, invalid) };
  }
  return { bytes: read.bytes };
}

/**
 * The source's answer as the optimizer would pass it on: looked at, and under the optimizer's
 * headers. What the source answered with anything but its bytes — a 404, a redirect to nowhere — is
 * not an image, and refused as the optimizer refuses it; one larger than a source may be is refused,
 * whether it said so or ran past the limit while it was read.
 */
export async function sourceResponse(input: SourceResponseInput): Promise<Response> {
  const { source, params, images, internal } = input;
  const invalid = internal ? INTERNAL_INVALID : UPSTREAM_INVALID;
  if (!source.ok || source.body === null) {
    releaseStream(source.body, 'image source refused');
    return refusal(refusalStatus(source), invalid);
  }
  const limit = sourceSizeLimit(images);
  const declared = source.headers.get('content-length');
  if (declared !== null && Number.parseInt(declared, 10) > limit) {
    releaseStream(source.body, 'image source too large');
    return refusal(HTTP_PAYLOAD_TOO_LARGE, invalid);
  }
  const read = await readSource(source.body, limit, invalid);
  if ('refusal' in read) {
    return read.refusal;
  }
  const { bytes } = read;
  const contentType = detectImageType(bytes.subarray(0, IMAGE_SIGNATURE_BYTES));
  if (contentType === undefined) {
    return refusal(HTTP_BAD_REQUEST, "The requested resource isn't a valid image.");
  }
  if (contentType === SVG && !images.dangerouslyAllowSVG) {
    return refusal(HTTP_BAD_REQUEST, '"url" parameter is valid but image type is not allowed');
  }
  // A type the optimizer passes on as it is is not asked of an encoder; on Workers there is none
  // to ask, and nothing is waited on (`encodeImage`).
  const encoding = BYPASS_IMAGE_TYPES.has(contentType)
    ? undefined
    : encodeImage({ bytes, upstreamType: contentType, params });
  const encoded = encoding === undefined ? undefined : await encoding;
  if (encoded?.kind === 'refused') {
    return refusal(HTTP_BAD_REQUEST, encoded.message);
  }
  // A transformation is tagged by its own bytes, as the edge tags one; a source keeps its own tag,
  // or, where it has none and the image is to be kept, is tagged by its bytes too, as the edge tags
  // every image it keeps.
  const made =
    encoded?.kind === 'encoded'
      ? { ...encoded, etag: `"${await sha256Hex(encoded.bytes)}"` }
      : undefined;
  const sourceTag =
    input.source.headers.get('etag') ??
    (made !== undefined || input.keep === undefined ? undefined : `"${await sha256Hex(bytes)}"`);
  return answered(input, { bytes, contentType, etag: sourceTag }, made ?? encoded);
}

/** A transformation the encoder made, with its entity tag. */
type Made = Extract<EncodedImage, { kind: 'encoded' }> & { readonly etag: string };

/** The image as it goes out: the encoder's, where it made one, else the source under its own type. */
function answered(
  input: SourceResponseInput,
  source: {
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly etag: string | undefined;
  },
  encoded: Made | EncodedImage | undefined,
): Response {
  const { params, images, request } = input;
  const failed = encoded?.kind === 'failed';
  const made = encoded !== undefined && 'etag' in encoded ? encoded : undefined;
  const bytes = made?.bytes ?? source.bytes;
  const contentType = made?.contentType ?? source.contentType;
  const etag = made?.etag ?? source.etag;
  const granted = upstreamMaxAge(input.source.headers.get('cache-control'));
  // A source standing in for a transformation that failed is kept for the shortest lifetime the
  // configuration allows, however build-hashed: a request after it may be given the one it stood
  // in for (as Next.js falls back, and the edge marks `serviceFailed`).
  const maxAge = failed ? images.minimumCacheTTL : Math.max(images.minimumCacheTTL, granted);
  const headers = imageResponseHeaders({
    href: params.href,
    contentType,
    isStatic: params.isStatic && !failed,
    maxAge,
    etag,
    config: images,
    cache: 'MISS',
  });
  if (etag !== undefined && input.keep !== undefined) {
    input.keep({ bytes, contentType, etag, maxAge, fallback: failed });
  }
  if (holdsImage(request, headers.get('etag') ?? undefined)) {
    return new Response(null, { status: HTTP_NOT_MODIFIED, headers });
  }
  headers.set('content-length', String(bytes.byteLength));
  // Read into a buffer of its own, which is what the runtime's `Response` asks a body to be over.
  const body = bytes as Uint8Array<ArrayBuffer>;
  return new Response(request.method === 'HEAD' ? null : body, { headers });
}
