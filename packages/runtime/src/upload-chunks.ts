/**
 * An upload in chunks of the Function's own, for a hop that cannot say that the upload failed.
 *
 * A message workerd sends says that it was cut short where its body is the client's own, going on
 * as it arrived, or has a length that does not come. Any other body, the handler's side of one
 * split for the middleware among them, it ends with HTTP's last chunk even where the stream failed:
 * an upload the client broke off half way would be a whole one to whoever reads it next. So such an
 * upload goes on in chunks once more, inside the message's own framing (RFC 9112, section 7.1), and
 * the last of these follows the upload's end alone.
 */

const SIZE_RADIX = 16;
const LINE_FEED = 0x0a;
const LAST_CHUNK = '0\r\n\r\n';

/** An upload, in chunks: one for each part as it comes, and the last once it has ended. */
export function inChunks(upload: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return upload.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (part, controller) => {
        // A chunk of no bytes would be the last one.
        if (part.byteLength === 0) {
          return;
        }
        controller.enqueue(encoder.encode(`${part.byteLength.toString(SIZE_RADIX)}\r\n`));
        controller.enqueue(part);
        controller.enqueue(encoder.encode('\r\n'));
      },
      flush: (controller) => {
        controller.enqueue(encoder.encode(LAST_CHUNK));
      },
    }),
  );
}

/**
 * The upload `inChunks` was given, out of its chunks, however the hop cut them up on the way: it
 * ends where the last chunk came, and fails where the body ended without it.
 */
export function outOfChunks(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  // The line a chunk begins with, as far as it has come; then the bytes of the chunk still to come.
  let line = '';
  let left = 0;
  let whole = false;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (part, controller) => {
        let at = 0;
        while (at < part.byteLength) {
          if (left > 0) {
            const bytes = part.subarray(at, at + left);
            controller.enqueue(bytes);
            left -= bytes.byteLength;
            at += bytes.byteLength;
            continue;
          }
          const byte = part[at] ?? LINE_FEED;
          at += 1;
          if (byte !== LINE_FEED) {
            line += String.fromCodePoint(byte);
            continue;
          }
          // A line with nothing on it is the end of the chunk before.
          if (line !== '\r') {
            left = Number.parseInt(line, SIZE_RADIX);
            whole = left === 0;
          }
          line = '';
        }
      },
      flush: () => {
        if (!whole) {
          throw new Error('the client closed the connection before it had sent the whole body');
        }
      },
    }),
  );
}
