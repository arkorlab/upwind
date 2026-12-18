import {
  POSTHOG_HOSTS,
  POSTHOG_TOKEN,
  type PostHogHosts,
  RELAY_PATH,
} from '@/lib/analytics/config.ts';
import { verdictAllows, verdictForCountry, visitorCountry } from '@/lib/analytics/region.ts';

/**
 * `/wind/*`: the reverse proxy to PostHog. The browser sends its events, its flag and config
 * requests, and its requests for the SDK's own scripts here, to this site's origin, and this
 * forwards each to PostHog and hands back the answer (`/docs/advanced/proxy`).
 *
 * A route handler rather than a `rewrites()` entry, because what PostHog's checklist for a proxy
 * asks (`/docs/advanced/proxy/proxy-reference`) is a list of headers to keep and headers to drop,
 * which a rewrite cannot say:
 *
 * - `/static/*` and `/array/*` go to the assets host, everything else to the ingestion host, with
 *   the path and query as the SDK wrote them — trailing slash included, since `/e/` and `/flags/`
 *   are PostHog's paths and `next.config.ts` keeps Next.js from redirecting them.
 * - Forwarded: the body, up to 8 MiB (`BODY_LIMIT`), and no more than 32 MiB of bodies held at once
 *   across requests (`BUFFERED_LIMIT`), arriving within 10 seconds (`UPLOAD_DEADLINE_MS`);
 *   `Content-Type`, `Content-Encoding`,
 *   `User-Agent`, every `PostHog-*` header, and an `Authorization` that carries this site's own
 *   project token (`AUTHORIZATION`). Not forwarded: cookies, another key, or anything else.
 * - `X-Forwarded-For` is the visitor's address, so PostHog places the visitor and not this server.
 * - Answered: PostHog's status, body, `Content-Type`, `Retry-After` and caching headers. A body
 *   `fetch` has already decoded goes out without the `Content-Encoding` it no longer has.
 *
 * And what PostHog's checklist does not: a request the browser would not have made is refused rather
 * than forwarded. One from a country this site does not measure, or one the host names no country
 * for (`verdictAllows`): the browser asks first and sends neither, so this is the server keeping the
 * same promise if one comes anyway. And every request, on a build that measures nothing (no token,
 * or no host it may send to): the relay is the integration's as much as the browser's is.
 */

export const dynamic = 'force-dynamic';

const FORWARDED_REQUEST_HEADERS = ['content-type', 'content-encoding', 'user-agent', 'accept'];

const RETURNED_RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'expires',
  'etag',
  'last-modified',
  'retry-after',
];

/**
 * The one `Authorization` forwarded: this site's project token, the key its own SDK holds and the
 * one PostHog's capture protocol sends as a bearer (`@posthog/core`, `capture-v1`). `posthog-js`
 * sends none today. Any other key — another project's, a project secret key, a personal API key —
 * is a request this site's integration never makes, and the relay does not lend it the way.
 */
const AUTHORIZATION = `Bearer ${POSTHOG_TOKEN}`;

const NOT_STORED = 'private, no-store';

/**
 * The largest body forwarded, in bytes. `posthog-js` sends its events in batches and a recording in
 * chunks of about a megabyte, so this is several times anything it sends. Anything larger is
 * refused before it is held: the route is open to anyone, and a body read whole into a Function's
 * memory is what a client could otherwise choose the size of.
 */
const BODY_LIMIT = 8 * 1024 * 1024;

/**
 * The most body bytes this Function holds at once, across every request it is reading or sending.
 * One body is limited by `BODY_LIMIT`; this limits how many of them at a time, since a client can
 * send several at once. `posthog-js` sends a few kilobytes at a time, a recording about a megabyte,
 * so it does not come near this; a request that would pass it is asked to come back (503 with
 * `Retry-After`), which `posthog-js` does, rather than refused.
 */
const BUFFERED_LIMIT = 32 * 1024 * 1024;

/**
 * What a body is first given, then doubled as it arrives, up to the length it declared: what a
 * request holds of `BUFFERED_LIMIT` follows what it has sent, not what it says it will send.
 */
const FIRST_CAPACITY = 64 * 1024;

/**
 * How long a body has to arrive, from the relay's first read of it. `posthog-js` sends kilobytes,
 * and a recording's megabyte, in well under this; a client that has not finished by then is let go,
 * with what it holds of `BUFFERED_LIMIT`.
 */
const UPLOAD_DEADLINE_MS = 10_000;

