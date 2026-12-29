import path from 'node:path';

/** A chunk that Next.js's bundler wrote for the server, by its path. */
export const SERVER_CHUNK = /[/\\]server[/\\]chunks[/\\]/u;

/**
 * Who asks for a module, as far as the answer to a file of the build goes. The chunks of a directory
 * are answered alike, and there may be thousands of them. Any other file may be told from the one
 * beside it, as the instrumentation hook is when it asks for `node:vm` (`stubPlugin`).
 */
export function askerOf(file: string): string {
  return SERVER_CHUNK.test(file) ? path.dirname(file) : file;
}
