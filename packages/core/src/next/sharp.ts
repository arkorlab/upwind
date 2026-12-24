import { order, releaseOf } from './releases.ts';

/**
 * The first `sharp` an AVIF is handed to: the release that brings the fixed libheif, 1.23.2
 * (GHSA-rgj7-g3m4-5g8c). `sharp` is the application's, an optional dependency of its Next.js, and
 * Next.js asks for this release from 16.3.4 on: one before that is installed with an older `sharp`.
 */
export const AVIF_SHARP_FLOOR = '0.35.4';

/** Where the fix above is written up, for a warning to send a reader to. */
export const AVIF_SHARP_ADVISORY_URL = 'https://github.com/advisories/GHSA-rgj7-g3m4-5g8c';

/**
 * Whether a `sharp` of this version may be handed an AVIF to read. One whose version cannot be read
 * is not: the image it is then served as is the source, which is an image still.
 */
export function sharpReadsAvif(version: string): boolean {
  const asked = releaseOf(version);
  const floor = releaseOf(AVIF_SHARP_FLOOR);
  return asked !== undefined && floor !== undefined && order(asked, floor) >= 0;
}
