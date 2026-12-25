import { gunzipSync } from 'node:zlib';

import type { OutputChunk } from 'rolldown';

import type { CompiledWasmModule } from './dependencies.ts';
import { type WasmCollector, wasmModuleName } from './wasm.ts';

/**
 * WebAssembly a package carries in its own JavaScript: as base64, as gzip in base64, or as an array
 * of bytes.
 *
 * Prisma's query compiler is carried so, and Shiki's regular expressions, undici's HTTP parser,
 * `yoga-layout`, `hash-wasm` and `libsodium`: a package that is JavaScript alone needs no file found
 * beside it. Each then compiles the bytes as it runs, with `new WebAssembly.Module(bytes)` or
 * `WebAssembly.instantiate(bytes, imports)`, which workerd refuses a request: "Wasm code generation
 * disallowed by embedder".
 *
 * So each is read out of the bundle once the bundle is rendered — what nothing imports is not in it
 * by then — and becomes a module the Function carries, which Cloudflare compiles when the Function is
 * uploaded. `wasm.mjs` answers the package with the module its bytes are of (`wasmEntrySource`).
 *
 * The text stays in the bundle, and the package decodes it as it always did. A shorter text in its
 * place would spare the Function the bytes, and be wrong wherever they are for something else: a
 * decoder written for the length of its input (`libsodium`'s is), a checksum, a response that sends
 * them to a browser.
 */

/** The ways a module is written down: how the text of one begins and ends, and the bytes it stands for. */
const WAYS: readonly {
  readonly written: RegExp;
  readonly read: (text: string) => Uint8Array<ArrayBuffer>;
}[] = [
  // `\0asm` and version 1, which every module begins with, and the rest of the string.
  {
    written: /(?<=["'`,])AGFzbQEAAAA[\d+/A-Za-z]+={0,2}(?=["'`])/gu,
    read: (text) => new Uint8Array(Buffer.from(text, 'base64')),
  },
  // What gzip begins with, whatever is in it.
  { written: /(?<=["'`,])H4sI[\d+/A-Za-z]+={0,2}(?=["'`])/gu, read: inflated },
  // The same first bytes as an array lists them, which the bundler prints one to a line.
  {
    written: /[([]\s*0,\s*97,\s*115,\s*109,\s*1,\s*0,\s*0,\s*0,[\d\s,]+[)\]]/gu,
    read: (text) => Uint8Array.from(text.match(/\d+/gu) ?? [], Number),
  },
];

function inflated(base64: string): Uint8Array<ArrayBuffer> {
  try {
    return new Uint8Array(gunzipSync(Buffer.from(base64, 'base64')));
  } catch {
    // Text that only began as gzip does.
    return new Uint8Array();
  }
}

/**
 * The least a module is carried at. A smaller one asks what the engine can do, whether it has SIMD or
 * threads, and `WebAssembly.validate` answers that in a request as anywhere. Carried, one Cloudflare's
 * engine says no to would fail the upload of a Function that only meant to ask.
 */
const LEAST_BYTES = 256;

/** Each module of WebAssembly that `code` holds. */
function heldBy(code: string): Uint8Array<ArrayBuffer>[] {
  return WAYS.flatMap(({ written, read }) =>
    Array.from(code.matchAll(written), ([text]) => read(text)),
  ).filter((bytes) => bytes.byteLength >= LEAST_BYTES && WebAssembly.validate(bytes));
}

/** The same for a bundle, with the file each came from. */
function embeddedIn(chunk: Pick<OutputChunk, 'code' | 'modules'>) {
  // Most bundles hold none, and the whole of one is searched sooner than its files are read back.
  if (heldBy(chunk.code).length === 0) {
    return [];
  }
  return Object.entries(chunk.modules).flatMap(([file, { code }]) =>
    heldBy(code ?? '').map((bytes) => ({ file, bytes })),
  );
}

/** Carry each module the code of `chunks` holds, and answer which file has which, for the record. */
export async function carryEmbeddedWasm(
  chunks: readonly Pick<OutputChunk, 'code' | 'modules'>[],
  wasm: WasmCollector,
): Promise<CompiledWasmModule[]> {
  return Promise.all(
    chunks
      .flatMap((chunk) => embeddedIn(chunk))
      .map(async ({ file, bytes }) => ({ file, module: wasmModuleName(await wasm.embed(bytes)) })),
  );
}
