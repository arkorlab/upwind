import type { ImagesConfig } from './config.ts';

/**
 * The most a source may be, wherever it is served from: what `images.maximumResponseBody`
 * allows, within 20 MiB — one limit for the edge that transforms a source and the Function that
 * hands one out as it is, so the two never disagree on what is too large. The edge holds a source to
 * it whichever transformer it hands the source to: one that takes less fails on a larger source,
 * with an error of its own, and the source is served in its place.
 */

const KIB = 1024;
const MIB = KIB * KIB;
/** The most Cloudflare Images takes as input: the edge's first transformer, and still its default. */
const MAX_SOURCE_MIB = 20;
export const MAX_SOURCE_BYTES = MAX_SOURCE_MIB * MIB;

export function sourceSizeLimit(config: Pick<ImagesConfig, 'maximumResponseBody'>): number {
  return Math.min(config.maximumResponseBody, MAX_SOURCE_BYTES);
}
