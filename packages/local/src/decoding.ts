import type http from 'node:http';
import { PassThrough, pipeline, type Readable, type Transform } from 'node:stream';
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
  // eslint-disable-next-line n/no-unsupported-features/node-builtins -- a browser accepts zstd, as Chrome does, and an application may answer in it
  createZstdDecompress,
} from 'node:zlib';

/**
 * What undoes each coding the check reads a body in: every one a browser asks for at once
 * (`gzip, deflate, br, zstd`), which an application may answer in where the edge hands it on.
 */
const DECODERS: ReadonlyMap<string, () => Transform> = new Map([
  ['br', () => createBrotliDecompress()],
  ['deflate', () => createInflate()],
  ['gzip', () => createGunzip()],
  ['x-gzip', () => createGunzip()],
  ['zstd', () => createZstdDecompress()],
]);

/** `response`'s body undone of the codings it names (`Content-Encoding`), the last applied first. */
export function decodedBody(response: http.IncomingMessage): Readable {
  const named = (response.headers['content-encoding'] ?? '')
    .split(',')
    .map((coding) => coding.trim().toLowerCase())
    .filter((coding) => coding !== '' && coding !== 'identity');
  const decoders: Transform[] = [];
  for (const coding of named.toReversed()) {
    const decoder = DECODERS.get(coding)?.();
    if (decoder === undefined) {
      // Let go of at once, rather than held open to the request's deadline.
      response.destroy();
      const refused = new PassThrough();
      queueMicrotask(() => {
        refused.destroy(new Error(`answered in ${coding}, a coding the check does not undo`));
      });
      return refused;
    }
    decoders.push(decoder);
  }
  const last = decoders.at(-1);
  if (last === undefined) {
    return response;
  }
  // One chain, let go of whole: a layer that fails — bytes it cannot undo — and a body let go of
  // past its bound take every other layer and the response with them, rather than leave them open.
  pipeline([response, ...decoders], () => {
    // What failed is told the last layer, which the reading listens to.
  });
  return last;
}
