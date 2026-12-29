import type { ImageEncoderField } from '../image-options.ts';
import type { CompressField } from './compress-field.ts';
import type { ImageCacheField } from './image-cache-field.ts';

/** A separate format prevents an older Workers uploader from mistaking this for its bundle. */
export interface NativeDeploymentManifest
  extends CompressField, ImageCacheField, ImageEncoderField {
  readonly format: 'upwind-node';
  readonly v: 1;
  /** What Next.js wrote into the build (`deployment-id.ts`); the build's own is in `runtime.json`. */
  readonly deploymentId: string;
  readonly buildId: string;
  readonly nextVersion: string;
  readonly generatedAt: string;
  readonly projectDir: string;
  readonly distDir: string;
}
