import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';

import { canonicalJson } from '@stayingupwind/core/artifact';
import {
  AVIF,
  GIF,
  isAnimatedPng,
  JPEG,
  outputImageType,
  PNG,
  WEBP,
} from '@stayingupwind/core/images';
import { sharpReadsAvif } from '@stayingupwind/core/next';
import { validatorMatches } from '@stayingupwind/core/request';

import type {
  EncodedImage,
  EncodeImageInput,
  ImageEncoder,
  ImageValidator,
  SourceLimit,
} from '../image-encoder.ts';
import { sanitizeExif } from './image-exif.ts';
import { hasTooManyChunks, undecodablePng } from './image-png.ts';

/**
 * An image resized and re-encoded on the native target, which has no edge in front of it to do it
 * (`image-encoder.ts`): by the edge's rules for what the client gets — the width and the quality
 * asked, the format the client negotiated or the one the edge picks in its absence
 * (`outputImageType`) — with the encoder Next.js's own optimizer uses, `sharp`, set up and driven as
 * `next start` drives it (`server/image-optimizer/transform.js`: `getSharp`, `optimizeImage`,
 * `imageOptimizerTransform`), where the edge leaves the work to Cloudflare Images.
 *
 * The decoder runs in the server's own process, on bytes anyone may have written. So what it is handed
 * is what Next.js 16.5.2 hands it, whichever release the application has — this is the server's
 * optimizer, not the application's: no TIFF (`BYPASS_IMAGE_TYPES`), no PNG of more chunks or longer
 * sides than a real one has (`image-png.ts`), and no EXIF but an orientation (`image-exif.ts`).
 *
 * `sharp` is the application's, resolved as Next.js resolves it, from where `next` is installed: it
 * is an optional dependency of Next.js, so an application that can optimize images under
 * `next start` has it, and the build copies it into the artifact beside Next.js
 * (`adapter/src/native/encoder-files.ts`). Where it is missing all the same, the source goes out as
 * it is, as it does on Workers, and that is said once. An AVIF goes out as it is beside a `sharp`
 * too old to be handed one (`sharpReadsAvif`), which the build says (`encoder-notice.ts`).
 */

/** What of `sharp` is driven here. */
interface SharpPipeline {
  timeout(options: { readonly seconds: number }): SharpPipeline;
  rotate(): SharpPipeline;
  resize(
    width: number,
    height: undefined,
    options: { readonly withoutEnlargement: boolean },
  ): SharpPipeline;
  avif(options: { readonly quality: number; readonly effort: number }): SharpPipeline;
  webp(options: { readonly quality: number }): SharpPipeline;
  png(options: { readonly quality: number }): SharpPipeline;
  jpeg(options: { readonly quality: number; readonly mozjpeg: boolean }): SharpPipeline;
  gif(): SharpPipeline;
  metadata(): Promise<{ readonly pages?: number }>;
  toBuffer(): Promise<Uint8Array>;
}

/** How `sharp` reads an image; what is `undefined` is left to it. */
interface SharpInputOptions {
  readonly limitInputPixels: number | undefined;
  readonly sequentialRead: boolean | undefined;
}

export interface Sharp {
  (input: Uint8Array, options: SharpInputOptions): SharpPipeline;
  readonly versions: { readonly sharp: string };
  block(options: { readonly operation: readonly string[] }): void;
  unblock(options: { readonly operation: readonly string[] }): void;
  cache(enabled: boolean): void;
  concurrency(threads?: number): number;
}

/**
 * What `next.config` sets of the optimizer beside `images`, under the names it has there
 * (`experimental`), each for what Next.js uses it for; one that is not here is as Next.js leaves it.
 */
export interface ImageEncoderOptions {
  readonly imgOptConcurrency?: number;
  readonly imgOptMaxInputPixels?: number;
  readonly imgOptMozjpeg?: boolean;
  readonly imgOptOperationCache?: boolean;
  readonly imgOptSequentialRead?: boolean;
  readonly imgOptTimeoutInSeconds?: number;
}

