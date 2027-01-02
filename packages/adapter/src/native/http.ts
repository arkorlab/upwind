import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import { PLATFORM_REQUEST_HEADERS } from '@stayingupwind/core/paas';
import { handedOnAsSent, PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

import { compressAnswer, compressor } from './compression.ts';
import { nativeBody } from './request-body.ts';

const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
const HTTP_NO_CONTENT = 204;
const HTTP_RESET_CONTENT = 205;
const HTTP_NOT_MODIFIED = 304;
const BODYLESS = new Set([HTTP_NO_CONTENT, HTTP_NOT_MODIFIED, HTTP_RESET_CONTENT]);

export function nativeOrigin(value: string): URL {
  const origin = new URL(value);
  if (
    (origin.protocol !== 'http:' && origin.protocol !== 'https:') ||
    origin.username !== '' ||
    origin.password !== '' ||
    origin.pathname !== '/' ||
    origin.search !== '' ||
    origin.hash !== ''
  )
    throw new Error('the public origin must be an HTTP(S) origin without a path or credentials');
  return origin;
}

/** Only this public boundary removes control headers; internal captures keep their protocol. */
function publicHeaders(req: IncomingMessage, origin: URL): Headers {
  const headers = new Headers();
  for (let index = 0; index + 1 < req.rawHeaders.length; index += 2) {
    headers.append(req.rawHeaders[index] ?? '', req.rawHeaders[index + 1] ?? '');
  }
  const nominated = (headers.get('connection') ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase());
  for (const names of [HOP_HEADERS, nominated, PLATFORM_REQUEST_HEADERS]) {
    for (const name of names) if (name !== '') headers.delete(name);
  }
  // Snapshot before deleting: a live Headers iterator can skip the next field after a removal.
  const names = [...headers.keys()];
  for (const name of names) {
    if (name === 'forwarded' || !handedOnAsSent(name)) headers.delete(name);
  }
  headers.set('host', origin.host);
  headers.set('x-forwarded-host', origin.host);
  headers.set('x-forwarded-proto', origin.protocol.slice(0, -1));
  return headers;
}

export function nativeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  configuredOrigin?: URL,
): Request {
  const target = req.url ?? '/';
  if (!target.startsWith('/')) throw new Error('an origin-form request target is required');
  const origin = configuredOrigin ?? nativeOrigin(`http://${req.headers.host ?? ''}`);
  const headers = publicHeaders(req, origin);
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort(new Error('client disconnected'));
  };
  const uploadClosed = (): void => {
    if (!req.complete) abort();
  };
  const closed = (): void => {
    if (!res.writableFinished) abort();
    req.off('close', uploadClosed);
  };
  req.once('close', uploadClosed);
  res.once('close', closed);
  if ((req.destroyed && !req.complete) || res.destroyed) abort();
  const method = req.method ?? 'GET';
  const init: RequestInit & { duplex: 'half' } = {
    method,
    headers,
    signal: controller.signal,
    duplex: 'half',
    ...(!(method === 'GET' || method === 'HEAD') && { body: nativeBody(req, res) }),
  };
  // Concatenation deliberately keeps a // pathname from becoming a new authority.
  return new Request(`${origin.origin}${target}`, init);
}

// Limit the copy out of a complete GET to one small write. Larger
// responses, and any response that could still be producing bytes, stream.
const SINGLE_WRITE_BYTES = 16_384;

export interface NativeResponseOptions {
  /** Only the Function that made this body knows whether it is complete. */
  readonly isBufferedGet?: (body: ReadableStream<Uint8Array> | null, limit: number) => boolean;
  /** Compress as `next start` does (`compression.ts`); off where `next.config` sets `compress: false`. */
  readonly compress?: boolean;
}

/**
 * Stream headers before reading a PPR shell. It never waits for the deferred render. A compressed
 * shell is flushed chunk by chunk as it is read (`compressor`).
 *
 * An answer whose client has left goes nowhere, and its body is let go of: `pipeline` refuses a
 * destination already closed before it listens to the body it was to read. Such a body was never
 * cancelled, so its source went on for nobody, and one that failed later — another origin's, whose
 * bytes are not in the coding it names — was an `error` with no listener, which ended the process.
 */
export async function writeNativeResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
  options: NativeResponseOptions = {},
): Promise<void> {
  if (res.destroyed) {
    releaseStream(response.body, 'client disconnected');
    return;
  }
  const nominated = new Set(
    (response.headers.get('connection') ?? '').split(',').map((name) => name.trim().toLowerCase()),
  );
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name === 'x-next-cache-tags' || name.startsWith(PLATFORM_HEADER_PREFIX)) continue;
    if (name !== 'set-cookie' && !HOP_HEADERS.has(name) && !nominated.has(name))
      res.setHeader(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
  const bodiless = req.method === 'HEAD' || BODYLESS.has(response.status) || response.body === null;
  const coding = options.compress === true ? compressAnswer(req, res, !bodiless) : undefined;
  if (bodiless) {
    // Not awaited: a body that never acknowledges the cancel must not hold the headers back, nor one
    // that refuses it fail them.
    releaseStream(response.body, 'no body to send');
    res.end();
    return;
  }
  // Node can send the headers with the bytes it already has. A stream
  // holding EOF for an independent cache write no longer has the mark.
  if (coding === undefined && options.isBufferedGet?.(response.body, SINGLE_WRITE_BYTES) === true) {
    const bytes = await response.bytes();
    if (!res.closed) res.end(bytes);
    return;
  }
  res.flushHeaders();
  const body = Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>);
  await (coding === undefined ? pipeline(body, res) : pipeline(body, compressor(coding), res));
}
