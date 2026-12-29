import type { ImagesConfig } from './config.ts';

/**
 * The most a source may be on Cloudflare, wherever it is served from: what
 * `images.maximumResponseBody` allows, within the most the Images service takes as input — one limit
 * for the edge that transforms a source and the Function that hands one out as it is, so the two
 * never disagree on what is too large. Where none is transformed too: a source served as it is is
 * held whole, in an isolate of 128 MB that other requests share.
 */

const KIB = 1024;
const MIB = KIB * KIB;
/** The most the Images service takes as input. */
export const MAX_SOURCE_MIB = 20;
export const MAX_SOURCE_BYTES = MAX_SOURCE_MIB * MIB;
/** `images.maximumResponseBody` where the application sets none. */
export const DEFAULT_MAXIMUM_RESPONSE_BODY = 50_000_000;

export function sourceSizeLimit(config: Pick<ImagesConfig, 'maximumResponseBody'>): number {
  return Math.min(config.maximumResponseBody, MAX_SOURCE_BYTES);
}
