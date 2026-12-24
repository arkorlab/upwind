import { IMAGE_SOURCE_HEADERS } from '@stayingupwind/core/images';

export type ImageSourceFetcher = (
  target: URL,
  signal: AbortSignal,
  dangerouslyAllowLocalIP: boolean,
) => Promise<Response>;

/**
 * Workers use the platform transport. Each build for Node.js replaces this module, not the global
 * fetch, with one that judges the address a source's host resolves to (`native/image-source-fetch.ts`).
 */
export const fetchImageSource: ImageSourceFetcher = (target, signal) =>
  fetch(target.href, { headers: IMAGE_SOURCE_HEADERS, redirect: 'manual', signal });
