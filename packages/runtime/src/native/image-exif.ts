/* eslint-disable @typescript-eslint/no-magic-numbers -- offsets and sizes are the file formats' own, each named by the comment beside the walk that reads it. */
import { scheduler } from 'node:timers/promises';
import { crc32 } from 'node:zlib';

/**
 * An image's EXIF rebuilt with its orientation alone, before `sharp` is handed the image.
 *
 * Ported from Next.js 16.5.2 (`server/image-optimizer/sanitize-exif.ts`, MIT, Copyright (c) 2025
 * Vercel, Inc.; see `NOTICE`): the walks visit what its walks visit, and leave behind the bytes they
 * leave.
 *
 * `libvips` hands an image's EXIF to `libexif` as it opens the image, before any timeout `sharp` was
 * given has begun, and an EXIF whose directories point back at one another can keep `libexif` there
 * (GHSA-9gj6-8569-mff3). The block is rebuilt rather than edited: a pointer changed in place can
 * lead into a directory that overlaps it. Of what an EXIF says, an encoder of ours reads the
 * orientation (`rotate`) and keeps nothing.
 */

const TIFF_HEADER_BYTES = 8;
const TIFF_MAGIC = 0x2a;
const LITTLE_ENDIAN_MARK = 0x49_49;
const BIG_ENDIAN_MARK = 0x4d_4d;
const IFD_ENTRY_BYTES = 12;
const ORIENTATION = 0x01_12;
const MOST_ORIENTATIONS = 8;
const TYPE_SHORT = 3;
/** The whole-number types an orientation may be spelled in, signed or not, by their size in bytes. */
const INTEGER_BYTES: ReadonlyMap<number, 1 | 2 | 4> = new Map([
  [1, 1],
  [4, 4],
  [6, 1],
  [8, 2],
  [9, 4],
  [TYPE_SHORT, 2],
]);
/** A real directory has a handful of entries; a count past this is not read to its end. */
const MOST_ENTRIES = 8192;

/** A TIFF block inside an image's bytes, read in its own byte order. */
class TiffBlock {
  readonly #bytes: Buffer;
  readonly #littleEndian: boolean;

  constructor(bytes: Buffer, littleEndian: boolean) {
    this.#bytes = bytes;
    this.#littleEndian = littleEndian;
  }

  get size(): number {
    return this.#bytes.length;
  }

  /** The number of `bytes` bytes at `at`: without a sign, so that a negative one reads as a large one. */
  uint(at: number, bytes: 1 | 2 | 4): number {
    return this.#littleEndian
      ? this.#bytes.readUIntLE(at, bytes)
      : this.#bytes.readUIntBE(at, bytes);
  }
}

/** The value an entry of the directory holds at `entry`, where it is an orientation there can be. */
function orientationAt(tiff: TiffBlock, entry: number): number | undefined {
  const width = INTEGER_BYTES.get(tiff.uint(entry + 2, 2));
  const count = tiff.uint(entry + 4, 4);
  if (width === undefined || count === 0) return undefined;
  // Up to four bytes are in the entry itself; more are where it points, from the block's start.
  const size = count * width;
  const at = size <= 4 ? entry + 8 : tiff.uint(entry + 8, 4);
  // `libvips` takes no value from an array that is not all there.
  if (at + size > tiff.size) return undefined;
  const value = tiff.uint(at, width);
  return value >= 1 && value <= MOST_ORIENTATIONS ? value : undefined;
}

/** The orientation the block's first directory names. No other directory is followed. */
function orientationOf(tiff: TiffBlock): number | undefined {
  const directory = tiff.uint(4, 4);
  if (directory + 2 > tiff.size) return undefined;
  const fitting = Math.floor((tiff.size - directory - 2) / IFD_ENTRY_BYTES);
  const entries = Math.min(tiff.uint(directory, 2), fitting, MOST_ENTRIES);
  for (let index = 0; index < entries; index += 1) {
    const entry = directory + 2 + index * IFD_ENTRY_BYTES;
    if (tiff.uint(entry, 2) === ORIENTATION) return orientationAt(tiff, entry);
  }
  return undefined;
}

