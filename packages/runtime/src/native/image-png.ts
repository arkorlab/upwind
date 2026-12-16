/**
 * What of a PNG is looked at before a decoder is, and the bounds it is held to, which are those of
 * Next.js 16.5.2 (`server/image-optimizer/validate-png-chunks.ts` and `transform.ts`, MIT, Copyright
 * (c) 2025 Vercel, Inc.; see `NOTICE`).
 */

const SIGNATURE_BYTES = 8;
/** A chunk's length and type, ahead of its data. */
const CHUNK_HEADER_BYTES = 8;
/** What a chunk takes beside its data: its length, its type and its CRC. */
const CHUNK_OVERHEAD_BYTES = 12;
const TYPE_AT = 4;
/** The signature and the first chunk, which is the header: 13 bytes of data. */
const HEADER_CHUNK_END = 33;
const HEADER_LENGTH = 13;
const WIDTH_AT = 16;
const HEIGHT_AT = 20;

/**
 * The most chunks there may be ahead of the image data, each of which the decoder handles. A real
 * file has a handful there; it may split its image data into thousands, and those are not counted.
 */
const MOST_CHUNKS_AHEAD = 1000;
/** The most chunks of an animation, looked through for the frame that says it is one. */
const MOST_ANIMATION_CHUNKS = 100_000;
/**
 * The longest side there may be, as a JPEG's two bytes can say one. `sharp` bounds an image's area,
 * which says nothing of one a pixel high, and `libpng` takes a side of a million.
 */
const LONGEST_SIDE = 65_535;

function typeNumber(name: string): number {
  return Buffer.from(name, 'latin1').readUInt32BE(0);
}

const HEADER = typeNumber('IHDR');
const ANIMATION_CONTROL = typeNumber('acTL');
const FRAME_CONTROL = typeNumber('fcTL');
const IMAGE_DATA = typeNumber('IDAT');
const FRAME_DATA = typeNumber('fdAT');

function viewOf(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Whether a PNG is an animation: an `acTL` chunk ahead of its image data, as the format places one. */
export function isAnimatedPng(source: Uint8Array): boolean {
  const bytes = viewOf(source);
  for (let at = SIGNATURE_BYTES; at + CHUNK_HEADER_BYTES <= bytes.length;) {
    const type = bytes.readUInt32BE(at + TYPE_AT);
    if (type === ANIMATION_CONTROL) return true;
    if (type === IMAGE_DATA) return false;
    at += bytes.readUInt32BE(at) + CHUNK_OVERHEAD_BYTES;
  }
  return false;
}

/** What has been met of a PNG's chunks, one after another (`hasTooManyChunks`). */
interface Met {
  chunks: number;
  animation: boolean;
  frameData: boolean;
  imageData: boolean;
  last: number | undefined;
}

/** Whether image data met now is no frame's: the picture itself, with nothing to look for past it. */
function isStillData(type: number, { animation, last }: Met): boolean {
  return type === IMAGE_DATA && (!animation || (last !== FRAME_CONTROL && last !== IMAGE_DATA));
}

/** What the next chunk says of the file: that it has too many, or that no more of it is looked at. */
function judged(type: number, whole: boolean, met: Met): 'too-many' | 'enough' | 'more' {
  const still = isStillData(type, met);
  if (!met.imageData) {
    if (!whole || still || (type === IMAGE_DATA && met.frameData)) return 'enough';
    met.imageData = type === IMAGE_DATA;
  }
  if (met.chunks === (met.imageData ? MOST_ANIMATION_CHUNKS : MOST_CHUNKS_AHEAD)) return 'too-many';
  return met.imageData && (still || type === FRAME_DATA) ? 'enough' : 'more';
}

/**
 * Whether a PNG has more chunks than one is taken with: `MOST_CHUNKS_AHEAD` ahead of its image data,
 * or `MOST_ANIMATION_CHUNKS` in an animation, whose image data has a frame's control before it and
 * whose next frame is looked for past it. Refused then, and not only left as it is: Next.js refuses
 * it before it looks at anything else of the file.
 */
export function hasTooManyChunks(source: Uint8Array): boolean {
  const bytes = viewOf(source);
  const met: Met = {
    chunks: 0,
    animation: false,
    frameData: false,
    imageData: false,
    last: undefined,
  };
  let at = SIGNATURE_BYTES;
  while (at + CHUNK_HEADER_BYTES <= bytes.length) {
    const next = at + bytes.readUInt32BE(at) + CHUNK_OVERHEAD_BYTES;
    const type = bytes.readUInt32BE(at + TYPE_AT);
    const verdict = judged(type, next <= bytes.length, met);
    if (verdict !== 'more') return verdict === 'too-many';
    met.chunks += 1;
    met.frameData ||= type === FRAME_DATA;
    met.animation ||= type === ANIMATION_CONTROL;
    met.last = type;
    at = next;
  }
  return false;
}

/** Why a PNG is not handed to the decoder, by the size its header says it is; nothing where it is. */
export function undecodablePng(source: Uint8Array): string | undefined {
  const bytes = viewOf(source);
  if (
    bytes.length < HEADER_CHUNK_END ||
    bytes.readUInt32BE(SIGNATURE_BYTES) !== HEADER_LENGTH ||
    bytes.readUInt32BE(SIGNATURE_BYTES + TYPE_AT) !== HEADER
  ) {
    return 'Invalid PNG header: missing IHDR chunk';
  }
  const width = bytes.readUInt32BE(WIDTH_AT);
  if (width > LONGEST_SIDE) return `Invalid PNG width: ${String(width)} pixels`;
  const height = bytes.readUInt32BE(HEIGHT_AT);
  if (height > LONGEST_SIDE) return `Invalid PNG height: ${String(height)} pixels`;
  return undefined;
}
