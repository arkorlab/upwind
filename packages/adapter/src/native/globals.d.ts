declare module 'arkor:native-function' {
  import type { IncomingHttpHeaders } from 'node:http';

  const entry: {
    fetch(
      request: Request,
      env: unknown,
      ctx: { waitUntil(promise: Promise<unknown>): void },
    ): Promise<Response>;
  };
  export function closeNodeBridge(timeoutMs?: number): Promise<boolean>;
  /** Where the server keeps the images it makes (`runtime/src/native/image-cache.ts`). */
  export function configureImageCache(
    options: { readonly directory: string; readonly maxBytes?: number | undefined } | undefined,
  ): void;
  /** What `next.config` sets of the encoder of its images (`runtime/src/native/image-encoder.ts`). */
  export function configureImageEncoder(options: Readonly<Record<string, unknown>>): void;
  /** The host a request of the server's own is for (`runtime/src/native/own-requests.ts`). */
  export function ownRequestHost(headers: IncomingHttpHeaders): string | undefined;
  export default entry;
}
