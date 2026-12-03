import { createHash } from 'node:crypto';
import path from 'node:path';

import type { collectEntrypoints } from '../collect.ts';

export function rustRouteKey(sourcePage: string): string {
  return createHash('sha256').update(sourcePage).digest('hex');
}

/** Webpack's trace skips auxiliary files ending in .wasm. The Rust loader emits the binary
 * under its route key with a .bin suffix so Next includes it in that route's output assets. */
export function webpackRustAssetDigest(distDir: string, file: string): string | undefined {
  const root = path.join(distDir, 'server', 'chunks', 'upwind-rust-wasm');
  const relative = path.relative(root, file).split(path.sep).join('/');
  return /^[\da-f]{64}\/([\da-f]{64})\.wasm\.bin$/u.exec(relative)?.[1];
}

export function tracedWebpackRustAsset(
  distDir: string,
  sourcePage: string,
  assets: Readonly<Record<string, string>>,
): string {
  const key = rustRouteKey(sourcePage);
  const files = new Set(Object.values(assets));
  const [file, ...others] = [...files].filter((candidate) => {
    return (
      path.basename(path.dirname(candidate)) === key &&
      webpackRustAssetDigest(distDir, candidate) !== undefined
    );
  });
  if (file === undefined || others.length > 0)
    throw new Error(
      `@stayingupwind/adapter: expected one Webpack Wasm asset for Rust route ${sourcePage}`,
    );
  return file;
}

/** Preserve the owning route's trace when the planner splits the build across Workers. */
export function withWebpackRustAssets(
  collected: ReturnType<typeof collectEntrypoints>,
  distDir: string,
): ReturnType<typeof collectEntrypoints> {
  const rust = new Set(
    collected.entrypoints
      .filter((entry) => entry.sourceLanguage === 'rust')
      .map((entry) => entry.id),
  );
  const sources = new Map(
    collected.sourcePages
      .filter(({ id }) => rust.has(id))
      .map(({ id, sourcePage }) => [id, sourcePage]),
  );
  const wasm = new Set(collected.wasm);
  const routes = collected.routes.map((route) => {
    const source = sources.get(route.id);
    if (source === undefined) return route;
    const file = tracedWebpackRustAsset(distDir, source, route.assets);
    wasm.add(file);
    return { ...route, wasm: [...route.wasm, file] };
  });
  return { ...collected, wasm: [...wasm], routes };
}
