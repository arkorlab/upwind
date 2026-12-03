// eslint-disable-next-line no-restricted-imports, import-x/no-nodejs-modules -- generate oversized input independently of the publisher's admission.
import { brotliCompressSync, constants } from 'node:zlib';

import { MAX_MANIFEST_BYTES } from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import {
  decodeDocumentManifestBrotli,
  encodeDocumentManifestBrotli,
} from '../src/manifest-brotli.ts';

describe('stored Brotli document manifests', () => {
  it('leaves small values in their original representation when compression adds bytes', () => {
    expect(encodeDocumentManifestBrotli('{}')).toBeUndefined();
  });

  it('refuses an oversized result inside the native decoder', () => {
    const packed = brotliCompressSync(new Uint8Array(MAX_MANIFEST_BYTES + 1), {
      params: { [constants.BROTLI_PARAM_QUALITY]: 0 },
    });

    expect(() => decodeDocumentManifestBrotli(packed)).toThrow(/buffer|output length/iu);
  });
});
