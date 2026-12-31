import type { ByteRange } from '@stayingupwind/core/request';
import { isDeadlineError, releaseStream, withDeadline } from '@stayingupwind/core/util';
import {
  PREFETCH_BLOB_PATH,
  PREFETCH_INTERNAL_ORIGIN,
  PREFETCH_SERVICE_BINDING,
} from '@stayingupwind/host/bindings';
import type { BundleBlobReader, BundleBlobsInit } from '@stayingupwind/runtime/bundle-blobs';

import type { GiveBack } from '../isolate-room.ts';
import {
  beginBody,
  type BodyRead,
  FUNCTION_READ_BYTES,
  functionReadBudget,
} from './read-budget.ts';

/**
 * One blob of a deployment's own bundle, read from the Worker that keeps the build's outputs.
 *
 * The adapter can leave a build's prefetch segments out of the Function — a large share of a large
 * application's bundle — and the edge serves those prefetches from the artifacts the deployment was
 * published with. This is how the Function answers one the edge could not: a middleware that
 * failed, an edge with no manifest to read, a request that reached the Worker without the edge
 * serving the prefetch at all. The same reader also answers an unshipped static file a rewrite
 * lands on. Shipped bytes and artifacts served by the edge do not pass through this fallback.
 *
 * This optional fallback accepts body bytes up to 32 MiB, sharing the Function isolate's existing
 * artifact/record read room. Its native buffer has one extra sentinel byte. A larger bundle blob still deploys and can be shipped or served by
 * the edge; this fallback fails, which the runtime logs and treats as a missing blob. Its claim
 * covers the owned read, not every response that may retain returned bytes afterward.
 *
 * Beside `createCacheHost` and nothing to do with it (`@stayingupwind/runtime/bundle-blobs`): a
 * bundle blob is not a cache entry, and a deployment given no cache still has a bundle to read.
 */

/** A blob the Worker does not hold. Everything else it says is a failure, and is thrown. */
const HTTP_NOT_FOUND = 404;
const HTTP_OK = 200;
const HTTP_PARTIAL_CONTENT = 206;

/**
 * How long one blob may take, from the request to its last byte. The Worker that keeps the build's
 * outputs reads the blob from R2, and one that answered its headers and then went quiet in the body
 * would hold the Function's answer open until the runtime ended it. What an artifact's copy is
 * given (`COPY_READ_LIMIT_MS`): a prefetch segment is kilobytes, and one this slow is better given
 * up — the client navigates instead of prefetching.
 */
const BLOB_READ_MS = 10_000;

/** The one call a deployment's Worker makes on the prefetch Worker, as its binding takes it. */
interface PrefetchService {
  fetch(request: Request): Promise<Response>;
}

const WRONG_LENGTH = 'bundle blob length mismatch';

/** A declared bundle size, held to the isolate's existing whole-read ceiling. */
function readLimit(expected: number | undefined): number {
  if (expected === undefined) return FUNCTION_READ_BYTES;
  if (!Number.isSafeInteger(expected) || expected < 0 || expected > FUNCTION_READ_BYTES) {
    throw new Error('bundle blob exceeds the Function read budget');
  }
  return expected;
}

const WRONG_RANGE = 'bundle blob range mismatch';

/** Only a closed range within the immutable object can reserve less room than the whole blob. */
function expectedLength(
  size: number | undefined,
  range: ByteRange | undefined,
): number | undefined {
  if (range === undefined) return size;
  if (
    size === undefined ||
    !Number.isSafeInteger(size) ||
    !Number.isSafeInteger(range.start) ||
    !Number.isSafeInteger(range.end) ||
    range.start < 0 ||
    range.start > range.end ||
    range.end >= size
  )
    throw new Error(WRONG_RANGE);
  return range.end - range.start + 1;
}

/** Only take bytes for this request. A reader from before ranged reads can send a whole 200. */
function receivedBlob(
  answer: Response,
  signal: AbortSignal,
  size: number | undefined,
  range: ByteRange | undefined,
): boolean {
  if (signal.aborted) {
    releaseStream(answer.body, 'bundle blob arrived after its deadline');
    signal.throwIfAborted();
  }
  if (!answer.ok) {
    releaseStream(answer.body, 'bundle blob not served');
    if (answer.status === HTTP_NOT_FOUND) return false;
    throw new Error(`the prefetch Worker answered ${answer.status} for a bundle blob`);
  }
  if (
    range !== undefined &&
    answer.status !== HTTP_OK &&
    (answer.status !== HTTP_PARTIAL_CONTENT ||
      answer.headers.get('content-range') !==
        `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`)
  ) {
    releaseStream(answer.body, WRONG_RANGE);
    throw new Error(WRONG_RANGE);
  }
  return true;
}

