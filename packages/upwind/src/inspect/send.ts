import http from 'node:http';

import { NULL_BODY_STATUSES } from '@stayingupwind/core/request';
import { isHtmlContentType } from '@stayingupwind/core/util';
import { ANSWER_HEADER_BYTES, decodedBody } from '@stayingupwind/local';

import { type DocumentReading, readDocument } from './document.ts';

/**
 * One request of `upwind inspect`, sent with exactly the headers it names, and its answer read to its
 * last byte.
 *
 * Over `node:http`, as the check reads (`@stayingupwind/local`'s `reading.ts`), and not through
 * `fetch`, which sends no request quite as it is written: it sets `sec-fetch-mode` itself, to the
 * mode of a request a script makes (`cors`) — never `navigate`, which a browser alone sends — and adds
 * an `accept-language` and an `accept-encoding` where the request names none. A browser's navigation
 * sent through it is passed on by the edge as a script's request is (`sec-fetch-mode`), and a page
 * the edge serves from its stored shell is said to have been handed to the Function.
 */

export interface Sent {
  readonly status: number;
  /** The answer's headers as `fetch` would have them: each name once, its values joined in order. */
  readonly headers: Headers;
  /** How long its body was, as it was sent. */
  readonly bytes: number;
  /** What was read of it, where it is an HTML document. */
  readonly document: DocumentReading | undefined;
  /** How long the answer took to begin and to end, from when it was asked. */
  readonly headersMs: number;
  readonly totalMs: number;
}

/** What a request fails with: an `Error`, whatever was thrown or aborted with. */
function errorOf(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(String(thrown));
}

/** The headers as they came (`rawHeaders`), in one `Headers`. */
function headersOf(raw: readonly string[]): Headers {
  const headers = new Headers();
  for (let at = 0; at + 1 < raw.length; at += 2) {
    headers.append(raw[at] ?? '', raw[at + 1] ?? '');
  }
  return headers;
}

/**
 * `GET url` with `headers` and nothing else, read to its last byte by `deadlineMs`. No redirect is
 * followed: `node:http` follows none. A deadline that passes before the last byte fails the request
 * with the deadline's own reason, whether the answer had begun or not; a connection that closes
 * before any answer fails it as well, whether or not it said why — as one does that is answered with
 * a switch of protocols it did not ask for.
 */
export function send(
  url: URL,
  headers: Readonly<Record<string, string>>,
  deadlineMs: number,
): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const deadline = AbortSignal.timeout(deadlineMs);
    // A connection of its own: each answer is timed from the same start, and nothing is left open
    // once it has ended.
    const asked = { method: 'GET', headers, agent: false, maxHeaderSize: ANSWER_HEADER_BYTES };
    let answered = false;
    const request = http.request(url, asked, (response) => {
      answered = true;
      const headersMs = performance.now() - started;
      let said: Headers;
      try {
        said = headersOf(response.rawHeaders);
      } catch (error) {
        request.destroy();
        reject(errorOf(error));
        return;
      }
      // Read to its last byte, each chunk let go of as it comes: a large file is never held whole.
      // An answer that has no body may still name the type and the coding one would have had.
      const status = response.statusCode ?? 0;
      const html = !NULL_BODY_STATUSES.has(status) && isHtmlContentType(said.get('content-type'));
      const document = html ? readDocument() : undefined;
      let bytes = 0;
      response.on('error', reject);
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.byteLength;
      });
      // An application may answer in a coding none was asked for: a document is read undone of it.
      const body = html ? decodedBody(response) : response;
      body.on('error', reject);
      body.on('data', (chunk: Buffer) => {
        document?.read(chunk);
      });
      body.on('end', () => {
        resolve({
          status,
          headers: said,
          bytes,
          document: document?.end(),
          headersMs,
          totalMs: performance.now() - started,
        });
      });
    });
    const expired = (): void => {
      const phase = answered ? 'reading the response body' : 'waiting for response headers';
      reject(new DOMException(`timed out after ${String(deadlineMs)} ms ${phase}`, 'TimeoutError'));
      request.destroy();
    };
    deadline.addEventListener('abort', expired, { once: true });
    request.on('close', () => {
      deadline.removeEventListener('abort', expired);
      // An answer that began ends or fails on its own; with none, nothing else would settle this.
      if (!answered) {
        reject(new Error('the connection closed with no answer'));
      }
    });
    request.on('error', reject);
    request.end();
  });
}
