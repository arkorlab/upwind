import { crc32, deflateSync } from 'node:zlib';

/** The pieces of crafted images: small files that say of themselves what a real one would not. */

const ORIENTATION = 0x01_12;
/** Where a directory names the camera's own, the one a block here points back at. */
const EXIF_POINTER = 0x87_69;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const FIRST_DIRECTORY = 8;
const ENTRY_BYTES = 12;

/**
 * A TIFF block whose first directory names an orientation and, as its camera's directory, itself: a
 * reader that follows it comes back to it.
 */
export function cyclingTiff(orientation: number, order: 'II' | 'MM' = 'II'): Buffer {
  const entries = 2;
  const tiff = Buffer.alloc(FIRST_DIRECTORY + 2 + entries * ENTRY_BYTES + 4);
  const write = (value: number, at: number, bytes: 2 | 4): void => {
    if (order === 'II') tiff.writeUIntLE(value, at, bytes);
    else tiff.writeUIntBE(value, at, bytes);
  };
  tiff.write(order, 0, 'latin1');
  write(0x2a, 2, 2);
  write(FIRST_DIRECTORY, 4, 4);
  write(entries, FIRST_DIRECTORY, 2);
  const first = FIRST_DIRECTORY + 2;
  write(ORIENTATION, first, 2);
  write(TYPE_SHORT, first + 2, 2);
  write(1, first + 4, 4);
  write(orientation, first + 8, 2);
  const second = first + ENTRY_BYTES;
  write(EXIF_POINTER, second, 2);
  write(TYPE_LONG, second + 2, 2);
  write(1, second + 4, 4);
  write(FIRST_DIRECTORY, second + 8, 4);
  return tiff;
}

/** The block a rebuilt one is, of the same length: one entry, its orientation, and zeroes. */
export function plainTiff(orientation: number | undefined, length: number): Buffer {
  const tiff = Buffer.alloc(length);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(0x2a, 2);
  tiff.writeUInt32LE(FIRST_DIRECTORY, 4);
  if (orientation !== undefined) {
    tiff.writeUInt16LE(1, 8);
    tiff.writeUInt16LE(ORIENTATION, 10);
    tiff.writeUInt16LE(TYPE_SHORT, 12);
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt16LE(orientation, 18);
  }
  return tiff;
}

const EXIF_PREFIX = Buffer.from('Exif\0\0', 'latin1');
const JPEG_START = Buffer.from([0xff, 0xd8]);

/** A JPEG's segment under `code`, with the length it has. */
export function jpegSegment(code: number, data: Uint8Array): Buffer {
  const head = Buffer.from([0xff, code, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

/** A segment with an EXIF block in it. */
export function exifSegment(tiff: Uint8Array): Buffer {
  return jpegSegment(0xe1, Buffer.concat([EXIF_PREFIX, tiff]));
}

/** `jpeg` with `added` behind its first marker. */
export function jpegWith(jpeg: Uint8Array, ...added: readonly Uint8Array[]): Buffer {
  return Buffer.concat([JPEG_START, ...added, jpeg.subarray(JPEG_START.length)]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function pngChunk(type: string, data: Uint8Array = Buffer.alloc(0)): Buffer {
  const chunk = Buffer.concat([
    Buffer.alloc(4),
    Buffer.from(type, 'latin1'),
    data,
    Buffer.alloc(4),
  ]);
  chunk.writeUInt32BE(data.length, 0);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

/** The same chunk over and over. */
export function pngChunks(type: string, count: number): Buffer {
  const chunk = pngChunk(type);
  return Buffer.alloc(chunk.length * count, chunk);
}

/**
 * A PNG that says it is this size, `ahead` of its image data and `behind` it. The data is one grey
 * pixel's, whatever the size: a decoder handed one of a size it is not finds too little.
 */
export function pngOf(
  size: { readonly width: number; readonly height: number },
  ahead: readonly Uint8Array[] = [],
  behind: readonly Uint8Array[] = [],
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size.width, 0);
  header.writeUInt32BE(size.height, 4);
  header.writeUInt8(8, 8);
  const pixel = deflateSync(Buffer.from([0, 0x80]));
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    ...ahead,
    pngChunk('IDAT', pixel),
    ...behind,
    pngChunk('IEND'),
  ]);
}

const PIXEL = { width: 1, height: 1 };

/** A PNG of one pixel, with an EXIF block in it. */
export function pngWith(tiff: Uint8Array): Buffer {
  return pngOf(PIXEL, [pngChunk('eXIf', tiff)]);
}

/** A PNG of one pixel, with `count` empty chunks ahead of its image data. */
export function crowdedPng(count: number): Buffer {
  return pngOf(PIXEL, [pngChunks('tEXt', count)]);
}

/** A WebP's chunk, padded to an even length. */
export function webpChunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

export function riff(...chunks: readonly Uint8Array[]): Buffer {
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** A WebP with an EXIF block in it. */
export function webpWith(tiff: Uint8Array): Buffer {
  return riff(webpChunk('EXIF', tiff));
}

/** An ISO media file's box. */
export function box(type: string, ...content: readonly Uint8Array[]): Buffer {
  const data = Buffer.concat(content);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(head.length + data.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data]);
}

const VERSION_AND_FLAGS = Buffer.alloc(4);
const HANDLER = box('hdlr', VERSION_AND_FLAGS);
const FILE_TYPE = box('ftyp', Buffer.from('avif\0\0\0\0avifmif1', 'latin1'));

/** An AVIF of no image, whose items are of these types. */
export function avifOf(types: readonly string[]): Buffer {
  // An item's box: version 2 and its flags, an id, a protection index, and its type.
  const items = types.map((type, index) =>
    box('infe', Buffer.from([2, 0, 0, 0, 0, index + 1, 0, 0]), Buffer.from(type, 'latin1')),
  );
  const count = Buffer.from([0, 0, 0, 0, 0, items.length]);
  return Buffer.concat([
    FILE_TYPE,
    box('meta', VERSION_AND_FLAGS, HANDLER, box('iinf', count, ...items)),
  ]);
}