/** The blob's bytes, with room held until its owned consumer has actually stopped. */
async function blobOf(
  service: PrefetchService,
  request: Request,
  size: number | undefined,
  range: ByteRange | undefined,
): Promise<Uint8Array | undefined> {
  let expected = expectedLength(size, range);
  let limit = readLimit(expected);
  const room = functionReadBudget();
  // The extra byte is the native reader's sentinel; the ceiling needs one byte beyond its claim.
  let release: GiveBack | undefined =
    room.takeAtOnce(limit + 1) ?? (await room.take(limit + 1, request.signal));
  let reading: BodyRead | undefined;
  const abort = (): void => {
    releaseStream(reading?.reader, 'bundle blob read abandoned');
  };
  try {
    const answer = await service.fetch(request);
    if (!receivedBlob(answer, request.signal, size, range)) return undefined;
    if (range !== undefined && answer.status === HTTP_OK) {
      // An older prefetch Worker sent the whole object. Give back the smaller claim before
      // waiting for a larger one, so overlapping readers cannot hold each other up.
      release();
      release = undefined;
      try {
        expected = size;
        limit = readLimit(size);
        release = room.takeAtOnce(limit + 1) ?? (await room.take(limit + 1, request.signal));
        request.signal.throwIfAborted();
      } catch (error) {
        releaseStream(answer.body, 'whole bundle blob not admitted');
        throw error;
      }
    }
    if (answer.body === null) {
      if (expected !== undefined && expected !== 0) throw new Error(WRONG_LENGTH);
      return new Uint8Array();
    }
    reading = beginBody(answer.body, limit, 'bundle blob');
    request.signal.addEventListener('abort', abort, { once: true });
    const result = await reading.pending;
    request.signal.throwIfAborted();
    const bytes = result instanceof Uint8Array ? result : (result.value ?? new Uint8Array());
    if (bytes.byteLength > limit || (expected !== undefined && bytes.byteLength !== expected)) {
      throw new Error(WRONG_LENGTH);
    }
    return bytes;
  } catch (error) {
    abort();
    throw error;
  } finally {
    request.signal.removeEventListener('abort', abort);
    try {
      reading?.reader.releaseLock();
    } finally {
      release?.();
    }
  }
}

/**
 * The reader for these bindings, or nothing where the deployment was given no `ARKOR_PREFETCH` —
 * which the runtime reads as a blob nobody has, as it does where it is given no reader at all.
 *
 * No token travels with the request, and content addressing is the whole of why: a Function can ask
 * only for a hash its own bundle names, and the prefetch Worker answers no listing and no prefix. A
 * read that fails is thrown rather than swallowed, so the runtime logs it — the difference between
 * a blob that was never there and a Worker that is failing. So is one that runs past
 * `BLOB_READ_MS`, the request under it let go of with it.
 */
export function createBundleBlobReader(init: BundleBlobsInit): BundleBlobReader | undefined {
  const binding = init.env?.[PREFETCH_SERVICE_BINDING];
  if (typeof binding !== 'object' || binding === null) {
    return undefined;
  }
  const service = binding as PrefetchService;
  return async (sha256, expectedByteLength, range) => {
    // Encoded, though a bundle's own hashes are hex: the path is what the Worker builds its key
    // from, and a value that could carry a slash would be asking for a key of another shape.
    const url = new URL(
      `${PREFETCH_BLOB_PATH}${encodeURIComponent(sha256)}`,
      PREFETCH_INTERNAL_ORIGIN,
    );
    // The race is what bounds the wait, through the body as well as the headers; the signal is what
    // lets go of the request under it, whatever the binding makes of it.
    const controller = new AbortController();
    const request = new Request(url, { signal: controller.signal });
    if (range !== undefined)
      request.headers.set('range', `bytes=${String(range.start)}-${String(range.end)}`);
    try {
      return await withDeadline(
        blobOf(service, request, expectedByteLength, range),
        BLOB_READ_MS,
        'bundle blob read',
      );
    } catch (error) {
      if (isDeadlineError(error)) {
        controller.abort(error);
      }
      throw error;
    }
  };
}
