import { EMBEDDED_WASM_GLOBAL, standInDigest } from '@stayingupwind/core/embedded-wasm';

/**
 * The WebAssembly a package carries in its own code, answered already compiled.
 *
 * workerd compiles no WebAssembly from bytes at run time — `Wasm code generation disallowed by
 * embedder` — so a package that decodes its module and hands it to `WebAssembly` failed on the first
 * request to reach it: Prisma 7 on its first query, shiki on the first block it highlights. The
 * adapter takes each such module out of the code and uploads it as a file of the Function's, which
 * Cloudflare compiles, and leaves a stand-in that names it (`standInFor`). Here the three ways of
 * compiling bytes — `new WebAssembly.Module`, `WebAssembly.compile` and `WebAssembly.instantiate` —
 * answer a stand-in with the module it names. Anything else goes to workerd as it came, and is
 * answered as it always was.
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

/** Leaves `WebAssembly` as it is in a Function whose code had no module to take out. */
export function installEmbeddedWasm(): void {
  /** The modules `wasm.mjs` published, by the sha256 their stand-ins name them by. */
  const modules = Reflect.get(globalThis, EMBEDDED_WASM_GLOBAL) as
    | Readonly<Record<string, WebAssembly.Module | undefined>>
    | undefined;
  if (modules === undefined) {
    return;
  }
  const carried = (source: unknown): WebAssembly.Module | undefined => {
    const bytes = bytesOf(source);
    const digest = bytes === undefined ? undefined : standInDigest(bytes);
    return digest === undefined ? undefined : modules[digest];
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