/** How long one transformation may take, as Next.js's optimizer allows it by default. */
const TIMEOUT_SECONDS = 7;
/** How hard the AVIF encoder works, as Next.js sets it. */
const AVIF_EFFORT = 3;
/**
 * `sharp`'s default qualities for AVIF and for WebP, whose ratio Next.js scales a quality by for
 * AVIF, so that one reads as the WebP of it would.
 */
const SHARP_AVIF_QUALITY = 50;
const SHARP_WEBP_QUALITY = 80;
/** Of the machine's threads, the share `sharp` is left to use, as Next.js leaves it in production. */
const CONCURRENCY_DIVISOR = 2;
/**
 * The loaders `sharp` may use: the formats the optimizer reads, and none of `libvips`'s others. Not
 * TIFF's, which the optimizer passes on as it is (GHSA-8887-pcm3-cj28).
 * SVG's among them, as Next.js has it, although the optimizer never encodes an SVG: a block is the
 * whole process's, and `next/og` renders its image through the same `sharp`, from an SVG, after the
 * optimizer has loaded it (`og-api`). What keeps an SVG from the encoder is its type, judged by
 * `detectImageType`.
 */
const BLOCKED_LOADERS = ['VipsForeignLoad'];
const LOADERS = [
  'VipsForeignLoadJpeg',
  'VipsForeignLoadNsgif',
  'VipsForeignLoadPng',
  'VipsForeignLoadSvg',
  'VipsForeignLoadWebp',
];
/** AVIF's, which stays blocked in a `sharp` that is handed none (`sharpReadsAvif`). */
const AVIF_LOADER = 'VipsForeignLoadHeif';
/** The formats whose animations `libvips` counts the frames of; of a PNG it reads the first alone. */
const FRAMED: ReadonlySet<string> = new Set([GIF, WEBP]);

/** How an image is read: the pixels one may have among it, which `sharp` bounds where none is set. */
function inputOptionsOf(options: ImageEncoderOptions): SharpInputOptions {
  return {
    limitInputPixels: options.imgOptMaxInputPixels,
    sequentialRead: options.imgOptSequentialRead,
  };
}

/** Whether a GIF or a WebP is an animation, by its frames as `libvips` counts them. */
async function hasFrames(
  sharp: Sharp,
  bytes: Uint8Array,
  options: ImageEncoderOptions,
): Promise<boolean> {
  try {
    const { pages } = await sharp(bytes, inputOptionsOf(options)).metadata();
    return pages !== undefined && pages > 1;
  } catch {
    // Unreadable: not an animation to pass on, but a source the encoder fails on below.
    return false;
  }
}

function warn(message: string, fields: Readonly<Record<string, unknown>> = {}): void {
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify({ level: 'warn', msg: `next-runtime: ${message}`, ...fields }));
}

function detailOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readsAvif(sharp: Sharp): boolean {
  return sharpReadsAvif(sharp.versions.sharp);
}

/**
 * `sharp` as Next.js loads it (`getSharp`): from where `next` is installed, with only the loaders
 * the optimizer reads unblocked, and as many threads as the application gives it, or half the
 * machine's.
 */
export function loadSharp(directory: string, options: ImageEncoderOptions = {}): Sharp {
  const project = createRequire(path.join(directory, 'package.json'));
  const sharp = createRequire(project.resolve('next/package.json'))('sharp') as Sharp;
  sharp.block({ operation: BLOCKED_LOADERS });
  sharp.unblock({ operation: readsAvif(sharp) ? [AVIF_LOADER, ...LOADERS] : LOADERS });
  if (options.imgOptOperationCache !== undefined) {
    sharp.cache(options.imgOptOperationCache);
  }
  const threads = sharp.concurrency();
  if (threads > 1) {
    sharp.concurrency(
      options.imgOptConcurrency ?? Math.floor(Math.max(threads / CONCURRENCY_DIVISOR, 1)),
    );
  }
  return sharp;
}

