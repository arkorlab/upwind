import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { installBuiltinArguments } from '../../src/builtin-arguments.ts';

/** Calls that leave an argument out, as packages written for Node.js make them. */

const SIZE = 8;
const OFFSET = 3;
const TEXT = 'n\u{E4}me';

const ALGORITHM = 'aes-256-ctr';
const KEY = Buffer.alloc(32, 'key');
const START = Buffer.alloc(16, 'start');

/** What `write` leaves in a buffer of its own, and how much it says it wrote. */
function written(write: (buffer: Buffer) => number): { bytes: number[]; length: number } {
  const buffer = Buffer.alloc(SIZE);
  const length = write(buffer);
  return { bytes: [...buffer], length };
}

describe('an argument that is left out', () => {
  beforeAll(() => {
    installBuiltinArguments();
  });

  describe('a write of one encoding', () => {
    it.each<[BufferEncoding, string]>([
      ['ascii', 'name'],
      ['base64', 'bmFtZQ=='],
      ['base64url', 'bmFtZQ'],
      ['hex', '6e616d65'],
      ['latin1', TEXT],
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

  describe('a read of one encoding', () => {
    it.each<BufferEncoding>(['ascii', 'base64', 'base64url', 'hex', 'latin1', 'ucs2', 'utf8'])(
      'reads the buffer to its end, as `toString` does: %s',
      (encoding) => {
        const buffer = Buffer.from(TEXT);
        const read = (...range: [number?, number?]): string => {
          const slice = Reflect.get(buffer, `${encoding}Slice`) as (
            ...at: [number?, number?]
          ) => string;
          return Reflect.apply(slice, buffer, range);
        };

        expect(read()).toBe(buffer.toString(encoding));
        expect(read(OFFSET)).toBe(buffer.toString(encoding, OFFSET));
        expect(read(0, OFFSET)).toBe(buffer.toString(encoding, 0, OFFSET));
      },
    );
  });

  describe('a cipher given text', () => {
    it('reads it as UTF-8 where no encoding is named, and deciphers it so', () => {
      const encrypted = createCipheriv(ALGORITHM, KEY, START).update(TEXT, undefined, 'hex');

      expect(encrypted).toBe(createCipheriv(ALGORITHM, KEY, START).update(TEXT, 'utf8', 'hex'));
      expect(createDecipheriv(ALGORITHM, KEY, START).update(encrypted, 'hex', 'utf8')).toBe(TEXT);

      // To decipher and to encipher are one operation in this mode.
      const deciphered = createDecipheriv(ALGORITHM, KEY, START).update(TEXT, undefined, 'hex');

      expect(deciphered).toBe(encrypted);
    });

    it('takes the encoding that is named, and bytes', () => {
      const encrypted = createCipheriv(ALGORITHM, KEY, START).update(Buffer.from(TEXT));

      expect(createCipheriv(ALGORITHM, KEY, START).update('6ec3a46d65', 'hex')).toStrictEqual(
        encrypted,
      );
    });
  });
});
