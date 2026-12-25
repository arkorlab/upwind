import type { OutputImageType } from '@stayingupwind/core/images';

import type { EdgeMemory } from './memory/caches.ts';
import type { RouteReports } from './reports.ts';

export type FetchImpl = (request: Request, init?: RequestInit) => Promise<Response>;

/**
 * What a dispatched Function may spend, where the way the host reaches it can bound it; absent, its
 * own defaults apply. A host that reaches its Functions by a service binding has no such bound, and
 * sets them on the Function instead.
 */
interface DispatchLimits {
  readonly cpuMs: number;
  readonly subRequests: number;
}

/**
 * Invoke one of the deployment's Functions by the name the pointer gives it: an app Function, or
 * the small one holding only the middleware. The request goes to it as it is; the Function is the
 * origin. How a name is reached is the host's.
 */
export type DispatchApp = (
  scriptName: string,
  request: Request,
  limits?: DispatchLimits,
) => Promise<Response>;

/**
 * What an image transformer is asked for: one resize and one encoding of a source whose type the
 * edge has read from its bytes. Only what the optimizer makes is asked for — a raster it transforms,
 * at a width and a quality the configuration allows — so a transformer is never handed an SVG, nor
 * any type Next.js serves as it is (`BYPASS_IMAGE_TYPES`).
 */
export interface ImageTransformRequest {
  /** The width to scale down to. A source narrower than this keeps its own. */
  readonly width: number;
  /**
   * What to encode as (`outputImageType`): the format the client negotiated, else the source's own
   * where an encoder keeps it, else JPEG.
   */
  readonly format: OutputImageType;
  readonly quality: number;
  /**
   * The source's type as the edge read it (`detectImageType`): a JPEG, a PNG, a GIF, a WebP or an
   * AVIF. A transformer with a decoder for each format picks one by it, rather than sniffing the
   * bytes again to a conclusion that could differ from the one the edge judged the source by.
   */
  readonly sourceType: string;
}

/** What a transformer made of a source. */
export interface ImageTransformResult {
  /**
   * What it actually made, which need not be what was asked for: a transformer that cannot make
   * the format makes another and says so here, as the Images binding gives a WebP for an AVIF it
   * could not make. It is read as a media type, its case and its parameters aside, and served as the
   * format it names, which has to be one the optimizer serves (`OutputImageType`): anything else is
   * taken for a failure (`transformWithin`).
   */
  readonly contentType: string;
  readonly body: ReadableStream<Uint8Array>;
}

/** What the edge hands a transformer beside the source and the request. */
export interface ImageTransformOptions {
  /**
   * Aborted once the edge has stopped waiting for an answer: the transformation ran past its budget,
   * it failed, or its client left before it answered. The stream of the source is cut at the same
   * moment, so a transformer that can take no signal, as the Images binding takes none, stops
   * reading. One that hands the work on passes the signal on, so that the work is stopped as well
   * as unread: to the `fetch` that hands it to a container or over a service binding, or over RPC
   * from a Worker with the `enable_abortsignal_rpc` compatibility flag, without which RPC refuses a
   * signal (`DataCloneError`). Once a transformer has answered, the edge reads its result's body,
   * and cancels that instead when it stops reading: work that goes on into that stream stops there.
   */
  readonly signal: AbortSignal;
}

/**
 * The edge's image transformer: a source in, as a stream, and one resized encoding of it out. The
 * optimizer (`handlers/image.ts`) asks this and nothing else, so what does the work — Cloudflare
 * Images over its binding (`image-transformers/cloudflare-images.ts`), codecs compiled to
 * WebAssembly in a Worker of their own, a native encoder in a container — is the host's to choose,
 * and changes nothing else of an answer: what is fetched, what is refused, what is cached, and
 * every header. What any transformer is held to:
 *
 * - it never enlarges, as Next.js never does, and keeps the aspect ratio;
 * - it keeps an animation's frames, or answers with the source as it is under the source's own
 *   type, as Next.js's optimizer passes an animation on;
 * - it fails by rejecting with an error of its own, and the edge then serves the source in its
 *   place, for the shortest lifetime the configuration allows, as Next.js does when its encoder
 *   fails. A `BodyLimitError` is not one: it is the edge's, for a source past the size the
 *   configuration allows, and is answered `413` whoever rejects with it;
 * - it has as long to answer as a source has to yield its first bytes (`IMAGE_BUDGET_MS` in
 *   `handlers/image.ts`), and as long again for its result's bytes: a result that stops arriving
 *   after it answered is a broken answer, not a fallback;
 * - it reads the source only from the stream it is handed, which the edge fetched from where the
 *   configuration allows, and holds to the size the configuration allows (`sourceLimit`).
 */
