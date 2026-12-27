const CREATE_PROJECT = /const project(?:Result)? = await bindings\.turbo\.createProject\(/gu;

/**
 * Bun remembers whether a parent has a node_modules directory when it first resolves
 * packages there. Turbopack cleans distDir at startup and adds external package links
 * lazily. If a route with no externals loads first, later routes can miss those links.
 * Create just the directory after cleanup, before the project can load a server chunk.
 */
export function prepareBunExternals(url: string, source: string): string {
  if (!url.endsWith('/next/dist/server/dev/hot-reloader-turbopack.js')) return source;
  if ([...source.matchAll(CREATE_PROJECT)].length !== 1) {
    throw new Error('upwind: unsupported Next.js Turbopack project initialization under Bun');
  }
  return source.replaceAll(
    CREATE_PROJECT,
    (start) =>
      `await require("node:fs/promises").mkdir(require("node:path").join(distDir, "node_modules"), { recursive: true });\n${start}`,
  );
}
