import { Buffer } from 'node:buffer';

import { beforeAll, describe, expect, it } from 'vitest';

import { installBufferWrites } from '../../src/buffer-writes.ts';

/** `Buffer`'s write for one encoding, as `mariadb` calls it to fill its packets. */

const SIZE = 8;
const OFFSET = 3;

/** What `write` leaves in a buffer of its own, and how much it says it wrote. */
function written(write: (buffer: Buffer) => number): { bytes: number[]; length: number } {
  const buffer = Buffer.alloc(SIZE);
  const length = write(buffer);
  return { bytes: [...buffer], length };
}

describe('a write of one encoding', () => {
  beforeAll(() => {
    installBufferWrites();
  });

  it.each<[BufferEncoding, string]>([
    ['ascii', 'name'],
    ['base64', 'bmFtZQ=='],
    ['base64url', 'bmFtZQ'],
    ['hex', '6e616d65'],
    ['latin1', 'n\u{E4}me'],
    ['ucs2', 'na'],
    ['utf8', 'n\u{E4}m'],
  ])('goes on from an offset as `write` does: %s', (encoding, text) => {
    const encoded = (buffer: Buffer, ...at: [number?, number?]): number => {
      type EncodedWrite = (text: string, offset?: number, length?: number) => number;
      const write = Reflect.get(buffer, `${encoding}Write`) as EncodedWrite;
      return Reflect.apply(write, buffer, [text, ...at]);
    };

    expect(written((buffer) => encoded(buffer, OFFSET))).toStrictEqual(
      written((buffer) => buffer.write(text, OFFSET, encoding)),
    );
    // As much as there is room for, which is less than there is of it.
    expect(written((buffer) => encoded(buffer, SIZE - 2))).toStrictEqual(
      written((buffer) => buffer.write(text, SIZE - 2, encoding)),
    );
    expect(written((buffer) => encoded(buffer))).toStrictEqual(
      written((buffer) => buffer.write(text, encoding)),
    );
    expect(written((buffer) => encoded(buffer, OFFSET, 2))).toStrictEqual(
      written((buffer) => buffer.write(text, OFFSET, 2, encoding)),
    );
  });
});
