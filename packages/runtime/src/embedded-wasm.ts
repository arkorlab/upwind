import { createHash } from 'node:crypto';

import { EMBEDDED_WASM_GLOBAL, standInDigest } from '@stayingupwind/core/embedded-wasm';

/**
 * The WebAssembly a package carries in its own code, or reads from a file, answered already compiled.
 *
 * workerd compiles no WebAssembly from bytes at run time — `Wasm code generation disallowed by
 * embedder` — so a package that hands its module to `WebAssembly` as bytes failed on the first
 * request to reach it: Prisma 7 on its first query, shiki on the first block it highlights, tiktoken
 * as it is loaded. The adapter uploads each such module as one of the Function's, which Cloudflare
 * compiles. One written in the code is taken out of it, and a stand-in left that names it
 * (`standInFor`). One in a file is known by its digest: the file is there as it is, for a route may
 * as well send it to a browser.
 *
 * Here the three ways of compiling bytes — `new WebAssembly.Module`, `WebAssembly.compile` and
 * `WebAssembly.instantiate` — answer either with the module. Anything else goes to workerd as it
 * came, and is answered as it always was.
 *
 * What is answered is the module itself: its imports, its exports and its custom sections are read
 * off it as they would have been, and it is an instance of the application's own
 * `WebAssembly.Module`.
 */

/** The bytes of what a caller asks to have compiled, where it is bytes and not a module. */
function bytesOf(source: unknown): Uint8Array | undefined {
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }
  return source instanceof ArrayBuffer ? new Uint8Array(source) : undefined;
}

/** Leaves `WebAssembly` as it is in a Function that has no module to answer with. */
export function installEmbeddedWasm(): void {
  /** The modules `wasm.mjs` published, by sha256. */
  const modules = Reflect.get(globalThis, EMBEDDED_WASM_GLOBAL) as
    | ReadonlyMap<string, WebAssembly.Module>
    | undefined;
  if (modules === undefined) {
    return;
  }
  const carried = (source: unknown): WebAssembly.Module | undefined => {
    const bytes = bytesOf(source);
    if (bytes === undefined) return undefined;
    return modules.get(standInDigest(bytes) ?? createHash('sha256').update(bytes).digest('hex'));
  };
  const compile = WebAssembly.compile.bind(WebAssembly);
  const instantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.compile = async (...given) => carried(given[0]) ?? (await compile(...given));
  Reflect.set(
    WebAssembly,
    'instantiate',
    async (
      source: BufferSource | WebAssembly.Module,
      ...rest: [imports?: WebAssembly.Imports]
    ): Promise<WebAssembly.Instance | WebAssembly.WebAssemblyInstantiatedSource> => {
      const module = carried(source);
      // Bytes are answered with the module beside its instance, a module with the instance alone.
      return module === undefined
        ? instantiate(source, ...rest)
        : { module, instance: await instantiate(module, ...rest) };
    },
  );
  WebAssembly.Module = new Proxy(WebAssembly.Module, {
    construct: (native, given: unknown[], constructedAs): WebAssembly.Module =>
      carried(given[0]) ?? (Reflect.construct(native, given, constructedAs) as WebAssembly.Module),
  });
}