/**
 * The TIFF block at `[start, end)` made again in place, with one directory of at most one entry, and
 * zeroes after it. Whether it was: a block that is no classic TIFF, which `libexif` refuses, is left.
 */
function rebuiltTiff(bytes: Buffer, start: number, end: number): boolean {
  const block = bytes.subarray(start, end);
  if (block.length < TIFF_HEADER_BYTES) return false;
  const mark = block.readUInt16BE(0);
  if (mark !== LITTLE_ENDIAN_MARK && mark !== BIG_ENDIAN_MARK) return false;
  const tiff = new TiffBlock(block, mark === LITTLE_ENDIAN_MARK);
  if (tiff.uint(2, 2) !== TIFF_MAGIC) return false;
  // `libvips` takes a directory that ends after its last entry, so one entry is all it must hold.
  const orientation =
    block.length >= TIFF_HEADER_BYTES + 2 + IFD_ENTRY_BYTES ? orientationOf(tiff) : undefined;
  block.writeUInt16LE(LITTLE_ENDIAN_MARK, 0);
  block.writeUInt16LE(TIFF_MAGIC, 2);
  block.writeUInt32LE(TIFF_HEADER_BYTES, 4);
  block.fill(0, TIFF_HEADER_BYTES);
  if (orientation !== undefined) {
    // One entry: its tag, its type, one value of it, and the value.
    block.writeUInt16LE(1, 8);
    block.writeUInt16LE(ORIENTATION, 10);
    block.writeUInt16LE(TYPE_SHORT, 12);
    block.writeUInt32LE(1, 14);
    block.writeUInt16LE(orientation, 18);
  }
  return true;
}

/** What precedes the TIFF block in a JPEG's segment, and may in a WebP's chunk. */
const EXIF_PREFIX = Buffer.from('Exif\0\0', 'latin1');

function hasExifPrefix(bytes: Buffer, start: number, end: number): boolean {
  return bytes.subarray(start, Math.min(start + EXIF_PREFIX.length, end)).equals(EXIF_PREFIX);
}

const MARKER = 0xff;
const JPEG_SOI_BYTES = 2;
const JPEG_APP1 = 0xe1;
const JPEG_END_OF_IMAGE = 0xd9;
const JPEG_START_OF_SCAN = 0xda;
/** How much of a JPEG is walked at a time, for the process to answer others between. */
const JPEG_WALK_BYTES = 262_144;

/** The marker codes no length follows: a stuffed zero, which is none, `TEM`, `RSTn` and `SOI`. */
function standsAlone(code: number): boolean {
  return code <= 0x01 || (code >= 0xd0 && code <= 0xd8);
}

/**
 * Where a walk goes on from `at`: past the next marker and the segment it names, whose EXIF is
 * rebuilt; `until`, where no marker begins before it; or the byte before it, inside a marker's run of
 * fill. The end of the bytes, once what `libjpeg` reads ahead of the image data is past.
 */
function pastMarker(bytes: Buffer, at: number, until: number): number {
  const found = bytes[at] === MARKER ? 0 : bytes.subarray(at, until).indexOf(MARKER);
  if (found === -1) return until;
  // Any number of fill bytes may precede a marker's code.
  let code = at + found;
  while (code < until && bytes[code] === MARKER) code += 1;
  if (code === until) return until - 1;
  const marker = bytes.readUInt8(code);
  const length = code + 1;
  if (standsAlone(marker)) return length;
  if (marker === JPEG_START_OF_SCAN || marker === JPEG_END_OF_IMAGE || length + 2 > bytes.length) {
    return bytes.length;
  }
  // The length counts its own two bytes; one that says less has nothing after it.
  const end = Math.min(length + Math.max(bytes.readUInt16BE(length), 2), bytes.length);
  if (marker === JPEG_APP1 && hasExifPrefix(bytes, length + 2, end)) {
    rebuiltTiff(bytes, length + 2 + EXIF_PREFIX.length, end);
  }
  return end;
}