/** The next chunk of a body, or `timeout` if the deadline (`Date.now()` milliseconds) comes first. */
async function readBefore(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
): Promise<ReadableStreamReadResult<Uint8Array> | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, deadline - Date.now()), 'timeout');
  });
  try {
    return await Promise.race([reader.read(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Body bytes held now, across this Function's requests (`BUFFERED_LIMIT`). */
let buffered = 0;

/** One request's share of `buffered`, given back when the request no longer holds its body. */
class Reservation {
  private bytes = 0;

  take(bytes: number): boolean {
    if (buffered + bytes > BUFFERED_LIMIT) {
      return false;
    }
    buffered += bytes;
    this.bytes += bytes;
    return true;
  }

  release(): void {
    buffered -= this.bytes;
    this.bytes = 0;
  }
}

/** A `Content-Length` as a byte count, or `undefined` where there is none to trust. */
function declaredLength(value: string | null): number | undefined {
  if (value === null || !/^\d+$/u.test(value)) {
    return undefined;
  }
  return Number(value);
}

/**
 * The body, read into one buffer that grows as it arrives (`FIRST_CAPACITY`), never past the length
 * it declared, and that `reservation` holds a share of `BUFFERED_LIMIT` for. `too-large` past
 * `BODY_LIMIT`: a declared length past it is refused unread, and a read stops at the first byte
 * over. `busy` when the Function already holds as much as it may. `timeout` when the body has not
 * arrived by `UPLOAD_DEADLINE_MS`.
 */
async function boundedBody(
  request: Request,
  reservation: Reservation,
): Promise<Uint8Array<ArrayBuffer> | 'too-large' | 'busy' | 'timeout'> {
  const declared = declaredLength(request.headers.get('content-length'));
  if (declared !== undefined && declared > BODY_LIMIT) {
    return 'too-large';
  }
  if (request.body === null) {
    return new Uint8Array(0);
  }
  const reader = request.body.getReader();
  const deadline = Date.now() + UPLOAD_DEADLINE_MS;
  let buffer = new Uint8Array(0);
  let size = 0;
  for (;;) {
    const read = await readBefore(reader, deadline);
    if (read === 'timeout') {
      // Not awaited: a client that has stopped sending need not answer a cancel either.
      reader.cancel().catch(() => undefined);
      return 'timeout';
    }
    if (read.done) {
      return buffer.subarray(0, size);
    }
    const needed = size + read.value.byteLength;
    if (needed > BODY_LIMIT) {
      await reader.cancel();
      return 'too-large';
    }
    if (needed > buffer.byteLength) {
      const ceiling = declared !== undefined && needed <= declared ? declared : BODY_LIMIT;
      const capacity = Math.min(ceiling, Math.max(needed, buffer.byteLength * 2, FIRST_CAPACITY));
      if (!reservation.take(capacity - buffer.byteLength)) {
        await reader.cancel();
        return 'busy';
      }
      const grown = new Uint8Array(capacity);
      grown.set(buffer.subarray(0, size));
      buffer = grown;
    }
    buffer.set(read.value, size);
    size = needed;
  }
}

function upstreamUrl(request: Request, hosts: PostHogHosts): URL | undefined {
  const incoming = new URL(request.url);
  if (!incoming.pathname.startsWith(`${RELAY_PATH}/`)) {
    return undefined;
  }
  const path = incoming.pathname.slice(RELAY_PATH.length);
  const assets = path.startsWith('/static/') || path.startsWith('/array/');
  // The path is set on a URL that already has its host, never parsed against one: `//elsewhere/…`
  // must stay a path on PostHog's host rather than become a host of its own.
  const target = new URL(assets ? hosts.assets : hosts.api);
  target.pathname = path;
  target.search = incoming.search;
  return target;
}

function forwardedHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  for (const [name, value] of incoming) {
    if (name.startsWith('posthog-')) {
      headers.set(name, value);
    }
  }
  const authorization = incoming.get('authorization');
  if (POSTHOG_TOKEN !== '' && authorization === AUTHORIZATION) {
    headers.set('authorization', authorization);
  }
  // The first address is the client's: each proxy on the way appends its own after it.
  const client = incoming.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (client !== undefined && client !== '') {
    headers.set('x-forwarded-for', client);
  }
  return headers;
}

function returnedHeaders(upstream: Headers): Headers {
  const headers = new Headers();
  for (const name of RETURNED_RESPONSE_HEADERS) {
    const value = upstream.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  // An answer PostHog said nothing about caching — an event's, a flag's — is this visitor's alone.
  if (!headers.has('cache-control')) {
    headers.set('cache-control', NOT_STORED);
  }
  return headers;
}

async function relay(request: Request): Promise<Response> {
  if (POSTHOG_TOKEN === '' || POSTHOG_HOSTS === undefined) {
    return new Response(null, { status: 404, headers: { 'cache-control': NOT_STORED } });
  }
  if (!verdictAllows(verdictForCountry(visitorCountry(request.headers)))) {
    return new Response(null, { status: 403, headers: { 'cache-control': NOT_STORED } });
  }
  const target = upstreamUrl(request, POSTHOG_HOSTS);
  if (target === undefined) {
    return new Response(null, { status: 404, headers: { 'cache-control': NOT_STORED } });
  }
  // Read whole, within the limits: a buffered body is one every runtime this site runs on can send.
  // Held until PostHog has answered, which it does once it has the whole body.
  const reservation = new Reservation();
  let upstream: Response;
  try {
    const body =
      request.method === 'GET' || request.method === 'HEAD'
        ? null
        : await boundedBody(request, reservation);
    if (body === 'too-large') {
      return new Response(null, { status: 413, headers: { 'cache-control': NOT_STORED } });
    }
    if (body === 'timeout') {
      return new Response(null, { status: 408, headers: { 'cache-control': NOT_STORED } });
    }
    if (body === 'busy') {
      return new Response(null, {
        status: 503,
        headers: { 'cache-control': NOT_STORED, 'retry-after': '1' },
      });
    }
    upstream = await fetch(target, {
      method: request.method,
      headers: forwardedHeaders(request.headers),
      body,
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return new Response(null, { status: 502, headers: { 'cache-control': NOT_STORED } });
  } finally {
    reservation.release();
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: returnedHeaders(upstream.headers),
  });
}

export const GET = relay;
export const POST = relay;
