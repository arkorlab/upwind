import { type Plugin, RolldownMagicString } from 'rolldown';

/**
 * A package that inflates what it carries while it is loaded, made to do so without a stream.
 *
 * Shiki's engine carries its WebAssembly compressed (`@shikijs/engine-oniguruma/wasm-inlined`), and
 * begins to inflate it at the top level of the module:
 *
 * ```js
 * const wasmBinaryPromise = new Response(
 *   new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))
 * ).bytes();
 * ```
 *
 * A package carried as an ES module is evaluated by workerd outside the request that imports it, and
 * reading a stream is refused there: "Disallowed operation called within global scope". The bytes are
 * all in memory, so `node:zlib` inflates them where they stand, and what is promised is the same.
 *
 * The same for any code that writes the line, which another package's may: bytes that are no gzip are
 * a promise rejected, as the stream's were, for a `.catch()` that follows it to hear of, and what is
 * not bytes — a `Blob` takes text and other blobs too, which `node:zlib` reads otherwise or refuses —
 * is read as it was written. What stands in its place begins with `new` as the line does, so that it
 * begins a statement where the line did, in code that is written without semicolons.
 */
const INFLATED_BY_A_STREAM =
  /new Response\(\s*new Blob\(\[(?<bytes>[\w$]+)\]\)\.stream\(\)\.pipeThrough\(\s*new DecompressionStream\((?<quote>["'`])gzip\k<quote>\)\s*\)\s*\)\.bytes\(\)/gu;

/** `code`, with what it inflates by a stream inflated without one; `undefined` where it has none. */
export function inflatedAtLoad(code: string): RolldownMagicString | undefined {
  const rewritten = new RolldownMagicString(code);
  let found = false;
  for (const match of code.matchAll(INFLATED_BY_A_STREAM)) {
    const [byStream] = match;
    const bytes = match.groups?.['bytes'] ?? '';
    found = true;
    rewritten.overwrite(
      match.index,
      match.index + byStream.length,
      `new Promise(resolve=>{resolve(${bytes} instanceof ArrayBuffer||ArrayBuffer.isView(${bytes})?new Uint8Array(process.getBuiltinModule("node:zlib").gunzipSync(${bytes})):${byStream})})`,
    );
  }
  return found ? rewritten : undefined;
}

export function gunzipAtLoadPlugin(): Plugin {
  return {
    name: 'upwind-gunzip-at-load',
    transform: {
      filter: { code: /new DecompressionStream\(/u },
      handler(source) {
        const code = inflatedAtLoad(source);
        return code === undefined ? null : { code };
      },
    },
  };
}
