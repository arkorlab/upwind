declare module 'arkor:native-function' {
  import type { IncomingHttpHeaders } from 'node:http';

  const entry: {
    fetch(
      request: Request,
      env: unknown,
      ctx: { waitUntil(promise: Promise<unknown>): void },
    ): Promise<Response>;
  };
  export function isBufferedGet(body: ReadableStream<Uint8Array> | null, limit: number): boolean;
  export function closeNodeBridge(timeoutMs?: number): Promise<boolean>;
  /** Where the server keeps the images it makes (`runtime/src/native/image-cache.ts`). */
  export function configureImageCache(
    options: { readonly directory: string; readonly maxBytes?: number | undefined } | undefined,
  ): void;
  /** The host a request of the server's own is for (`runtime/src/native/own-requests.ts`). */
  export function ownRequestHost(headers: IncomingHttpHeaders): string | undefined;
  export default entry;
}