/** Walked as `libjpeg` reads the markers (`jdmarker.c`), for each `APP1` it would hand on to be met. */
async function sanitizeJpeg(bytes: Buffer): Promise<void> {
  // A marker takes two bytes, so the last one begins none.
  for (let at = JPEG_SOI_BYTES; at < bytes.length - 1;) {
    const until = Math.min(at + JPEG_WALK_BYTES, bytes.length);
    while (at < until - 1) at = pastMarker(bytes, at, until);
    if (at < bytes.length - 1) await scheduler.yield();
  }
}

/** A box or chunk's type, as the number its four characters make. */
function typeOf(name: string): number {
  return Buffer.from(name, 'latin1').readUInt32BE(0);
}

const PNG_SIGNATURE_BYTES = 8;
const PNG_EXIF = typeOf('eXIf');
const PNG_END = typeOf('IEND');

function sanitizePng(bytes: Buffer): void {
  // Each chunk: its data's length (4), its type (4), the data, and a CRC of type and data (4).
  for (let at = PNG_SIGNATURE_BYTES; at + 12 <= bytes.length;) {
    const start = at + 8;
    const end = start + bytes.readUInt32BE(at);
    const type = bytes.readUInt32BE(at + 4);
    if (end + 4 > bytes.length) return;
    if (type === PNG_EXIF && rebuiltTiff(bytes, start, end)) {
      bytes.writeUInt32BE(crc32(bytes.subarray(at + 4, end)), end);
    }
    if (type === PNG_END) return;
    at = end + 4;
  }
}

const RIFF_HEADER_BYTES = 12;
const WEBP = typeOf('WEBP');
const WEBP_EXIF = typeOf('EXIF');
const WEBP_FRAME = typeOf('ANMF');
const WEBP_FRAME_HEADER_BYTES = 16;

function sanitizeWebp(bytes: Buffer): void {
  if (bytes.readUInt32BE(8) !== WEBP) return;
  // Each chunk: its type (4), its data's length (4), and the data, padded to an even length.
  for (let at = RIFF_HEADER_BYTES; at + 8 <= bytes.length;) {
    const type = bytes.readUInt32BE(at);
    const size = bytes.readUInt32LE(at + 4);
    const start = at + 8;
    const end = start + size;
    if (end > bytes.length) return;
    if (type === WEBP_EXIF) {
      const prefix = hasExifPrefix(bytes, start, end) ? EXIF_PREFIX.length : 0;
      rebuiltTiff(bytes, start + prefix, end);
    }
    // `libwebp` reads a frame's chunks in line with the ones around it, so the walk goes into it.
    at =
      type === WEBP_FRAME && size >= WEBP_FRAME_HEADER_BYTES
        ? start + WEBP_FRAME_HEADER_BYTES
        : end + (size % 2);
  }
}

const HEIF_FILE_TYPE = typeOf('ftyp');
const HEIF_MINIMIZED = typeOf('mini');
const HEIF_META = typeOf('meta');
const HEIF_ITEMS = typeOf('iinf');
const HEIF_ITEM = typeOf('infe');
const EXIF_ITEM = 'exif';
const UINT32_VALUES = 2 ** 32;
/** A real file has a few hundred boxes; one with more than this is not walked to its end. */
const MOST_BOXES = 8192;

/** A box's type, where what it holds begins and where it ends; whether the walk may go on. */
type BoxVisitor = (type: number, start: number, end: number) => boolean;

/** Walks boxes as `libheif` steps from one to the next, no more than `MOST_BOXES` in all. */
class HeifBoxes {
  readonly #bytes: Buffer;
  #left = MOST_BOXES;

  constructor(bytes: Buffer) {
    this.#bytes = bytes;
  }

