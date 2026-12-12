import type { ProjectManifest } from '../manifest/schema.ts';
import type { ImagesConfig } from './config.ts';
import { isImageOptimizerPath } from './optimizer-path.ts';

/**
 * Whether a request is one for `/_next/image` of a hosted application whose build left the
 * default loader on — or for the path `images.path` advertises in its place, which the deployment
 * answers as well (`isImageOptimizerPath`). Decided ahead of the general classification, as a
 * shipped file is, and only when the manifest carries an image configuration: a fronted origin's
 * `/_next/image` stays with its origin, which optimizes it itself.
 *
 * The one word on which requests of the optimizer's paths the edge answers itself: any other is
 * handed on, once the gate of the route it may land on has passed it (`gateFor`).
 */

export interface ImageRequestClass {
  readonly kind: 'image';
  readonly images: ImagesConfig;
}

const IMAGE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

export function classifyImageRequest(input: {
  readonly method: string;
  readonly url: URL;
  readonly manifest: ProjectManifest;
}): ImageRequestClass | undefined {
  const { manifest } = input;
  if (manifest.images === undefined) {
    return undefined;
  }
  if (!IMAGE_METHODS.has(input.method)) {
    return undefined;
  }
  // With `trailingSlash` the loader asks for `/_next/image/`; either spelling is the optimizer's.
  if (!isImageOptimizerPath(manifest.images, input.url.pathname)) {
    return undefined;
  }
  return { kind: 'image', images: manifest.images };
}