/** What the application sets of the encoder, once the server has said so. */
const configured: { options: ImageEncoderOptions } = { options: {} };
/** The encoder this process has, once looked for: `null` where there is none to load. */
const loaded: { encoder?: Sharp | null | undefined; mode?: string | undefined } = {};

/**
 * What the application sets of the encoder, said once as the server starts (`server.ts`), ahead of
 * the first image: `sharp` is loaded by it.
 */
export function configureImageEncoder(options: ImageEncoderOptions): void {
  configured.options = options;
  loaded.encoder = undefined;
  loaded.mode = undefined;
}

/** The encoder, loaded once from the project directory the server runs in. */
function sharpOf(): Sharp | null {
  if (loaded.encoder === undefined) {
    try {
      loaded.encoder = loadSharp(process.cwd(), configured.options);
    } catch (error) {
      loaded.encoder = null;
      warn('images are served unresized: sharp could not be loaded', {
        detail: detailOf(error),
      });
    }
  }
  return loaded.encoder;
}

/** The pipeline set to encode as `format`, as `optimizeImage` sets each. */
function encodedAs(
  pipeline: SharpPipeline,
  format: string,
  quality: number,
  { imgOptMozjpeg: mozjpeg = true }: ImageEncoderOptions,
): SharpPipeline {
  switch (format) {
    case AVIF: {
      return pipeline.avif({
        quality: Math.max(Math.round((quality * SHARP_AVIF_QUALITY) / SHARP_WEBP_QUALITY), 1),
        effort: AVIF_EFFORT,
      });
    }
    case WEBP: {
      return pipeline.webp({ quality });
    }
    case PNG: {
      return pipeline.png({ quality });
    }
    case JPEG: {
      return pipeline.jpeg({ quality, mozjpeg });
    }
    default: {
      return pipeline.gif();
    }
  }
}

/** The source transformed for the request, as `optimizeImage` transforms one. */
async function transformed(
  sharp: Sharp,
  { bytes, upstreamType, params }: EncodeImageInput,
  options: ImageEncoderOptions,
): Promise<EncodedImage> {
  const format = outputImageType(params.mimeType, upstreamType);
  const { quality } = params;
  try {
    const pipeline = sharp(bytes, inputOptionsOf(options))
      .timeout({ seconds: options.imgOptTimeoutInSeconds ?? TIMEOUT_SECONDS })
      .rotate()
      .resize(params.width, undefined, { withoutEnlargement: true });
    const output = await encodedAs(pipeline, format, quality, options).toBuffer();
    return {
      kind: 'encoded',
      bytes: new Uint8Array(output.buffer, output.byteOffset, output.byteLength),
      contentType: format,
    };
  } catch (error) {
    return failed(detailOf(error));
  }
}

/** As Next.js falls back when its encoder fails: the source itself, for its minimum lifetime. */
function failed(detail: string): EncodedImage {
  warn('image transformation failed', { detail });
  return { kind: 'failed' };
}

/** What a PNG comes to before any decoder is handed it; nothing where one is to be. */
function judgedPng(bytes: Uint8Array): EncodedImage | undefined {
  if (hasTooManyChunks(bytes)) {
    return { kind: 'refused', message: 'Invalid PNG: too many chunks' };
  }
  // An animation goes out as it is, whatever its size (`isAnimated`, ahead of the encoder).
  if (isAnimatedPng(bytes)) return { kind: 'as-is' };
  const undecodable = undecodablePng(bytes);
  return undecodable === undefined ? undefined : failed(undecodable);
}

