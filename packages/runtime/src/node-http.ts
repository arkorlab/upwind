import { type IncomingMessage, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import { releaseStream } from '@stayingupwind/core/util';

import { HeaderBytes } from './header-bytes.ts';

/** Hop-by-hop headers belong to each HTTP connection, never to its forwarded message. */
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
const HEADER_TOKEN = /^[!#$%&'*+.^`|~\w-]+$/u;

/** Snapshot names before deletion so consecutive internal headers are all removed. */
export function removeNodeControlHeaders(headers: Headers): void {
  const names = [...headers.keys()];
  for (const name of names) {
    if (name.startsWith('x-upwind-')) headers.delete(name);
  }
}

export function messageHeaders(message: IncomingMessage): Headers {
  const headers = new Headers();
  for (let index = 0; index + 1 < message.rawHeaders.length; index += 2) {
    const name = message.rawHeaders[index];
    const value = message.rawHeaders[index + 1];
    if (name !== undefined && value !== undefined && !HOP_HEADERS.has(name.toLowerCase())) {
      headers.append(name, value);
    }
  }
  const connections = (message.headers.connection ?? '').split(',');
  for (const value of connections) {
    const name = value.trim();
    if (HEADER_TOKEN.test(name)) headers.delete(name);
  }
  return headers;
}

export function messageRequest(
  message: IncomingMessage,
  url: string,
  headers: Headers,
  signal: AbortSignal,
): Request {
  const method = message.method ?? 'GET';
  const init: RequestInit & { duplex?: 'half' } = { method, headers, signal };
  const framed =
    message.headers['transfer-encoding'] !== undefined ||
    Number(message.headers['content-length']) > 0;
  if (method !== 'GET' && method !== 'HEAD' && framed) {
    init.body = Readable.toWeb(message) as ReadableStream<Uint8Array>;
    init.duplex = 'half';
  }
  return new Request(url, init);
}

/**
 * Flush headers immediately, preserve separate cookies, and let Node's pipeline apply backpressure.
 *
 * Every other header goes out as the answer carries it, `content-length` and `content-encoding`
 * included, so whatever made the answer is what keeps them true of its bytes. A Node.js handler's
 * answer is the one the loopback bridge read with `node:http`, which never decodes and frames the
 * body by what the handler wrote (`ownFraming`): its coding is the handler's own, and a route that
 * compresses its body keeps it, as `next start` writes such a route's bytes untouched. An Edge
 * entrypoint's answer is a Web `Response` the application handed back, and one that hands a `fetch`
 * on unchanged carries decoded bytes under the encoded length and the coding they arrived with
 * (GHSA-pc58-hwjq-p385): the entry module the adapter writes for this server takes `content-length`,
 * `content-encoding` and `transfer-encoding` off each such answer (`node-edge-answer.ts`), as
 * Next.js's sandbox does for every Edge function's result.
 *
 * An answer whose client has left is sent nowhere, and its body is let go of. `pipeline` refuses an
 * output already closed before it listens to the body it was to read: never cancelled, the handler
 * wrote on for nobody, and one that failed was an `error` with no listener, which ends the process.
 */
export async function sendWebResponse(response: Response, output: ServerResponse): Promise<void> {
  if (output.destroyed) {
    releaseStream(response.body, 'client disconnected');
    return;
  }
  const bytes = new HeaderBytes();
  output.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name !== 'set-cookie' && !HOP_HEADERS.has(name)) output.setHeader(name, bytes.of(value));
  }
  const cookies = response.headers.getSetCookie().map((cookie) => bytes.of(cookie));
  if (cookies.length > 0) output.setHeader('set-cookie', cookies);
  bytes.flush(output);
  if (response.body === null) {
    output.end();
    return;
  }
  await pipeline(
    Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>),
    output,
  );
}
