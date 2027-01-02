import { Buffer } from 'node:buffer';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { CAPTURE_GET_SYMBOL } from '@stayingupwind/core/next';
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

/** Owned by the bounded reader. Next can finish the response once it has read or released it. */
export interface BodyRead {
  done?: (kept: boolean) => void;
}

export type LocalGet = (request: Request, url: string) => LocalResponse;

/**
 * Next's revalidation transport does not need a second HTTP exchange for a request we
 * already made in memory. Only for a synthetic GET. Let the usual capture read the body:
 * a cookie, a dynamic response or the byte limit can end that read at any point.
 */
export function captureGet(request: Request, url: string, read?: BodyRead): LocalResponse {
  // Next calls headers.hasOwnProperty on a normal object. Only an own
  // Host field may replace the URL's host on this synthetic request.
  const fields = Object.fromEntries(request.headers);
  const headers = Object.hasOwn(fields, 'host')
    ? fields
    : { ...fields, host: new URL(request.url).host };
  const answer = Promise.withResolvers<Response>();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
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
    if (controller === undefined) return true;
    controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    paused = (controller.desiredSize ?? 0) <= 0;
    return !paused;
  }
  // A chunk-count queue makes Next wait for drain after even a tiny JSON
  // response. Buffer at most one ordinary 16 KiB write before applying pressure.
  function writtenBody(): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>(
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
  }
  const fail = (reason: unknown): void => {
    if (ended) return;
    ended = true;
    answer.reject(reason);
    controller?.error(reason);
  };
  function respond(body?: ReadableStream<Uint8Array> | null): boolean {
    if (sent) return true;
    const { statusCode: status } = res;
    try {
      const source = NULL_BODY_STATUSES.has(status) ? null : body;
      const captured = new Response(source === undefined ? writtenBody() : source, {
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
  // sendResponse has merged headers but has not piped the Web body to Node yet.
  // Hold Next's finish/close until the same reader that checks the size and cookies
  // is done. Unpatched serializers and raw writes still use the paced writer above.
  if (read !== undefined) {
    Reflect.set(res, Symbol.for(CAPTURE_GET_SYMBOL), (raw: Response): Promise<void> => {
      if (!respond(raw.body)) return Promise.resolve();
      const delivered = Promise.withResolvers<undefined>();
      read.done = (kept) => {
        try {
          if (kept) res.end();
          else res.destroy();
        } finally {
          delivered.resolve(undefined);
        }
      };
      return delivered.promise;
    });
  }
  res.once('finish', () => {
    if (ended || !respond()) return;
    ended = true;
    controller?.close();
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
}
