import { AVIF, GIF, JPEG, type OutputImageType, PNG, WEBP } from '@stayingupwind/core/images';
import { isDeadlineError, releaseStream, withDeadline } from '@stayingupwind/core/util';

import type {
  EdgeRuntime,
  ImageTransformRequest,
  ImageTransformResult,
  TransformImage,
} from '../edge-runtime.ts';
import { logWarn } from '../observability/logger.ts';
import { cuttable, imageWithin } from './image-stream.ts';

/** What a transformer answers a transformation with. */
type Transformed = ImageTransformResult;

/**
 * The formats a transformation is served as: the ones the optimizer encodes to (`OutputImageType`).
 * The edge serves a result as the format its transformer says it made, so one that says anything
 * else — a format the optimizer never makes, or no image's at all — is not served on the site's own
 * origin, whichever transformer the host chose.
 */
const SERVED_TYPES: ReadonlySet<string> = new Set([AVIF, GIF, JPEG, PNG, WEBP]);

function isServed(type: string): type is OutputImageType {
  return SERVED_TYPES.has(type);
}

/**
 * The format a result says it is, as a media type whose case and parameters say nothing of the
 * format (`image/WEBP; charset=binary` is a WebP), or `undefined` for one the optimizer does not
 * serve (`SERVED_TYPES`). A transformer's label is served as the format's own name, never as it is.
 */
function servedType(contentType: string): OutputImageType | undefined {
  const parameters = contentType.indexOf(';');
  const essence = (parameters === -1 ? contentType : contentType.slice(0, parameters))
    .trim()
    .toLowerCase();
  return isServed(essence) ? essence : undefined;
}

/** A failed source's location, without credentials its URL may carry. Only warnings ask for it. */
export function imageHrefForLog(href: string): string {
  try {
    const url = new URL(href, 'https://image.invalid');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '[redacted]';
    return href.startsWith('/') ? url.pathname : `${url.origin}${url.pathname}`;
  } catch {
    return '[redacted]';
  }
}

/** What a transformation answers once it is past its budget, let go of unread. */
async function releaseLate(pending: Promise<Transformed>, reason: string): Promise<void> {
  releaseStream((await pending).body, reason);
}

/**
 * Abort a transformer's signal, last of what the edge does to let go of a transformation. Where a
 * Worker's compatibility date is before 2026-09-15 (`spec_compliant_dispatch_exceptions`), what a
 * listener of the signal throws comes out of `abort`, ahead of the listeners after it: that is the
 * transformer's to answer for, so it is told of, and stops nothing the edge does.
 */
function stopTransformer(stopped: AbortController, reason: Error): void {
  try {
    stopped.abort(reason);
  } catch (error) {
    logWarn('image transformer threw as its signal was aborted', {
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Ask the image transformer for a transformation, held to `budgetMs`.
 *
 * A deadline only stops the wait: a transformation past its budget went on reading its source, and
 * made a result nobody read, while the source was asked for again to be served in its place. So the
 * transformer reads the source through a stream the edge can cut (`cuttable`), and is handed a
 * signal aborted with the cut, for the work it hands on to stop too — a transformer may take no
 * signal, as the Images binding takes none, and still stops reading. One that runs past its budget,
 * or fails — before it answers at all, too — has its source cut and let go, and what it answers late
 * released unread. So does one whose client left before it answered: nobody remains to take the
 * result. A result of a type the optimizer does not serve (`servedType`) is a failure, let go of
 * unread; one it does is answered as the format's own name.
 */
export async function transformWithin(
  transform: TransformImage,
  source: ReadableStream<Uint8Array>,
  request: ImageTransformRequest,
  { budgetMs, signal }: { readonly budgetMs: number; readonly signal: AbortSignal },
): Promise<Transformed> {
  const input = cuttable(source);
  const stopped = new AbortController();
  let pending: Promise<Transformed> | undefined;
  try {
    signal.throwIfAborted();
    // A transformer that throws before it answers is one that failed, and one that answers with
    // something other than a promise has answered: a promise it returns is taken as it is.
    pending = Promise.resolve(transform(input.stream, request, { signal: stopped.signal }));
    const result = await imageWithin(pending, signal, budgetMs, 'image transformation');
    const contentType = servedType(result.contentType);
    if (contentType === undefined) {
      // Not let go of below: it answered, within its budget, with what is not to be served.
      pending = undefined;
      releaseStream(result.body, 'image transformation of a type not served');
      throw new Error('image transformation answered with a type the optimizer does not serve');
    }
    return { contentType, body: result.body };
  } catch (error) {
    const cause = error instanceof Error ? error : new Error(String(error));
    input.cut(cause);
    if (pending !== undefined) {
      const reason = isDeadlineError(error)
        ? 'image transformation past its budget'
        : 'image transformation abandoned';
      void releaseLate(pending, reason).catch(() => {
        // It failed, as one whose source was cut does: nothing came of it to let go.
      });
    }
    stopTransformer(stopped, cause);
    throw error;
  }
}

/** What the rest of a result too large to hold is streamed on under (`withinBudget`). */
export interface ResultRest {
  readonly runtime: Pick<EdgeRuntime, 'now'>;
  /** What all the reads of the result together may wait on it, the first part's among them. */
  readonly budgetMs: number;
  /** What the read of its first part took of that. */
  readonly spentOnFirstPart: number;
  /** The image's `url`, for the log of a result that stopped arriving. */
  readonly href: string;
  /**
   * Told what went out of the result, once, however its stream ends: read to its end, given up on,
   * or let go of by the client — or by an answer that carries no body, before any of it went out.
   */
  readonly ended: (sent: number) => void;
}

/**
 * The rest of a result too large to hold, streamed on within what its first part left of the budget
 * it was read under: all the reads of the result together, the first part's among them, may wait on
 * it no longer than that — one budget for the whole answer, not one more for its rest. It is the
 * result's time that counts, never the client's — a read is asked for only once the client has
 * taken the last — so a client that takes its time over a large image is not cut off, and a result
 * that stops arriving, or trickles, is let go of rather than holding the response open for as long
 * as the client waits. Only a response on this path pays for it: a timer each read.
 */
export function withinBudget(
  body: ReadableStream<Uint8Array>,
  rest: ResultRest,
): ReadableStream<Uint8Array> {
  const { runtime, ended } = rest;
  const reader = body.getReader();
  let spent = rest.spentOnFirstPart;
  let sent = 0;
  let told = false;
  const end = (): void => {
    if (!told) {
      told = true;
      ended(sent);
    }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const asked = runtime.now();
      let read: ReadableStreamReadResult<Uint8Array>;
      try {
        // One budget in two places, as for the first part: what is left of it is the stall too.
        read = await withDeadline(reader.read(), rest.budgetMs - spent, 'image result');
      } catch (error) {
        logWarn('image result stopped arriving', {
          href: imageHrefForLog(rest.href),
          detail: error instanceof Error ? error.message : String(error),
        });
        // Not awaited: a result that stopped arriving may never acknowledge the cancel either.
        releaseStream(reader, 'image result stopped arriving');
        end();
        controller.error(error);
        return;
      }
      spent += runtime.now() - asked;
      if (read.done) {
        end();
        controller.close();
        return;
      }
      sent += read.value.byteLength;
      controller.enqueue(read.value);
    },
    cancel: (reason: unknown) => {
      end();
      return reader.cancel(reason);
    },
  });
}
