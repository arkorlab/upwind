// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- Worker consumers need the native module declarations without importing Node globals.
/// <reference path="./manifest-zlib.d.ts" />
// eslint-disable-next-line no-restricted-imports, import-x/no-nodejs-modules -- this storage codec runs in Node and in Workers with native Brotli support.
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

import { MAX_MANIFEST_BYTES } from '@stayingupwind/core/manifest';
import { encodeUtf8 } from '@stayingupwind/core/util';

const BEST_QUALITY = 11;

/** Publish a separate KV rendering only when it saves bytes. */
export function encodeDocumentManifestBrotli(
  serialized: string,
): Uint8Array<ArrayBuffer> | undefined {
  const raw = encodeUtf8(serialized);
  if (raw.byteLength > MAX_MANIFEST_BYTES) return undefined;
  const compressed = brotliCompressSync(raw, {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: BEST_QUALITY,
    },
  });
  return compressed.byteLength < raw.byteLength ? compressed : undefined;
}

/** Bound the native decoder's output allocation, even for invalid data in storage. */
export function decodeDocumentManifestBrotli(encoded: Uint8Array): Uint8Array<ArrayBuffer> {
  if (encoded.byteLength > MAX_MANIFEST_BYTES) throw new Error('oversized Brotli manifest');
  return brotliDecompressSync(encoded, { maxOutputLength: MAX_MANIFEST_BYTES });
}
