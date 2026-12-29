import type { StaticFileEntry } from '@stayingupwind/core/manifest';
import { releaseStream } from '@stayingupwind/core/util';

import { inEdgeSpan } from '../observability/spans.ts';
import {
  asksBlobWorker,
  type BlobRange,
  type FileBody,
  type FileReadProgress,
  readShippedBucket,
  readShippedFile,
} from '../preview/blobs.ts';
import type { StaticFileContext } from '../strategies/context.ts';

/**
 * The bytes of a file the build shipped, read from storage: whole or one range, at once or ahead of
 * the middleware that decides whether they go out. What is answered with them is `static-file.ts`'s.
 */

/** What a read is made with. */
type FileStorage = Pick<StaticFileContext, 'env' | 'runtime'>;

/** What a read of storage came to: the file's bytes, if storage holds them, and what it took. */
export interface FileRead {
  readonly file: FileBody | undefined;
  /** Requests it made: the blob Worker's, the bucket's, or both, one each that was asked. */
  readonly requests: number;
}

/** The part of a whole file a range asks for; the rest of the stream is let go. */
function sliceStream(
  body: ReadableStream<Uint8Array>,
  range: BlobRange,
): ReadableStream<Uint8Array> {
  let position = 0;
  // Terminated at the requested end rather than read to the end of the object: a one-byte range of
  // a megabyte otherwise pulls the whole of it through the isolate to throw it away.
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        const chunkStart = position;
        position += chunk.byteLength;
        const from = Math.max(range.start, chunkStart) - chunkStart;
        const to = Math.min(range.end + 1, position) - chunkStart;
        if (from < to) {
          controller.enqueue(chunk.subarray(from, to));
        }
        if (position > range.end) {
          controller.terminate();
        }
      },
    }),
  );
}

/**
 * The file's bytes, or the one range of them asked for: through the blob Worker, whose tiered
 * cache is what a data center reads a file from once any data center has; from the bucket where
 * that Worker is not bound or does not answer with them. Both stream, and nothing is copied on the
 * way: the cache that keeps a file is the blob Worker's.
 */
function readFile(
  edge: FileStorage,
  file: StaticFileEntry,
  range: BlobRange | undefined,
  progress?: FileReadProgress,
): Promise<FileRead> {
  return inEdgeSpan(edge.runtime, 'edge.static_file', () =>
    readFileBytes(edge, file, range, progress),
  );
}

async function readFileBytes(
  edge: FileStorage,
  file: StaticFileEntry,
  range: BlobRange | undefined,
  progress?: FileReadProgress,
): Promise<FileRead> {
  const read = await readShippedFile(edge.runtime.blobWorker, file, range, progress);
  if (read.kind !== 'bytes') {
    if (progress !== undefined) {
      progress.signal.throwIfAborted();
      progress.requests += 1;
    }
    const asked = read.kind === 'unanswered' ? 1 : 0;
    return {
      file: await readShippedBucket(edge.env.ARTIFACTS, file, range, progress),
      requests: asked + 1,
    };
  }
  // The whole file, to a request for a range: the Worker was reached without its cache in front.
  const body = range === undefined || read.partial ? read.body : sliceStream(read.body, range);
  return { file: { body, source: 'blob', cache: read.cache }, requests: 1 };
}

/** A shipped file's bytes as a stream, and the requests storage took to answer. */
export interface StoredStream extends Pick<FileRead, 'requests'> {
  /** `undefined` when storage does not hold the file. */
  readonly body: ReadableStream<Uint8Array> | undefined;
}

/** A shipped file's bytes, for something the edge derives from the file rather than serves as it is. */
export async function readStaticFileStream(
  edge: FileStorage,
  file: StaticFileEntry,
  progress?: FileReadProgress,
): Promise<StoredStream> {
  const read = await readFile(edge, file, undefined, progress);
  return { body: read.file?.body, requests: read.requests };
}

/** A read that has begun: what it came to, or what failed — never a rejection. */
type SettledRead =
  | { readonly kind: 'read'; readonly read: FileRead }
  | { readonly kind: 'failed'; readonly error: unknown };

/**
 * Observe a read from the moment it starts: the answer that takes it may not come for a while,
 * or at all, and a rejection meanwhile must not go unhandled.
 */
async function settle(read: Promise<FileRead>): Promise<SettledRead> {
  try {
    return { kind: 'read', read: await read };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/**
 * A read of the file a request asks for, started while the application's middleware decides
 * whether it may be answered at all (`hosted-gate.ts`): taken by the answer when the middleware
 * lets the request through to the same bytes, and let go otherwise.
 */
export interface EarlyFileRead {
  /** What was asked of storage: the one range, or the whole file. */
  readonly range: BlobRange | undefined;
  readonly read: Promise<SettledRead>;
  /** The request's context, which a read let go of is finished under. */
  readonly ctx: ExecutionContext;
  /** Whether the blob Worker was asked before the bucket, which a read that failed does not say. */
  readonly askedBlobWorker: boolean;
}

/** Begin a read of the file, or of the one range of it, ahead of the answer that may take it. */
export function beginFileRead(
  edge: FileStorage & Pick<StaticFileContext, 'ctx'>,
  file: StaticFileEntry,
  range: BlobRange | undefined,
): EarlyFileRead {
  return {
    range,
    read: settle(readFile(edge, file, range)),
    ctx: edge.ctx,
    askedBlobWorker: asksBlobWorker(edge.runtime.blobWorker, file),
  };
}

async function release(early: EarlyFileRead): Promise<void> {
  const settled = await early.read;
  if (settled.kind === 'read') {
    releaseStream(settled.read.file?.body, 'static file read abandoned');
  }
}

/**
 * Let a read go that no answer is taking: its bytes are released as soon as they arrive, which may
 * be after the answer that let it go has gone out.
 */
export function abandonFileRead(early: EarlyFileRead | undefined): void {
  if (early !== undefined) {
    early.ctx.waitUntil(release(early));
  }
}

function sameRange(a: BlobRange | undefined, b: BlobRange | undefined): boolean {
  return a === undefined || b === undefined ? a === b : a.start === b.start && a.end === b.end;
}

/**
 * The read this answer needs: the one started early when it asked for the same bytes — the
 * middleware may have taken a `Range` away, or set a tag an `If-Range` no longer names — or a new
 * one, with the early one let go, and returned as such for its requests to be counted.
 */
export function readFor(
  input: { readonly edge: FileStorage; readonly file: StaticFileEntry },
  range: BlobRange | undefined,
  early: EarlyFileRead | undefined,
): { readonly read: Promise<SettledRead>; readonly abandoned: EarlyFileRead | undefined } {
  if (early !== undefined && sameRange(early.range, range)) {
    return { read: early.read, abandoned: undefined };
  }
  abandonFileRead(early);
  return { read: settle(readFile(input.edge, input.file, range)), abandoned: early };
}

/**
 * The requests a read made, once it has come to something. One that failed failed at the bucket,
 * which is read last, after the blob Worker if the Worker was asked.
 */
export async function requestsOf(early: EarlyFileRead): Promise<number> {
  const settled = await early.read;
  if (settled.kind === 'read') {
    return settled.read.requests;
  }
  return (early.askedBlobWorker ? 1 : 0) + 1;
}
