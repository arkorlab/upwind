import { fileURLToPath } from 'node:url';

import type { ImageRequestParams } from '@stayingupwind/core/images';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { EncodedImage } from '../../src/image-encoder.ts';
import {
  encodeImageWith,
  encodingOnce,
  holdsImage,
  loadSharp,
  type Sharp,
} from '../../src/native/image-encoder.ts';
import {
  crowdedPng,
  cyclingTiff,
  exifSegment,
  jpegWith,
  plainTiff,
  pngChunks,
  pngOf,
  pngWith,
  webpWith,
} from './image-sources.ts';
import { projectWithSharp } from './sharp-installed.ts';

/**
 * The native target's encoder: `sharp`, loaded as Next.js loads it — from where `next` is installed,
 * which for this package is its own development dependency — and driven as `next start` drives it.
 */

const PACKAGE_DIR = fileURLToPath(new URL('../..', import.meta.url));
const SOURCE_WIDTH = 400;
const PARAMS: ImageRequestParams = {
  href: '/a.png',
  isAbsolute: false,
  isStatic: false,
  width: 128,
  quality: 75,
  mimeType: '',
};
/** A PNG's signature, then bytes no decoder reads. */
const BROKEN_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
/** The signature and the IHDR chunk: its length and type, 13 bytes of data, and its CRC. */
const PNG_HEADER_END = 8 + 8 + 13 + 4;
/** An `acTL` chunk: its length, its type, two frames, played forever, and a CRC. */
const ANIMATION_CONTROL = new Uint8Array([
  0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
]);

/** A PNG with an animation's control chunk ahead of its image data, as an APNG has one. */
function animatedPng(still: Uint8Array): Uint8Array {
  const animated = new Uint8Array(still.byteLength + ANIMATION_CONTROL.byteLength);
  animated.set(still.subarray(0, PNG_HEADER_END));
  animated.set(ANIMATION_CONTROL, PNG_HEADER_END);
  animated.set(still.subarray(PNG_HEADER_END), PNG_HEADER_END + ANIMATION_CONTROL.byteLength);
  return animated;
}

/** Whether an image encoded as a JPEG is a progressive one: a frame that opens with SOF2, not SOF0. */
function progressive(image: EncodedImage | undefined): boolean {
  if (image?.kind !== 'encoded') throw new Error(`not encoded: ${String(image?.kind)}`);
  return Buffer.from(image.bytes).includes(Buffer.from([0xff, 0xc2]));
}

