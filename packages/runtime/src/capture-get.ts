import { Buffer } from 'node:buffer';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { NULL_BODY_STATUSES } from '@stayingupwind/core/request';
import { createRequestResponseMocks } from 'next/dist/server/lib/mock-request.js';

// Informational responses have no recipient on a synthetic request. Honour
// their callback without writing their headers onto the cacheable response.
const writeInformation: ServerResponse['writeInformation'] = (
  _code,
  fields,
  callback?: () => void,
) => {
  const done = typeof fields === 'function' ? fields : callback;
  if (done !== undefined) queueMicrotask(done);
};

export interface LocalResponse {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly answer: Promise<Response>;
}

export type LocalGet = (request: Request, url: string) => LocalResponse;

/**
 * Next's revalidation transport does not need a second HTTP exchange for a request we
 * already made in memory. Only for a synthetic GET. Let the usual capture read the body:
 * a cookie, a dynamic response or the byte limit can end that read at any point.
 */
export const captureGet: LocalGet = (request, url) => {
  // Next calls headers.hasOwnProperty on a normal object. Only an own
  // Host field may replace the URL's host on this synthetic request.
  const fields = Object.fromEntries(request.headers);
  const headers = Object.hasOwn(fields, 'host')
    ? fields
    : { ...fields, host: new URL(request.url).host };
  const answer = Promise.withResolvers<Response>();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let paused = false;
  let sent = false;
  let ended = false;
  const created = createRequestResponseMocks({
    method: 'GET',
    url,
    headers,
    resWriter: write,
  });
  // Next.js uses both fields in its own revalidation and omits them from the published types.
  const res = created.res as typeof created.res & {
    readonly headers: Headers;
    readonly hasStreamed: Promise<boolean>;
  };
  const response = Object.assign(res, { writeInformation });
  function write(chunk: Uint8Array | string): boolean {
    if (ended) return false;
    if (!respond()) return false;
    if (NULL_BODY_STATUSES.has(res.statusCode)) return true;
    controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    paused = (controller.desiredSize ?? 0) <= 0;
    return !paused;
  }
  // A chunk-count queue makes Next wait for drain after even a tiny JSON
  // response. Buffer at most one ordinary 16 KiB write before applying pressure.
  const body = new ReadableStream<Uint8Array>(
    {
      start(stream) {
        controller = stream;
      },
      pull() {
        if (paused) {
          paused = false;
          res.emit('drain');
        }
      },
      cancel() {
        ended = true;
        res.destroy();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: 16_384 }),
  );
  const fail = (reason: unknown): void => {
    if (ended) return;
    ended = true;
    answer.reject(reason);
    controller.error(reason);
  };
  function respond(): boolean {
    if (sent) return true;
    const { statusCode: status } = res;
    try {
      const captured = new Response(NULL_BODY_STATUSES.has(status) ? null : body, {
        status,
        headers: res.headers,
      });
      sent = true;
      res.headersSent = true;
      answer.resolve(captured);
      return true;
    } catch (error) {
      fail(error);
      res.destroy();
      return false;
    }
  }
  res.once('finish', () => {
    if (ended || !respond()) return;
    ended = true;
    controller.close();
  });
  res.once('close', () => {
    if (!ended) fail(new Error('static GET ended before its body'));
  });
  res.once('error', fail);
  void res.hasStreamed.catch(fail);
  const { req } = created;
  // The mock's default getters throw. Give request instrumentation the synthetic request only.
  Object.defineProperties(req, {
    signal: { value: request.signal },
    rawHeaders: { value: Object.entries(headers).flat() },
    aborted: { value: false },
    complete: { value: true },
  });
  return {
    req: req as typeof req & { readonly signal: AbortSignal },
    res: response,
    answer: answer.promise,
  };
};
