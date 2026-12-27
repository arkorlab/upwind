// No Next.js or adapter imports. Compare a short UTF-8 string and a real cached shell.
import { Buffer, constants } from 'node:buffer';
import { deflateSync, inflateSync } from 'node:zlib';

import sample from './sample.mjs';

function probe(compressed, expected) {
  // A null config denotes a check of the runtime output bound itself.
  const results = [100, 25, 26, null].map((mib) => {
    const maxOutputLength = (mib === null ? 128 : 5 * mib) * 1024 * 1024;
    try {
      const decoded = inflateSync(compressed, { maxOutputLength });
      return { mib, maxOutputLength, matches: expected.equals(decoded) };
    } catch (error) {
      return { mib, maxOutputLength, name: error.name, code: error.code, message: error.message };
    }
  });
  return { encodedBytes: compressed.byteLength, decodedBytes: expected.byteLength, results };
}

export default {
  fetch() {
    const text = Buffer.from('small cache record');
    return Response.json({
      maxBufferLength: constants.MAX_LENGTH,
      control: probe(deflateSync(text), text),
      shell: probe(Buffer.from(sample.compressed, 'base64'), Buffer.from(sample.plain, 'base64')),
    });
  },
};
