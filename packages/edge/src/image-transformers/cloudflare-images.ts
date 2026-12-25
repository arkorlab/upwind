import type { ImageTransformResult, TransformImage } from '../edge-runtime.ts';

/**
 * Cloudflare Images, over its Workers binding, as the edge's image transformer (`TransformImage`):
 * the whole source in, as the stream it is handed, and one resized encoding out. Frames of an
 * animation are kept (`anim`), which the service resizes one by one, and nothing is upscaled
 * (`scale-down`), as Next.js never enlarges a source either. The service sniffs the source itself
 * and takes no signal: a transformation the edge stops waiting for ends as the stream it reads is
 * cut (`transformWithin`).
 *
 * It names no `id`, so its results are kept under the key they always were, and an edge that moves
 * to this module keeps every entry it has.
 */
export function imagesTransform(images: ImagesBinding | undefined): TransformImage | undefined {
  if (images === undefined) {
    return undefined;
  }
  return async (source, request): Promise<ImageTransformResult> => {
    const result = await images
      .input(source)
      .transform({ width: request.width, fit: 'scale-down' })
      .output({ format: request.format, quality: request.quality, anim: true });
    return { contentType: result.contentType(), body: result.image() };
  };
}
