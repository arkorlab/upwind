/**
 * Decides whether bytes are a whole PNG, and what is drawn in it.
 *
 * A dynamic Open Graph image can fail in ways a status code does not show: a body cut off part way
 * through, a renderer that answered with an empty canvas, or the same picture whatever was asked.
 * So this walks every chunk and its checksum up to `IEND`, inflates the pixels, and counts what is
 * in them.
 */
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';

export interface PngInfo {
  readonly valid: boolean;
  readonly error: string | undefined;
  readonly width: number | undefined;
  readonly height: number | undefined;
  /** A digest of the decoded pixels, or of the compressed data when the format is not decoded. */
  readonly pixelDigest: string | undefined;
  /** Distinct pixel values seen, counted up to `COLOUR_CAP`. `undefined` when not decoded. */
  readonly distinctColours: number | undefined;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHUNK_OVERHEAD = 12;
const COLOUR_CAP = 64;
/** Samples per pixel for each PNG colour type. */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** The bit depths PNG allows for each colour type. There are no other colour types. */
const BIT_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const INDEXED = 3;

function invalid(error: string, width?: number, height?: number): PngInfo {
  return { valid: false, error, width, height, pixelDigest: undefined, distinctColours: undefined };
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const dLeft = Math.abs(estimate - left);
  const dUp = Math.abs(estimate - up);
  const dUpLeft = Math.abs(estimate - upLeft);
  if (dLeft <= dUp && dLeft <= dUpLeft) {
    return left;
  }
  return dUp <= dUpLeft ? up : upLeft;
}

/** Undoes PNG's per-row filters in place and returns the rows without their filter bytes. */
function unfilter(raw: Buffer, height: number, rowBytes: number, bpp: number): Buffer | string {
  const pixels = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (rowBytes + 1)];
    const source = y * (rowBytes + 1) + 1;
    const target = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= bpp ? (pixels[target + x - bpp] ?? 0) : 0;
      const up = y > 0 ? (pixels[target + x - rowBytes] ?? 0) : 0;
      const upLeft = y > 0 && x >= bpp ? (pixels[target + x - rowBytes - bpp] ?? 0) : 0;
      const value = raw[source + x] ?? 0;
      let predicted: number;
      if (filter === 0) {
        predicted = 0;
      } else if (filter === 1) {
        predicted = left;
      } else if (filter === 2) {
        predicted = up;
      } else if (filter === 3) {
        predicted = Math.floor((left + up) / 2);
      } else if (filter === 4) {
        predicted = paeth(left, up, upLeft);
      } else {
        return `row ${y} names filter ${filter}`;
      }
      pixels[target + x] = (value + predicted) % 256;
    }
  }
  return pixels;
}

function countColours(pixels: Buffer, bpp: number): number {
  const seen = new Set<string>();
  for (let offset = 0; offset < pixels.length && seen.size < COLOUR_CAP; offset += bpp) {
    seen.add(pixels.toString('hex', offset, offset + bpp));
  }
  return seen.size;
}

/** What in the header no PNG may say, if anything. */
function illegalHeader(header: Buffer): string | undefined {
  const [bitDepth = 0, colourType = 0, compression, filter, interlace = 0] = header.subarray(8);
  if (header.readUInt32BE(0) === 0 || header.readUInt32BE(4) === 0) {
    return 'IHDR names an image with no pixels';
  }
  if (BIT_DEPTHS[colourType]?.includes(bitDepth) !== true) {
    return `IHDR names colour type ${colourType} at ${bitDepth} bits, which PNG does not have`;
  }
  if (compression !== 0 || filter !== 0 || interlace > 1) {
    return `IHDR names compression ${compression}, filter ${filter}, interlace ${interlace}`;
  }
  return undefined;
}

/** The colours the indices stand for, as RGBA, or why they stand for none. */
function throughPalette(indices: Buffer, palette: Buffer, alphas: Buffer): Buffer | string {
  const colours = palette.length / 3;
  const pixels = Buffer.alloc(indices.length * 4);
  for (const [at, index] of indices.entries()) {
    if (index >= colours) {
      return `a pixel names colour ${index} of a palette of ${colours}`;
    }
    palette.copy(pixels, at * 4, index * 3, index * 3 + 3);
    pixels[at * 4 + 3] = alphas[index] ?? 255;
  }
  return pixels;
}

export function inspectPng(bytes: Buffer): PngInfo {
  if (bytes.length < SIGNATURE.length || !bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) {
    return invalid('not a PNG: the signature is missing');
  }
  let offset = SIGNATURE.length;
  let header: Buffer | undefined;
  let ended = false;
  let palette: Buffer = Buffer.alloc(0);
  let alphas: Buffer = Buffer.alloc(0);
  const data: Buffer[] = [];
  while (offset + CHUNK_OVERHEAD <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) {
      return invalid(`chunk ${type} runs past the end of the file: the image is truncated`);
    }
    const declared = bytes.readUInt32BE(end);
    if (zlib.crc32(bytes.subarray(offset + 4, end)) !== declared) {
      return invalid(`chunk ${type} fails its checksum`);
    }
    if (type === 'IHDR') {
      header = bytes.subarray(offset + 8, end);
    } else if (type === 'PLTE') {
      palette = bytes.subarray(offset + 8, end);
    } else if (type === 'tRNS') {
      alphas = bytes.subarray(offset + 8, end);
    } else if (type === 'IDAT') {
      data.push(bytes.subarray(offset + 8, end));
    } else if (type === 'IEND') {
      ended = true;
      offset = end + 4;
      break;
    }
    offset = end + 4;
  }
  if (header === undefined || header.length < 13) {
    return invalid('no IHDR chunk');
  }
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const bitDepth = header[8] ?? 0;
  const colourType = header[9] ?? 0;
  const interlace = header[12] ?? 0;
  const illegal = illegalHeader(header);
  if (illegal !== undefined) {
    return invalid(illegal, width, height);
  }
  if (!ended) {
    return invalid('no IEND chunk: the image is truncated', width, height);
  }
  if (offset !== bytes.length) {
    return invalid(`${bytes.length - offset} bytes follow IEND`, width, height);
  }
  if (data.length === 0) {
    return invalid('no IDAT chunk', width, height);
  }
  let raw: Buffer;
  try {
    raw = zlib.inflateSync(Buffer.concat(data));
  } catch (error) {
    return invalid(`pixel data does not inflate: ${(error as Error).message}`, width, height);
  }
  const channels = CHANNELS[colourType];
  if (channels === undefined || bitDepth !== 8 || interlace !== 0) {
    // Not a layout this decodes. The compressed stream inflated, which is what truncation breaks.
    return {
      valid: true,
      error: undefined,
      width,
      height,
      pixelDigest: createHash('sha256').update(raw).digest('hex'),
      distinctColours: undefined,
    };
  }
  const rowBytes = width * channels;
  if (raw.length !== height * (rowBytes + 1)) {
    return invalid(
      `pixel data is ${raw.length} bytes, expected ${height * (rowBytes + 1)}`,
      width,
      height,
    );
  }
  const samples = unfilter(raw, height, rowBytes, channels);
  const isIndexed = colourType === INDEXED && typeof samples !== 'string';
  const pixels = isIndexed ? throughPalette(samples, palette, alphas) : samples;
  if (typeof pixels === 'string') {
    return invalid(pixels, width, height);
  }
  return {
    valid: true,
    error: undefined,
    width,
    height,
    pixelDigest: createHash('sha256').update(pixels).digest('hex'),
    distinctColours: countColours(pixels, isIndexed ? 4 : channels),
  };
}
