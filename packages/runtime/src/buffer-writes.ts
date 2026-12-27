import { Buffer } from 'node:buffer';

/**
 * `Buffer`'s write for one encoding, without a length: `buffer.utf8Write(text, 12)`. Node.js writes
 * to the end of the buffer. workerd takes the whole buffer's length instead of what is left of it
 * and throws `ERR_OUT_OF_RANGE` for every offset but 0. The `mariadb` driver writes the packet it
 * signs in with that way, so that no connection was ever made.
 *
 * `write` itself, and a write with a length, are as Node.js has them.
 */

const ENCODINGS = ['ascii', 'base64', 'base64url', 'hex', 'latin1', 'ucs2', 'utf8'];

type EncodedWrite = (this: Buffer, text: string, offset?: number, length?: number) => number;

function toTheEnd(write: EncodedWrite): EncodedWrite {
  return function encodedWrite(this: Buffer, text, offset, length) {
    return Reflect.apply(write, this, [text, offset, length ?? this.length - (offset ?? 0)]);
  };
}

/** Has the writes for one encoding go to the end of the buffer where no length is given. */
export function installBufferWrites(): void {
  const prototype = Buffer.prototype as unknown as Record<string, EncodedWrite>;
  for (const encoding of ENCODINGS) {
    const name = `${encoding}Write`;
    const write = prototype[name];
    if (write !== undefined) prototype[name] = toTheEnd(write);
  }
}
