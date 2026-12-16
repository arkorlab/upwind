import { describe, expect, it } from 'vitest';

import { hasTooManyChunks, undecodablePng } from '../../src/native/image-png.ts';
import { crowdedPng, pngChunk, pngChunks, pngOf } from './image-sources.ts';

/** What a PNG is held to before a decoder is handed it, by what it says of itself. */

const PIXEL = { width: 1, height: 1 };
/** The header is a chunk ahead of the image data too. */
const ROOM = 999;

describe('the size a PNG says it is', () => {
  it('is one a JPEG could say, either way', () => {
    expect(undecodablePng(pngOf({ width: 65_535, height: 1 }))).toBeUndefined();
    expect(undecodablePng(pngOf({ width: 1, height: 65_535 }))).toBeUndefined();
    expect(undecodablePng(pngOf({ width: 65_536, height: 1 }))).toBe(
      'Invalid PNG width: 65536 pixels',
    );
    expect(undecodablePng(pngOf({ width: 2, height: 4_000_000_000 }))).toBe(
      'Invalid PNG height: 4000000000 pixels',
    );
  });

  it('has to be said first, and whole', () => {
    const missing = 'Invalid PNG header: missing IHDR chunk';
    const png = pngOf(PIXEL);
    const signature = png.subarray(0, 8);

    expect(undecodablePng(signature)).toBe(missing);
    expect(undecodablePng(png.subarray(0, 32))).toBe(missing);
    expect(undecodablePng(png.subarray(0, 33))).toBeUndefined();

    const behindAnother = Buffer.concat([signature, pngChunk('tEXt'), png.subarray(8)]);

    expect(undecodablePng(behindAnother)).toBe(missing);
  });

  it('is read where the bytes are a part of others', () => {
    const png = pngOf({ width: 65_536, height: 1 });
    const among = new Uint8Array(png.length + 10);
    among.set(png, 5);

    expect(undecodablePng(among.subarray(5, 5 + png.length))).toContain('65536');
  });
});

describe('the chunks of a PNG', () => {
  it('are a thousand at most ahead of its image data', () => {
    expect(hasTooManyChunks(crowdedPng(ROOM))).toBe(false);
    expect(hasTooManyChunks(crowdedPng(ROOM + 1))).toBe(true);
  });

  it('are not counted where they are image data, or past it', () => {
    const behind = [pngChunks('IDAT', 5000), pngChunks('tEXt', 5000), Buffer.alloc(60_000)];

    expect(hasTooManyChunks(pngOf(PIXEL, [], behind))).toBe(false);
  });

  it('are a hundred thousand at most in an animation, looked through for its next frame', () => {
    const ahead = [pngChunk('acTL', Buffer.alloc(8)), pngChunk('fcTL', Buffer.alloc(26))];

    const many = pngChunks('tEXt', 100_000);
    const unfound = pngOf(PIXEL, ahead, [many]);
    const found = pngOf(PIXEL, ahead, [pngChunk('fdAT'), many]);

    expect(hasTooManyChunks(unfound)).toBe(true);
    expect(hasTooManyChunks(found)).toBe(false);
  });
});
