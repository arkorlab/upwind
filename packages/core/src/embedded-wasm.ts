import { decodeUtf8, encodeUtf8, startsWithBytes } from './util/index.ts';

/**
 * What stands in for a WebAssembly module a package carries in its own JavaScript.
 *
 * A package that has to run wherever it is installed embeds its WebAssembly as base64 and hands the
 * decoded bytes to `WebAssembly` — Prisma's query compiler, shiki's engine, hash-wasm, yoga-layout.
 * Workers compiles no WebAssembly from bytes: a module is compiled when a Function is uploaded, or
 * not at all. So the adapter uploads each such module as a file of the Function's own and leaves this
 * in its place, and the runtime, asked to compile it, answers with the module it names. The package
 * decodes and compiles as it always does, and nothing of its code is changed.
 *
 * It is a module itself, valid and empty but for a custom section, which every engine passes over: a
 * package that validates its bytes, or reads their header, is told what its own would say.
 */

/** Where `wasm.mjs` publishes the modules taken out of the code, by sha256, for the runtime to answer. */
export const EMBEDDED_WASM_GLOBAL = '__arkorEmbeddedWasm';

/** `\0asm` and version 1, which every module begins with. */
const HEADER = encodeUtf8('\0asm\u{1}\0\0\0');
const CUSTOM_SECTION = 0;
const SECTION_NAME = encodeUtf8('upwind');
/** Hex digits of the sha256 a module is named by. */
const DIGEST_LENGTH = 64;
/**
 * What it says to a developer. A route that sends such a module to a browser, rather than have it
 * compiled, sends the stand-in, and nothing in a browser answers that with the module.
 */
const NOTE = encodeUtf8(': compiled into the Function. For browsers use public/');
/** Everything ahead of the digest: the header, then the section's id, its size and its name. */
const PREFIX = Uint8Array.of(
  ...HEADER,
  CUSTOM_SECTION,
  1 + SECTION_NAME.byteLength + DIGEST_LENGTH + NOTE.byteLength,
  SECTION_NAME.byteLength,
  ...SECTION_NAME,
);

/**
 * The stand-in for the module of this sha256, in hex. Its length is a multiple of three and it holds
 * nothing but small numbers and plain text, so its base64 ends in no padding and has neither of the
 * characters the URL-safe alphabet writes otherwise: whatever a package decodes its own with reads it.
 */
export function standInFor(sha256: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.of(...PREFIX, ...encodeUtf8(sha256), ...NOTE);
}

/** The sha256 of the module these bytes stand in for, where they stand in for one. */
export function standInDigest(bytes: Uint8Array): string | undefined {
  return startsWithBytes(bytes, PREFIX)
    ? decodeUtf8(bytes.subarray(PREFIX.byteLength, PREFIX.byteLength + DIGEST_LENGTH))
    : undefined;
}
