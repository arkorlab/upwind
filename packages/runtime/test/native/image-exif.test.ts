import { describe, expect, it } from 'vitest';

import { sanitizeExif } from '../../src/native/image-exif.ts';
import {
  avifOf,
  box,
  cyclingTiff,
  exifSegment,
  jpegSegment,
  jpegWith,
  plainTiff,
  pngChunk,
  pngOf,
  pngWith,
  riff,
  webpChunk,
  webpWith,
} from './image-sources.ts';

/**
 * An image's EXIF rebuilt before a decoder opens the image (GHSA-9gj6-8569-mff3): the block keeps its
 * place, its length and its orientation, and nothing it pointed at is there to be followed. The rest
 * of the image is byte for byte what it was.
 */

const ROTATED = 6;
const PREFIX = Buffer.from('Exif\0\0', 'latin1');
/** A JPEG of no image: where its data would begin, and its end. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
const PIXEL = { width: 1, height: 1 };
const FRAME_HEADER = Buffer.alloc(16);

function exifJpeg(tiff: Uint8Array): Buffer {
  return jpegWith(JPEG, exifSegment(tiff));
}

/** An EXIF block as a frame of an animation carries one. */
function framed(tiff: Uint8Array): Buffer {
  return Buffer.concat([FRAME_HEADER, webpChunk('EXIF', tiff)]);
}

async function sanitized(source: Buffer): Promise<Buffer> {
  const copy = Buffer.from(source);
  await sanitizeExif(copy);
  return copy;
}

describe('an EXIF whose directories point back at themselves', () => {
  const cycling = cyclingTiff(ROTATED);
  const bigEndian = cyclingTiff(ROTATED, 'MM');
  const plain = plainTiff(ROTATED, cycling.length);

  it.each([
    ['a JPEG', exifJpeg],
    [
      'a JPEG, behind another segment',
      (tiff: Buffer) => jpegWith(JPEG, jpegSegment(0xe0, Buffer.from('JFIF\0')), exifSegment(tiff)),
    ],
    [
      'a JPEG, behind fill, stray bytes and markers that stand alone',
      (tiff: Buffer) => {
        const stray = Buffer.from([0x12, 0xff, 0x00, 0xff, 0xd0, 0x34, 0xff, 0xff, 0xff]);
        return jpegWith(JPEG, stray, exifSegment(tiff));
      },
    ],
    ['a JPEG, twice', (tiff: Buffer) => jpegWith(JPEG, exifSegment(tiff), exifSegment(tiff))],
    ['a PNG', pngWith],
    ['a PNG, behind its image data', (tiff: Buffer) => pngOf(PIXEL, [], [pngChunk('eXIf', tiff)])],
    [
      'a WebP',
      (tiff: Buffer) => riff(webpChunk('VP8X', Buffer.alloc(10)), webpChunk('EXIF', tiff)),
    ],
    ['a WebP, prefixed as a JPEG’s is', (tiff: Buffer) => webpWith(Buffer.concat([PREFIX, tiff]))],
    ['a WebP, inside a frame', (tiff: Buffer) => riff(webpChunk('ANMF', framed(tiff)))],
  ])('is rebuilt with its orientation alone, in %s', async (_where, imageOf) => {
    await expect(sanitized(imageOf(cycling))).resolves.toStrictEqual(imageOf(plain));
    await expect(sanitized(imageOf(bigEndian))).resolves.toStrictEqual(imageOf(plain));
    // And is the same again once it is: what is written is what a walk leaves.
    await expect(sanitized(imageOf(plain))).resolves.toStrictEqual(imageOf(plain));
  });

  // The walk of a JPEG pauses every 256 KiB, anywhere in a marker.
  it.each([-3, -2, -1, 0, 1])('is met where the walk pauses, %i bytes off', async (off) => {
    const pause = 2 + 262_144;
    const segments = { source: exifSegment(cycling), rebuilt: exifSegment(plain) };
    for (const fill of [0xff, 0x41]) {
      const ahead = Buffer.alloc(pause - 2 + off, fill);
      const source = jpegWith(JPEG, ahead, segments.source);
      const rebuilt = jpegWith(JPEG, ahead, segments.rebuilt);

      // Compare the full quarter MiB natively instead of walking every index in the matcher.
      expect((await sanitized(source)).equals(rebuilt)).toBe(true);
    }
  });

  it('has no orientation where it named none there is', async () => {
    const source = exifJpeg(cyclingTiff(9));
    const unturned = exifJpeg(plainTiff(undefined, cycling.length));

    await expect(sanitized(source)).resolves.toStrictEqual(unturned);
  });

  it('is left where it is no TIFF a reader takes, or past what one reads', async () => {
    const big = Buffer.from(cycling);
    big.writeUInt16LE(0x2b, 2);
    const named = Buffer.concat([PREFIX, cycling]);
    const sources = [
      exifJpeg(big),
      // Past the start of the image data, where nothing reads metadata.
      Buffer.concat([JPEG, exifSegment(cycling)]),
      // No segment of an EXIF's.
      jpegWith(JPEG, jpegSegment(0xe2, named)),
    ];

    for (const source of sources) {
      await expect(sanitized(source)).resolves.toStrictEqual(source);
    }
  });
});

describe('the EXIF item of an AVIF', () => {
  it('has its type taken off it, in any case, and the image keeps its own', async () => {
    await expect(sanitized(avifOf(['av01', 'Exif', 'EXIF']))).resolves.toStrictEqual(
      avifOf(['av01', '\0\0\0\0', '\0\0\0\0']),
    );
  });

  it('takes the file’s own type with it where the items cannot be told', async () => {
    const minimized = Buffer.concat([avifOf([]), box('mini', Buffer.alloc(4))]);
    const crowded = avifOf([]);
    const free = box('free');
    const many = Buffer.concat([crowded, Buffer.alloc(free.length * 8192, free)]);

    for (const source of [minimized, many]) {
      const result = await sanitized(source);

      expect(result.toString('latin1', 4, 8)).toBe('\0\0\0\0');
      expect(result.subarray(8)).toStrictEqual(source.subarray(8));
    }
  });
});

describe('an image that ends before it should', () => {
  it('is never a failure, wherever it ends', async () => {
    const tiff = cyclingTiff(ROTATED);
    const sources = [exifJpeg(tiff), pngWith(tiff), webpWith(tiff), avifOf(['Exif'])];

    for (const source of sources) {
      for (let length = 0; length < source.length; length += 1) {
        await expect(sanitized(source.subarray(0, length))).resolves.toHaveLength(length);
      }
    }
  });
});
