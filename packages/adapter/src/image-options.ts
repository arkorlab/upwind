import {
  DEFAULT_MAXIMUM_RESPONSE_BODY,
  type ImagesConfig,
  MAX_SOURCE_BYTES,
  MAX_SOURCE_MIB,
} from '@stayingupwind/core/images';

import type { BuildContext } from './collect.ts';

type NextConfig = Pick<BuildContext['config'], 'experimental'>;
type Experimental = NextConfig['experimental'];

/**
 * What `next.config` sets of the image optimizer beside what `images` has a deployment read
 * (`imagesConfig`): how `next start` drives `sharp`, which the native server is driven by too, and
 * what a target has no way to keep, which its build says rather than leaving it to be found out.
 */

/** `experimental`'s, each as Next.js has it where an application sets none. */
const ENCODER_DEFAULTS = {
  imgOptConcurrency: null,
  imgOptMaxInputPixels: 268_402_689,
  imgOptMozjpeg: true,
  imgOptOperationCache: null,
  imgOptSequentialRead: null,
  imgOptTimeoutInSeconds: 7,
} satisfies Partial<Record<keyof Experimental, unknown>>;

type EncoderOptions = Readonly<Partial<Record<keyof typeof ENCODER_DEFAULTS, unknown>>>;

/** What the native manifest says of the encoder, where the application set any of it. */
export interface ImageEncoderField {
  readonly imageEncoder?: EncoderOptions;
}

/** The options an application set to something of its own; a release that has none of one sets none. */
function encoderOptionsOf({ experimental }: NextConfig): EncoderOptions {
  const given = new Map<string, unknown>(Object.entries(experimental));
  return Object.fromEntries(
    Object.entries(ENCODER_DEFAULTS).flatMap(([name, byDefault]) => {
      const value = given.get(name) ?? byDefault;
      return value === byDefault ? [] : [[name, value]];
    }),
  );
}

export function imageEncoderField(
  config: NextConfig,
  images: ImagesConfig | undefined,
): ImageEncoderField {
  const imageEncoder = images === undefined ? {} : encoderOptionsOf(config);
  return Object.keys(imageEncoder).length === 0 ? {} : { imageEncoder };
}

/** Whether an application asks for the decoders Next.js has beside `sharp`, as it can from 16.5 on. */
function wantsSafeMode({ imgOptSafeMode }: Partial<Experimental>): boolean {
  return imgOptSafeMode?.nextImage ?? false;
}

function said(message: string): void {
  console.warn(`@stayingupwind/adapter: next.config sets ${message}`);
}

/**
 * The image options this build does not keep, where the application uses the optimizer. Safe mode is
 * not one on Cloudflare: it is for a server whose own process decodes what a visitor names.
 */
export function warnOfImageOptions(
  config: NextConfig,
  images: ImagesConfig | undefined,
  target: 'node' | 'workers',
): void {
  if (images === undefined) {
    return;
  }
  if (target === 'node') {
    if (wantsSafeMode(config.experimental)) {
      said(
        'experimental.imgOptSafeMode, which this server does not have: it reads every image with sharp.',
      );
    }
    return;
  }
  const names = Object.keys(encoderOptionsOf(config)).map((name) => `experimental.${name}`);
  if (names.length > 0) {
    said(
      `${names.join(', ')} for sharp, which resizes images on a Node.js server. On Cloudflare that has no effect.`,
    );
  }
  const { maximumResponseBody } = images;
  if (
    maximumResponseBody !== DEFAULT_MAXIMUM_RESPONSE_BODY &&
    maximumResponseBody > MAX_SOURCE_BYTES
  ) {
    said(
      `images.maximumResponseBody to ${String(maximumResponseBody)}. On Cloudflare a source image may have at most ${String(MAX_SOURCE_MIB)} MiB, and a larger one is answered 413.`,
    );
  }
}