  /** Each box in `[from, end)` visited; `false` where a visit or the bound ended the walk. */
  walk(from: number, end: number, visit: BoxVisitor): boolean {
    const bytes = this.#bytes;
    for (let at = from; at + 8 <= end;) {
      this.#left -= 1;
      if (this.#left < 0) return false;
      // Its size (4) and its type (4); a size of 1 is followed by one of 8 bytes, and 0 is the rest.
      let size = bytes.readUInt32BE(at);
      let start = at + 8;
      if (size === 1) {
        if (at + 16 > end) return true;
        size = bytes.readUInt32BE(at + 8) * UINT32_VALUES + bytes.readUInt32BE(at + 12);
        start = at + 16;
      }
      const boxEnd = size === 0 ? end : Math.min(at + size, end);
      if (!visit(bytes.readUInt32BE(at + 4), start, boxEnd)) return false;
      if (size === 0) return true;
      at += size;
    }
    return true;
  }
}

/** Take the type off an item `libvips` would hand to `libexif`, which it knows by it in any case. */
function dropExifItem(bytes: Buffer, at: number): void {
  if (bytes.toString('latin1', at, at + EXIF_ITEM.length).toLowerCase() === EXIF_ITEM) {
    bytes.fill(0, at, at + EXIF_ITEM.length);
  }
}

/**
 * Keep the EXIF item of an AVIF from `libexif`. The item is dropped, not rebuilt: such a file's
 * orientation is a property of the image (`irot`, `imir`). `false` where the file cannot be told to
 * carry none.
 */
function sanitizeHeif(bytes: Buffer): boolean {
  const boxes = new HeifBoxes(bytes);
  const item: BoxVisitor = (type, start) => {
    if (type === HEIF_ITEM) {
      // Its version and flags (4), its id, of 2 bytes or of 4 by version, a protection index (2),
      // and its type.
      dropExifItem(bytes, start + 8);
      dropExifItem(bytes, start + 10);
    }
    return true;
  };
  // Its version and flags (4), a count of 2 bytes, or of 4 past version 0, and a box for each item.
  const metaChild: BoxVisitor = (type, start, end) =>
    type !== HEIF_ITEMS || boxes.walk(start + (bytes[start] === 0 ? 6 : 8), end, item);
  return boxes.walk(0, bytes.length, (type, start, end) => {
    // `libheif` makes items of a minimized box as it reads it, an EXIF one among them that no box
    // declares.
    if (type === HEIF_MINIMIZED) return false;
    // Its version and flags (4), and the boxes in it.
    return type !== HEIF_META || boxes.walk(start + 4, end, metaChild);
  });
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RIFF = typeOf('RIFF');
const SMALLEST_RIFF_OR_HEIF_BYTES = 12;

async function sanitize(bytes: Buffer): Promise<void> {
  if (bytes.length >= 4 && bytes.readUInt16BE(0) === 0xff_d8) {
    await sanitizeJpeg(bytes);
  } else if (bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    sanitizePng(bytes);
  } else if (bytes.length < SMALLEST_RIFF_OR_HEIF_BYTES) {
    // Neither of the formats below, which have more to say before anything in them.
  } else if (bytes.readUInt32BE(0) === RIFF) {
    sanitizeWebp(bytes);
  } else if (bytes.readUInt32BE(4) === HEIF_FILE_TYPE && !sanitizeHeif(bytes)) {
    // Nothing reads the file without its type, so it fails to decode and its source stands in.
    bytes.fill(0, 4, 8);
  }
}

/**
 * Rebuild the EXIF of the image in `bytes`, in place — a copy of a source that may have to go out as
 * it came. In time linear in its size, and never failing: an image too broken to walk is left to the
 * decoder to refuse.
 */
export async function sanitizeExif(bytes: Buffer): Promise<void> {
  try {
    await sanitize(bytes);
  } catch {
    // Broken metadata is no reason to keep an image from being optimized.
  }
}
