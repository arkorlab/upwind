import { Buffer } from 'node:buffer';
import { Cipheriv, Decipheriv } from 'node:crypto';

/**
 * The arguments Node.js fills in where a call leaves them out, and workerd's built-ins do not.
 *
 * - `buffer.utf8Write(text, offset)`, and the same for the other encodings, writes up to the end of the
 *   buffer. workerd takes the length of the whole buffer for what is left of it, and throws at any
 *   offset but the first: `The value of "length" is out of range`. The `mariadb` driver writes its
 *   packets so, and could not log in to a server.
 * - `buffer.utf8Slice()` reads the buffer from its start to its end; workerd asks for both.
 * - `cipher.update(text)`, and a decipher's, takes a string for UTF-8. workerd refuses one that no
 *   encoding is named for: `If inputEncoding is not provided then the data must be a Buffer`. Much of
 *   the code that encrypts a token or a cookie on Node.js is written so.
 *
 * What is passed is left as it is, and so is a method workerd does not have.
 */

type Method<Owner> = (this: Owner, ...args: unknown[]) => unknown;

function wrapMethod<Owner extends Buffer | Cipheriv | Decipheriv>(
  prototype: Owner,
  name: string,
  wrap: (native: Method<Owner>) => Method<Owner>,
): void {
  const method = Object.getOwnPropertyDescriptor(prototype, name);
  if (typeof method?.value !== 'function') return;
  const value = wrap(method.value as Method<Owner>);
  Reflect.defineProperty(prototype, name, { ...method, value });
}

function writingToTheEnd(native: Method<Buffer>): Method<Buffer> {
  return function write(this: Buffer, text, offset = 0, length = this.length - Number(offset)) {
    return Reflect.apply(native, this, [text, offset, length]);
  };
}

function readingToTheEnd(native: Method<Buffer>): Method<Buffer> {
  return function slice(this: Buffer, start = 0, end = this.length) {
    return Reflect.apply(native, this, [start, end]);
  };
}

function readingUtf8<Owner extends Cipheriv | Decipheriv>(native: Method<Owner>): Method<Owner> {
  return function update(this: Owner, data, inputEncoding, outputEncoding) {
    const encoding = typeof data === 'string' ? (inputEncoding ?? 'utf8') : inputEncoding;
    return Reflect.apply(native, this, [data, encoding, outputEncoding]);
  };
}

/** The encodings a buffer has a method of its own to write and to read. */
const ENCODINGS = ['ascii', 'base64', 'base64url', 'hex', 'latin1', 'ucs2', 'utf8'];

export function installBuiltinArguments(): void {
  const buffers = Buffer.prototype as Buffer;
  for (const encoding of ENCODINGS) {
    wrapMethod(buffers, `${encoding}Write`, writingToTheEnd);
    wrapMethod(buffers, `${encoding}Slice`, readingToTheEnd);
  }
  wrapMethod(Cipheriv.prototype, 'update', readingUtf8);
  wrapMethod(Decipheriv.prototype, 'update', readingUtf8);
}