describe('the native image encoder', () => {
  /** What of `sharp` makes and reads the sources here, beside what the encoder drives. */
  interface Encoder {
    toBuffer(): Promise<Uint8Array>;
  }
  interface Made {
    avif(): Encoder;
    png(): Encoder;
    webp(): Encoder;
    jpeg(): Encoder;
    tiff(): Encoder;
  }
  interface Maker {
    (options: {
      readonly create: {
        readonly width: number;
        readonly height: number;
        readonly channels: 3;
        readonly background: string;
      };
    }): Made;
    (
      frames: readonly Uint8Array[],
      options: { readonly join: { readonly animated: true } },
    ): {
      gif(): Encoder;
      webp(): Encoder;
    };
    (bytes: Uint8Array): {
      metadata(): Promise<{ readonly format: string; readonly width: number }>;
    };
  }

  let sharp: Sharp;
  let make: Maker;

  beforeAll(() => {
    sharp = loadSharp(PACKAGE_DIR);
    make = sharp as unknown as Maker;
  });

  function solid(width: number, background = '#ff0000'): Made {
    return make({ create: { width, height: width, channels: 3, background } });
  }

  /** What came out: its type, its format and width as `sharp` reads them. */
  async function encoded(bytes: Uint8Array, upstreamType: string, params = PARAMS) {
    const result = await encodeImageWith(sharp, { bytes, upstreamType, params });
    if (result?.kind !== 'encoded') throw new Error(`not encoded: ${String(result?.kind)}`);
    const { format, width } = await make(result.bytes).metadata();
    return { contentType: result.contentType, format, width };
  }

  it('resizes a source to the width asked, in the format the client negotiated', async () => {
    const png = await solid(SOURCE_WIDTH).png().toBuffer();

    const webp = await encoded(png, 'image/png', { ...PARAMS, mimeType: 'image/webp' });
    const avif = await encoded(png, 'image/png', { ...PARAMS, mimeType: 'image/avif' });

    expect(webp).toStrictEqual({ contentType: 'image/webp', format: 'webp', width: 128 });
    expect(avif.contentType).toBe('image/avif');
    expect(avif.width).toBe(128);
  });

  it('keeps a source’s own format where none was negotiated, and a WebP falls back to JPEG', async () => {
    const png = await solid(SOURCE_WIDTH).png().toBuffer();
    const webp = await solid(SOURCE_WIDTH).webp().toBuffer();

    await expect(encoded(png, 'image/png')).resolves.toStrictEqual({
      contentType: 'image/png',
      format: 'png',
      width: 128,
    });
    await expect(encoded(webp, 'image/webp')).resolves.toStrictEqual({
      contentType: 'image/jpeg',
      format: 'jpeg',
      width: 128,
    });
  });

  it('never enlarges a source narrower than the width asked', async () => {
    const png = await solid(64).png().toBuffer();

    const result = await encoded(png, 'image/png');

    expect(result.width).toBe(64);
  });

  it('passes on an animation as it is, as the optimizer does', async () => {
    const red = await solid(8).png().toBuffer();
    const blue = await solid(8, '#0000ff').png().toBuffer();
    const gif = await make([red, blue], { join: { animated: true } })
      .gif()
      .toBuffer();
    const webp = await make([red, blue], { join: { animated: true } })
      .webp()
      .toBuffer();
    const sources = [
      [gif, 'image/gif'],
      [webp, 'image/webp'],
      [animatedPng(red), 'image/png'],
    ] as const;

    for (const [bytes, upstreamType] of sources) {
      await expect(
        encodeImageWith(sharp, { bytes, upstreamType, params: PARAMS }),
      ).resolves.toStrictEqual({ kind: 'as-is' });
    }
  });

  it('says a transformation failed, for the source to stand in, where the bytes do not decode', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // The failure is said; the test reads that it was.
    });

    await expect(
      encodeImageWith(sharp, { bytes: BROKEN_PNG, upstreamType: 'image/png', params: PARAMS }),
    ).resolves.toStrictEqual({ kind: 'failed' });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('image transformation failed'),
    );

    warn.mockRestore();
  });

  /** `sharp`, with what it was handed to read, and how. */
  function watched() {
    const read: Uint8Array[] = [];
    const how: Parameters<Sharp>[1][] = [];
    const reading: (...asked: Parameters<Sharp>) => ReturnType<Sharp> = (bytes, options) => {
      read.push(bytes);
      how.push(options);
      return sharp(bytes, options);
    };
    return { sharp: Object.assign(reading, sharp), read, how };
  }

  it('hands no decoder a PNG with a side longer than a JPEG’s can be', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // The failure is said; the test reads that it was.
    });
    const encoder = watched();
    const sizes = [
      { width: 65_536, height: 1 },
      { width: 1, height: 65_536 },
      { width: 32_000_000, height: 2 },
    ];

    for (const size of sizes) {
      const input = { bytes: pngOf(size), upstreamType: 'image/png', params: PARAMS };

      await expect(encodeImageWith(encoder.sharp, input)).resolves.toStrictEqual({
        kind: 'failed',
      });
    }

    expect(encoder.read).toStrictEqual([]);
    expect(warn).toHaveBeenCalledTimes(sizes.length);
    expect(warn).toHaveBeenLastCalledWith(
      expect.stringContaining('Invalid PNG width: 32000000 pixels'),
    );

    warn.mockRestore();
  });

  it('refuses a PNG of too many chunks, and encodes one whose image data is in many', async () => {
    const encoder = watched();
    const crowded = crowdedPng(1000);
    const split = pngOf({ width: 1, height: 1 }, [], [pngChunks('IDAT', 10_000)]);

    await expect(
      encodeImageWith(encoder.sharp, { bytes: crowded, upstreamType: 'image/png', params: PARAMS }),
    ).resolves.toStrictEqual({ kind: 'refused', message: 'Invalid PNG: too many chunks' });
    expect(encoder.read).toStrictEqual([]);
    await expect(encoded(split, 'image/png')).resolves.toHaveProperty('width', 1);
  });

  it('hands every decoder an image’s orientation and nothing else of its EXIF', async () => {
    const cycling = cyclingTiff(6);
    const plain = plainTiff(6, cycling.length);
    const jpeg = await solid(8).jpeg().toBuffer();
    const sources = [
      ['image/jpeg', (tiff: Buffer) => jpegWith(jpeg, exifSegment(tiff))],
      ['image/png', pngWith],
      ['image/webp', webpWith],
    ] as const;

    for (const [upstreamType, imageOf] of sources) {
      const read: Uint8Array[] = [];
      // Handed nothing to open: one that read a source as it came would not be done with it.
      const closed = (bytes: Uint8Array): never => {
        read.push(bytes);
        throw new Error('not opened');
      };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Nothing was encoded, which is said.
      });
      const source = imageOf(cycling);

      await encodeImageWith(Object.assign(closed, sharp), {
        bytes: source,
        upstreamType,
        params: PARAMS,
      });

      // A WebP is read for its frames first, and both times as it was made safe to read.
      expect(read).toHaveLength(upstreamType === 'image/webp' ? 2 : 1);

      for (const bytes of read) expect(Buffer.from(bytes)).toStrictEqual(imageOf(plain));

      expect(source).toStrictEqual(imageOf(cycling));

      warn.mockRestore();
    }
  });

  it('turns an image as the EXIF it was rebuilt with says', async () => {
    const source = await make({
      create: { width: 40, height: 20, channels: 3, background: '#ff0000' },
    })
      .jpeg()
      .toBuffer();

    // A quarter turn, so what is 40 wide comes out 20 wide. Of an EXIF that points nowhere: one that
    // points back at itself, were it ever handed on, would hold this suite where no timeout ends it.
    const turned = jpegWith(source, exifSegment(plainTiff(6, 34)));

    await expect(encoded(turned, 'image/jpeg')).resolves.toStrictEqual({
      contentType: 'image/jpeg',
      format: 'jpeg',
      width: 20,
    });
  });

  it('resizes an AVIF', async () => {
    const avif = await solid(SOURCE_WIDTH).avif().toBuffer();

    await expect(
      encoded(avif, 'image/avif', { ...PARAMS, mimeType: 'image/webp' }),
    ).resolves.toStrictEqual({ contentType: 'image/webp', format: 'webp', width: 128 });
  });

  it('hands a `sharp` too old for one no AVIF, which goes out as it is', async () => {
    const avif = await solid(SOURCE_WIDTH).avif().toBuffer();
    const { sharp: older, read } = watched();
    Object.assign(older, { versions: { sharp: '0.35.3' } });

    await expect(
      encodeImageWith(older, {
        bytes: avif,
        upstreamType: 'image/avif',
        params: { ...PARAMS, mimeType: 'image/webp' },
      }),
    ).resolves.toStrictEqual({ kind: 'as-is' });
    expect(read).toStrictEqual([]);
  });

  it.each([
    ['0.34.5', false],
    ['0.35.3', false],
    ['0.35.4', true],
  ])('unblocks the loader of an AVIF in sharp %s: %s', async (version, unblocked) => {
    const { loaders } = loadSharp(await projectWithSharp(version)) as unknown as {
      readonly loaders: readonly (readonly string[])[];
    };

    expect(loaders[0]).toStrictEqual(['block', 'VipsForeignLoad']);
    expect(loaders[1]?.[0]).toBe('unblock');
    expect(loaders[1]?.includes('VipsForeignLoadHeif')).toBe(unblocked);
    expect(loaders[1]).toContain('VipsForeignLoadJpeg');
  });

  it.each([
    [{}, [['concurrency', 4]]],
    [
      { imgOptConcurrency: 3, imgOptOperationCache: false },
      [
        ['cache', false],
        ['concurrency', 3],
      ],
    ],
  ])('gives `sharp` the threads and the cache an application sets: %j', async (options, given) => {
    const loadedWith = loadSharp(await projectWithSharp('0.35.6'), options) as unknown as {
      readonly settings: readonly unknown[];
    };

    expect(loadedWith.settings).toStrictEqual(given);
  });

  it('reads an image of as many pixels as an application allows, and no more', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      // The failure is said; the test reads that it was.
    });
    const png = await solid(SOURCE_WIDTH).png().toBuffer();
    const input = { bytes: png, upstreamType: 'image/png', params: PARAMS };
    const pixels = SOURCE_WIDTH * SOURCE_WIDTH;

    await expect(
      encodeImageWith(sharp, input, { imgOptMaxInputPixels: pixels }),
    ).resolves.toHaveProperty('kind', 'encoded');
    await expect(
      encodeImageWith(sharp, input, { imgOptMaxInputPixels: pixels - 1 }),
    ).resolves.toStrictEqual({ kind: 'failed' });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('exceeds pixel limit'));

    warn.mockRestore();
  });

  it('is given as long as an application says, and what `next start` gives it otherwise', async () => {
    const png = await solid(8).png().toBuffer();
    const input = { bytes: png, upstreamType: 'image/png', params: PARAMS };
    const pipeline = Object.getPrototypeOf(make(png)) as { timeout(limit: unknown): unknown };
    const timeout = vi.spyOn(pipeline, 'timeout');

    await encodeImageWith(sharp, input);
    await encodeImageWith(sharp, input, { imgOptTimeoutInSeconds: 20 });

    expect(timeout.mock.calls).toStrictEqual([[{ seconds: 7 }], [{ seconds: 20 }]]);

    timeout.mockRestore();
  });

  it('reads an image, and writes a JPEG, the way an application sets', async () => {
    const jpeg = await solid(SOURCE_WIDTH).jpeg().toBuffer();
    const input = { bytes: jpeg, upstreamType: 'image/jpeg', params: PARAMS };
    const encoder = watched();

    const byDefault = await encodeImageWith(encoder.sharp, input);
    const plain = await encodeImageWith(encoder.sharp, input, {
      imgOptMozjpeg: false,
      imgOptSequentialRead: false,
    });

    expect(encoder.how).toStrictEqual([
      { limitInputPixels: undefined, sequentialRead: undefined },
      { limitInputPixels: undefined, sequentialRead: false },
    ]);
    // Of a baseline JPEG and of a progressive one, which is what `mozjpeg` writes.
    expect(progressive(byDefault)).toBe(true);
    expect(progressive(plain)).toBe(false);
  });

  it('opens no TIFF, whoever asks this `sharp` to', async () => {
    const tiff = await solid(8).tiff().toBuffer();

    await expect(make(tiff).metadata()).rejects.toThrow('unsupported image format');
  });

  it('has nothing to say where there is no encoder: the source goes out as it is', () => {
    const input = { bytes: BROKEN_PNG, upstreamType: 'image/png', params: PARAMS };

    expect(encodeImageWith(null, input)).toBeUndefined();
  });

  it('encodes an image asked for twice at once only once, and again once that is done', async () => {
    const asIs: EncodedImage = { kind: 'as-is' };
    const ended = Promise.withResolvers<EncodedImage>();
    const encode = vi.fn(() => ended.promise);
    const input = { bytes: new Uint8Array([1, 2, 3]), upstreamType: 'image/png', params: PARAMS };

    const first = encodingOnce(input, encode);
    const second = encodingOnce(input, encode);
    const narrower = vi.fn(() => Promise.resolve(asIs));
    const other = encodingOnce({ ...input, params: { ...PARAMS, width: 64 } }, narrower);
    ended.resolve(asIs);

    await expect(first).resolves.toBe(asIs);
    await expect(second).resolves.toBe(asIs);
    await expect(other).resolves.toBe(asIs);
    expect(encode).toHaveBeenCalledExactlyOnceWith();
    expect(narrower).toHaveBeenCalledExactlyOnceWith();
    await expect(encodingOnce(input, () => Promise.resolve(asIs))).resolves.toBe(asIs);
    expect(encodingOnce(input, vi.fn<() => Promise<EncodedImage> | undefined>())).toBeUndefined();
  });

  it('answers a client that holds the image, by its tag, compared weakly', () => {
    const tag = '"abc"';
    const holding = new Request('https://app.example/_next/image', {
      headers: { 'if-none-match': `W/${tag}` },
    });

    expect(holdsImage(holding, tag)).toBe(true);
    expect(holdsImage(holding, '"other"')).toBe(false);
    expect(holdsImage(holding, undefined)).toBe(false);
    expect(holdsImage(new Request('https://app.example/_next/image'), tag)).toBe(false);
  });
});
