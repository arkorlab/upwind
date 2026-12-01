/** The native Brotli operations shared by a publisher and its Worker, without Node globals. */
declare module 'node:zlib' {
  interface ZlibConstants {
    readonly BROTLI_PARAM_MODE: number;
    readonly BROTLI_MODE_TEXT: number;
    readonly BROTLI_PARAM_QUALITY: number;
  }
  export const constants: ZlibConstants;
  interface BrotliOptions {
    readonly params?: Record<number, number>;
    readonly maxOutputLength?: number;
  }
  export function brotliCompressSync(
    input: Uint8Array,
    options: BrotliOptions,
  ): Uint8Array<ArrayBuffer>;
  export function brotliDecompressSync(
    input: Uint8Array,
    options: BrotliOptions,
  ): Uint8Array<ArrayBuffer>;
}
