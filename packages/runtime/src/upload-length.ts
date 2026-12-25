/**
 * An upload the Function sends on through a stream of its own, framed as the client framed it.
 *
 * A Worker sends such a stream with a length only where the stream itself has one
 * (`FixedLengthStream`), and ignores a `Content-Length` set by hand. Any other it sends in chunks,
 * and ends with the last of them even where the stream failed: whoever reads that would take what
 * came of an upload the client broke off for all of it.
 */

// The runtime also runs under Node, where the Workers stream is absent.
declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/** Only the headers from before middleware ran describe the bytes the client sends. */
export function uploadLength(headers: Headers | undefined): number | undefined {
  if (headers === undefined || headers.has('transfer-encoding')) return;
  const value = headers.get('content-length');
  if (value === null || !/^\d+$/u.test(value)) return;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : undefined;
}

/** An upload as a stream that has its length, which one that failed falls short of. */
export function withLength(
  upload: ReadableStream<Uint8Array>,
  length: number | undefined,
): ReadableStream<Uint8Array> | undefined {
  if (length === undefined || typeof FixedLengthStream === 'undefined') return;
  const fixed = new FixedLengthStream(length);
  void upload.pipeTo(fixed.writable).catch(() => {
    // A failed upload errors the readable side. A cancelled fetch has stopped reading it.
  });
  return fixed.readable;
}

/** An upload that aborts the request it is sent in where it fails, rather than leave that to end. */
function abortingWith(
  upload: ReadableStream<Uint8Array>,
  request: AbortController,
): ReadableStream<Uint8Array> {
  const reader = upload.getReader();
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        try {
          const next = await reader.read();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        } catch (error) {
          request.abort(error);
          throw error;
        }
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
}

/** What to send an upload on with: its body, and the signal that ends the request where it fails. */
export type SentUpload = Pick<RequestInit, 'signal'> & {
  readonly body: ReadableStream<Uint8Array>;
};

/** What to `fetch` with for an upload that says no length: one whose failure aborts the request. */
export function sentUnsized(upload: ReadableStream<Uint8Array>): SentUpload {
  // Node's own `fetch` cuts a request short whose body failed.
  if (typeof FixedLengthStream === 'undefined') return { body: upload };
  const request = new AbortController();
  return { body: abortingWith(upload, request), signal: request.signal };
}

/**
 * What to `fetch` another origin with for an upload that came under `headers`: of the length they
 * declare, which Node's own `fetch` sends as it is, or, where they declare none, one whose failure
 * aborts the request.
 */
export function sentUnder(upload: ReadableStream<Uint8Array>, headers: Headers): SentUpload {
  const fixed = withLength(upload, uploadLength(headers));
  return fixed === undefined ? sentUnsized(upload) : { body: fixed };
}
