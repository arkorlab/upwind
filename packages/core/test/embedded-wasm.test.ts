import { describe, expect, it } from 'vitest';

import { standInDigest, standInFor } from '../src/embedded-wasm.ts';
import { concatBytes } from '../src/util/index.ts';

/**
 * What stands in for a WebAssembly module a package carries in its code. The package decodes it and
 * has it compiled as it would its own, so it is held to what a decoder and an engine ask of a module.
 */

const DIGEST = '8f581f8899890a7479c20494f53cc5d60156a4d42e39d6a587a9f3089f198fe0';

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes));
}

describe('the stand-in for an embedded module', () => {
  it('is a module an engine compiles, with nothing in it but the name and what it is', () => {
    const module = new WebAssembly.Module(standInFor(DIGEST));

    expect(WebAssembly.Module.imports(module)).toStrictEqual([]);
    expect(WebAssembly.Module.exports(module)).toStrictEqual([]);

    const [section] = WebAssembly.Module.customSections(module, 'upwind');

    expect(new TextDecoder().decode(section)).toBe(
      `${DIGEST}: compiled into the Function. For browsers use public/`,
    );
  });

  /**
   * A package decodes its module with whatever it brought: some want no padding, some know one
   * alphabet alone, and hash-wasm works the length out from the string's.
   */
  it('is written in base64 that every decoder reads alike', () => {
    const written = base64(standInFor(DIGEST));

    expect(written).toMatch(/^AGFzbQEAAAA[\dA-Za-z]+$/u);
    expect(written.length % 4).toBe(0);
  });

  it('names the module it stands in for, wherever in a buffer it was decoded to', () => {
    const standIn = standInFor(DIGEST);
    // As a decoder leaves it that makes room for more than it decodes.
    const roomy = concatBytes([standIn, new Uint8Array(200)]);
    const pool = concatBytes([new Uint8Array(13), roomy]);
    const view = pool.subarray(13, 13 + standIn.byteLength);

    expect(standInDigest(standIn)).toBe(DIGEST);
    expect(standInDigest(roomy)).toBe(DIGEST);
    expect(standInDigest(view)).toBe(DIGEST);
  });

  it.each([
    ['nothing', []],
    ['a module of an application’s own', [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]],
    [
      'a module that begins with another custom section',
      [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x00, 0x05, 0x04, 0x6e, 0x61, 0x6d, 0x65],
    ],
  ])('is not taken for %s', (_, bytes) => {
    expect(standInDigest(Uint8Array.from(bytes))).toBeUndefined();
  });
});
