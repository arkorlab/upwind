/** The end of a body, which can wait there. */
export interface HeldEnd {
  /** Whether it is still to come: a body that has ended has nothing left to hold. */
  readonly open: boolean;
  /** What it waits for, called once its reader has come to it. */
  landed: (() => Promise<void>) | undefined;
}

/**
 * The bodies the runtime writes itself, which hold their own end for the cache writes of their
 * request (`withWritesLanded`, in `serve.ts`). Any other is piped through a stream that holds it in
 * its place, and so are its bytes, the first one's too: of an answer of 25 MB, that was half of the
 * Function's work.
 */
const ends = new WeakMap<ReadableStream<Uint8Array>, HeldEnd>();

// A complete Route Handler generation has already been read through EOF.
// This marker follows its bytes across changes to response headers.
const buffered = new WeakMap<ReadableStream<Uint8Array>, number>();

export function bufferedGet(response: Response, byteLength: number): Response {
  if (response.body !== null) buffered.set(response.body, byteLength);
  return response;
}

export function isBufferedGet(body: ReadableStream<Uint8Array> | null, limit = Infinity): boolean {
  if (body === null) return false;
  const length = buffered.get(body);
  return length !== undefined && length <= limit;
}

/** `body`, whose end waits for what `end` is given. */
export function withHeldEnd(
  body: ReadableStream<Uint8Array>,
  end: HeldEnd,
): ReadableStream<Uint8Array> {
  ends.set(body, end);
  return body;
}

/** Has `body` end only once `landed` has settled. False where it cannot hold its end itself. */
export function endAfter(body: ReadableStream<Uint8Array>, landed: () => Promise<void>): boolean {
  const end = ends.get(body);
  if (end?.open !== true) {
    return false;
  }
  end.landed = landed;
  return true;
}