export interface TransformImage {
  (
    source: ReadableStream<Uint8Array>,
    request: ImageTransformRequest,
    options: ImageTransformOptions,
  ): Promise<ImageTransformResult>;
  /**
   * What the edge's image cache keeps this transformer's results under, beside the source and what
   * was asked of it (`transformMode`). A transformer whose results are not another's — another
   * implementation, or this one once what it makes changes — names one of its own, so that no result
   * one made is served for another: a content-addressed source's entry is otherwise kept for a year.
   * Absent — or anything but a string, as an RPC stub's every property is — the transformer's
   * results are kept where the Images binding's have always been.
   */
  readonly id?: string | undefined;
}

/**
 * Ask the host's blob reader for an object of the bucket by its content address — `/<sha256>`, or
 * `/manifests/<sha256>` — and the request's headers and signal: a reader that answers through a
 * tiered cache, where the host has one. Where it is the reader is the host's.
 */
export type BlobWorker = (path: string, init: RequestInit) => Promise<Response>;

interface DeliveryTracing {
  enterSpan<T>(name: string, operation: () => T): T;
  startActiveSpan<T>(name: string, operation: (span: Pick<Span, 'end' | 'isTraced'>) => T): T;
}

/** Wall-clock intervals for one foreground document record read selected by the host. */
export interface DocumentRecordTiming {
  /** KV get until the first nonempty chunk, including any wait for the stream handle. */
  readonly firstByteMs?: number | undefined;
  /** First nonempty chunk through EOF. Absent on failures, misses and empty streams. */
  readonly bodyMs?: number | undefined;
  /** KV get through EOF, absence, failure or the existing deadline, before record validation. */
  readonly kvMs: number;
  readonly bytes: number;
  readonly outcome: 'bytes' | 'none' | 'failed' | 'timeout';
  /**
   * True when routing discarded an early lookup. False when the document decision consumed
   * the result, including a miss or failure that handed rendering to the Function.
   * KV can finish behind a winning local copy, extending its elapsed time past that decision.
   */
  readonly abandoned: boolean;
  /** A selected Cache API result already older than its standard retention at request start. */
  readonly usedExtendedRetention?: true;
  /** The tier race is distinct from the chosen source, including on a refused candidate. */
  readonly tieredOutcome?:
    | 'hit'
    | 'skipped'
    | 'miss'
    | 'kv-first'
    | 'verification-failed'
    | 'timeout'
    | 'failed';
  readonly tieredSkipReason?:
    | 'disabled'
    | 'route'
    | 'headers'
    | 'query'
    | 'request'
    | 'private'
    | 'gate'
    | 'member'
    | 'capacity'
    | 'size'
    | 'local-hit'
    | 'abandoned'
    | 'prediction';
  /** The foreground record lookup's result. A copy may have already answered while KV ran. */
  readonly source:
    | 'kv'
    | 'tiered-cache'
    | 'cache-api'
    | 'memory'
    | 'unavailable'
    | 'unusable'
    | 'none';
}

/** What the edge reaches out with on a request; tests replace fetch, time, dispatch and the rest. */
export interface EdgeRuntime {
  readonly fetchImpl: FetchImpl;
  readonly now: () => number;
  readonly memory: EdgeMemory;
  /**
   * Set only on requests the host samples. The host selects eligible methods and headers;
   * a cold foreground document lookup for those requests reports here, including a shell-less
   * member's own lookup. Whole Flight and background refreshes are separate reads.
   */
  readonly traceDocumentRecord?: ((timing: DocumentRecordTiming) => void) | undefined;
  /** Native Workers tracing for hosts that enable delivery spans. */
  readonly tracing?: DeliveryTracing | undefined;
  /**
   * The deployment's Functions; `undefined` where the host has none to reach, and every request
   * that would go to one is answered `502` instead.
   */
  readonly dispatchApp: DispatchApp | undefined;
  /**
   * The image transformer (`TransformImage`), whichever the host chose; `undefined` where it has
   * none, and sources then go out as they are.
   */
  readonly transformImage: TransformImage | undefined;
  /**
   * The host's blob reader; `undefined` where it has none, and the bucket is then read directly, as
   * it is whenever this answers with anything but the bytes asked for.
   */
  readonly blobWorker: BlobWorker | undefined;
  /** Where the edge's reports of a route go; `undefined` sends none (`RouteReports`). */
  readonly reports?: RouteReports | undefined;
}