async function encodedWith(
  sharp: Sharp,
  input: EncodeImageInput,
  options: ImageEncoderOptions,
): Promise<EncodedImage> {
  const { bytes, upstreamType } = input;
  // Judged by its type, and not left to the blocked loader: a block is the whole process's, for
  // whatever else in it loads this `sharp` to lift.
  if (upstreamType === AVIF && !readsAvif(sharp)) return { kind: 'as-is' };
  const judged = upstreamType === PNG ? judgedPng(bytes) : undefined;
  if (judged !== undefined) return judged;
  // A copy: the source goes out as it came where it is not encoded, under its own entity tag. Ahead
  // of anything `sharp` is asked, as it reads an image's EXIF to say how many frames it has.
  const readable = Buffer.from(bytes);
  await sanitizeExif(readable);
  // The optimizer passes an animation on as it is (`ANIMATABLE_TYPES`).
  if (FRAMED.has(upstreamType) && (await hasFrames(sharp, readable, options))) {
    return { kind: 'as-is' };
  }
  return await transformed(sharp, { ...input, bytes: readable }, options);
}

/** With `sharp` given: what a test drives, and what the module's own `encodeImage` is. */
export function encodeImageWith(
  sharp: Sharp | null,
  input: EncodeImageInput,
  options: ImageEncoderOptions = {},
): Promise<EncodedImage> | undefined {
  if (sharp === null) return undefined;
  return encodedWith(sharp, input, options);
}

function modeOf(sharp: Sharp | null, options: ImageEncoderOptions): string {
  if (sharp === null) return 'original';
  const mode = readsAvif(sharp) ? 'transform' : 'transform-but-avif';
  return Object.keys(options).length === 0 ? mode : `${mode}${canonicalJson(options)}`;
}

/**
 * What the encoder `encodeImage` would find makes of its sources, for an image to be kept under:
 * nothing, all it can encode, or all but an AVIF, and by which options where the application sets any.
 */
export function encoderMode(): string {
  loaded.mode ??= modeOf(sharpOf(), configured.options);
  return loaded.mode;
}

/** The encodings under way, by what they are made of and for: one each, whoever asked for it. */
const encoding = new Map<string, Promise<EncodedImage>>();

/** What an encoding is made of and for: the source by its bytes, and what was asked of it. */
function encodingKeyOf({ bytes, upstreamType, params }: EncodeImageInput): string {
  const source = createHash('sha256').update(bytes).digest('hex');
  return `${source}/${upstreamType}/${String(params.width)}/${String(params.quality)}/${params.mimeType}`;
}

/**
 * The encoding `encode` starts, unless one of the same source for the same request is under way
 * already, whose result it shares: two requests for an image at once encode it once. The result's
 * bytes are each answer's to read, as a `Response` reads a body it is given into one of its own.
 */
export function encodingOnce(
  input: EncodeImageInput,
  encode: () => Promise<EncodedImage> | undefined,
): Promise<EncodedImage> | undefined {
  const key = encodingKeyOf(input);
  const running = encoding.get(key);
  if (running !== undefined) return running;
  const started = encode();
  if (started === undefined) return undefined;
  const shared = (async (): Promise<EncodedImage> => {
    try {
      return await started;
    } finally {
      encoding.delete(key);
    }
  })();
  encoding.set(key, shared);
  return shared;
}

export const encodeImage: ImageEncoder = (input) =>
  encodingOnce(input, () => encodeImageWith(sharpOf(), input, configured.options));

/**
 * The most bytes of a source that are read: what the application allows, as `next start` reads them.
 * The edge's bound (`sourceSizeLimit`) is the Images service's and an isolate's, and neither is here.
 */
export const sourceLimit: SourceLimit = ({ maximumResponseBody }) => maximumResponseBody;

/**
 * Whether the client already holds the image the answer carries — its `If-None-Match` naming the
 * entity tag — to be answered 304 in its place, as the edge answers it (`respond`).
 */
export const holdsImage: ImageValidator = (request, etag) =>
  etag !== undefined && validatorMatches(request, etag);
