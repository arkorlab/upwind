import { type ImagesConfig, sourceSizeLimit } from '@stayingupwind/core/images';
import { limitBody, releaseStream } from '@stayingupwind/core/util';

/** What asking for an image's source comes to, wherever the source is: its bytes, or a refusal. */

export interface SourceBody {
  readonly body: ReadableStream<Uint8Array>;
  readonly cacheControl: string | null;
  readonly etag: string | null;
  /** Requests it took to get here: the middleware's run, a fetch, one per redirect followed. */
  readonly requests: number;
}

/** A refusal, in the words and with the status Next.js's optimizer uses. */
export interface SourceError {
  readonly status: number;
  readonly message: string;
  /** Requests made before the refusal, for the metric. */
  readonly requests: number;
}

export type SourceResult =
  | { readonly kind: 'ok'; readonly source: SourceBody }
  | { readonly kind: 'error'; readonly error: SourceError };

/** An answer that says the source is elsewhere: its `Location`, as it came. */
export interface SourceRedirect {
  readonly kind: 'redirect';
  readonly location: string;
  readonly requests: number;
}

const HTTP_BAD_REQUEST = 400;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_INTERNAL_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;
/** A source that leads on further than the configuration lets one, as Next.js's optimizer has it. */
export const HTTP_LOOP_DETECTED = 508;
/** Next.js's own budget for a source; a slower one is answered 504 rather than waited for. */
export const SOURCE_FETCH_BUDGET_MS = 7000;

export const UPSTREAM_INVALID = '"url" parameter is valid but upstream response is invalid';
export const INTERNAL_INVALID = '"url" parameter is valid but internal response is invalid';
const TIMED_OUT = '"url" parameter is valid but upstream response timed out';
const ABANDONED = 'image request abandoned';
/** Why a body nobody will read was let go of, and what a wait for a source is called. */
export const SOURCE_REFUSED = 'image source refused';
export const SOURCE_REDIRECTED = 'image source redirected';
export const SOURCE_READ = 'image source';

/** A refusal in the status Next.js's `ImageError` would carry: an error status, or 500 for another. */
export function refused(status: number, message: string, requests: number): SourceResult {
  return {
    kind: 'error',
    error: {
      status: status >= HTTP_BAD_REQUEST ? status : HTTP_INTERNAL_ERROR,
      message,
      requests,
    },
  };
}

/** The source did not answer within its budget. */
export function timedOut(requests: number): SourceResult {
  return refused(HTTP_GATEWAY_TIMEOUT, TIMED_OUT, requests);
}

/** The client left: nobody remains to read what the source would answer. */
export function abandoned(requests: number): SourceResult {
  return refused(HTTP_BAD_GATEWAY, ABANDONED, requests);
}

/** The most a source may be: what the configuration allows, within what the service takes. */
export function sourceLimit(config: ImagesConfig): number {
  return sourceSizeLimit(config);
}

export function accepted(
  response: Response,
  limit: number,
  message: string,
  requests: number,
): SourceResult {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number.parseInt(declared, 10) > limit) {
    releaseStream(response.body, 'image source too large');
    return refused(HTTP_PAYLOAD_TOO_LARGE, message, requests);
  }
  if (response.body === null) {
    return refused(HTTP_BAD_REQUEST, message, requests);
  }
  return {
    kind: 'ok',
    source: {
      body: limitBody(response.body as ReadableStream<Uint8Array>, limit),
      cacheControl: response.headers.get('cache-control'),
      etag: response.headers.get('etag'),
      requests,
    },
  };
}
