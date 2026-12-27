import { Buffer } from 'node:buffer';
import { Cipheriv, Decipheriv } from 'node:crypto';

/**
 * Arguments that Node.js fills in where a call leaves them out, and workerd does not:
 *
 * - `buffer.utf8Write(text, 12)`, and the same for each other encoding, writes to the end of the
 *   buffer. workerd takes the whole buffer's length instead of what is left of it and throws
 *   `ERR_OUT_OF_RANGE` for every offset but 0. The `mariadb` driver writes the packet it signs in with
 *   that way, so that no connection was ever made.
 * - `buffer.utf8Slice()` reads from the start to the end. workerd asks for both: "The "start" argument
 *   must be of type number".
 * - `cipher.update(text)`, and a decipher's, reads the text as UTF-8. workerd refuses it: "If
 *   inputEncoding is not provided then the data must be a Buffer". Code that encrypts a cookie or a
 *   token is often written so.
 *
 * `write` and `toString` themselves are as Node.js has them, and what a call gives is left as it is.
 */

const ENCODINGS = ['ascii', 'base64', 'base64url', 'hex', 'latin1', 'ucs2', 'utf8'];

type Method = (this: Buffer, ...args: unknown[]) => unknown;
type Update = (data: unknown, inputEncoding?: string | null, outputEncoding?: string) => unknown;

function writingToTheEnd(write: Method): Method {
  return function encodedWrite(
    this: Buffer,
    text,
    offset = 0,
    length = this.length - Number(offset),
  ) {
    return Reflect.apply(write, this, [text, offset, length]);
  };
}

function readingToTheEnd(slice: Method): Method {
  return function encodedSlice(this: Buffer, start = 0, end = this.length) {
    return Reflect.apply(slice, this, [start, end]);
  };
}

function readingUtf8(update: Update): Update {
  function updating(this: unknown, ...[data, encoding, output]: Parameters<Update>): unknown {
    const inputEncoding = typeof data === 'string' ? (encoding ?? 'utf8') : encoding;
    return Reflect.apply(update, this, [data, inputEncoding, output]);
  }
  return updating;
}

/** Has `Buffer` and the ciphers of `node:crypto` take what a call leaves out as Node.js does. */
export function installBuiltinArguments(): void {
  const buffers = Buffer.prototype as unknown as Record<string, Method>;
  for (const encoding of ENCODINGS) {
    const completed = [
      [`${encoding}Write`, writingToTheEnd],
      [`${encoding}Slice`, readingToTheEnd],
    ] as const;
    for (const [name, completing] of completed) {
      const method = buffers[name];
      if (method !== undefined) buffers[name] = completing(method);
    }
  }
  for (const { prototype } of [Cipheriv, Decipheriv]) {
    Object.assign(prototype, { update: readingUtf8(Reflect.get(prototype, 'update') as Update) });
  }
}
