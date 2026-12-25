import {
  AVIF_SHARP_ADVISORY_URL,
  AVIF_SHARP_FLOOR,
  sharpReadsAvif,
} from '@stayingupwind/core/next';

import { imageEncoderVersion } from './encoder-files.ts';

/**
 * What a build is told of the `sharp` it copies into the artifact, where the server hands that one no
 * AVIF (`runtime/src/native/image-encoder.ts`). Said here because no answer says it: the image is
 * there, at the size of its source.
 *
 * It names two ways to a newer one, and not the shortest: `next` takes its own `sharp` from a range
 * of its own, and one a project adds beside it is not the one it finds.
 */
export async function warnOfEncoder(projectDir: string): Promise<void> {
  const version = await imageEncoderVersion(projectDir);
  if (version === undefined || sharpReadsAvif(version)) {
    return;
  }
  console.warn(
    `@stayingupwind/adapter: sharp ${version} is older than ${AVIF_SHARP_FLOOR}, the first release with the fixed AVIF decoder. The server hands it no AVIF: an image whose source is one is served as the source is, not resized. Upgrade Next.js to 16.3.4 or later, which installs a newer sharp, or set sharp to ${AVIF_SHARP_FLOOR} or later in your package manager's overrides, and build again — ${AVIF_SHARP_ADVISORY_URL}`,
  );
}
