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
 */
const INFLATED_BY_A_STREAM =
  /new Response\(\s*new Blob\(\[(?<bytes>[\w$]+)\]\)\.stream\(\)\.pipeThrough\(\s*new DecompressionStream\((?<quote>["'`])gzip\k<quote>\)\s*\)\s*\)\.bytes\(\)/gu;

export function gunzipAtLoadPlugin(): Plugin {
  return {
    name: 'upwind-gunzip-at-load',
    transform: {
      filter: { code: /new DecompressionStream\(/u },
      handler(code) {
        const rewritten = new RolldownMagicString(code);
        for (const match of code.matchAll(INFLATED_BY_A_STREAM)) {
          rewritten.overwrite(
            match.index,
            match.index + match[0].length,
            `Promise.resolve(new Uint8Array(process.getBuiltinModule("node:zlib").gunzipSync(${match.groups?.['bytes'] ?? ''})))`,
          );
        }
        return { code: rewritten };
      },
    },
  };
}
