import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { compiledRustSourcePages } from '../src/rust-routes/compiled-pages.ts';
import { rustRouteKey, tracedWebpackRustAsset } from '../src/rust-routes/webpack-assets.ts';

function route(sourcePage: string, filePath: string, files: string[]) {
  return {
    runtime: 'nodejs' as const,
    sourcePage,
    filePath,
    assets: Object.fromEntries(files.map((file) => [file, file])),
  };
}

function definition(page: string, source: string, filename: string) {
  return JSON.stringify({ definition: { page, filename }, resolvedPagePath: source });
}

describe('compiled Rust App Route ownership', () => {
  let project: string;
  let dist: string;
  let chunks: string;

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-compiled-routes-'));
    dist = path.join(project, '.next');
    chunks = path.join(dist, 'server', 'chunks');
    await mkdir(chunks, { recursive: true });
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('identifies the original route in a shared Turbopack chunk after the source tree changes', async () => {
    const rust = '/(group)/_id/route';
    const js = '/api/route';
    const original = '[project]/src/app/(group)/%5Fid/route.upwind-rust.js';
    const file = path.join(chunks, 'shared.js');
    const entry = path.join(dist, 'entry.js');
    const wasm = path.join(chunks, 'bindings.wasm');
    await writeFile(entry, '');
    await writeFile(
      file,
      [
        `new r.AppRouteRouteModule(${definition(rust, original, 'route.upwind-rust')});`,
        `new r.AppRouteRouteModule(${definition(js, '[project]/src/app/api/route.js', 'route')});`,
        `const unrelated = ${definition(js, original, 'route.upwind-rust')};`,
      ].join('\n'),
    );
    const acquired = path.join(project, 'src', 'app', 'api');
    await mkdir(acquired, { recursive: true });
    await writeFile(path.join(acquired, 'route.rs'), '');
    const routes = [
      route(js, entry, [wasm, file]),
      route(rust, entry, [wasm, file]),
      route('/js-only/route', path.join(dist, 'unread-entry.js'), []),
    ];

    await expect(compiledRustSourcePages(dist, routes, 'turbopack')).resolves.toStrictEqual(
      new Set([rust]),
    );
  });

  it('uses the owning Webpack trace and rejects an omitted binary for a compiled Rust wrapper', async () => {
    const rust = '/api/route';
    const js = '/other/route';
    const key = rustRouteKey(rust);
    const binary = path.join(chunks, 'upwind-rust-wasm', key, `${'a'.repeat(64)}.wasm.bin`);
    const file = path.join(dist, 'route.js');
    await writeFile(
      file,
      `new r.AppRouteRouteModule(${definition(rust, 'C:\\app\\api\\route.upwind-rust.js', 'route.upwind-rust')})`,
    );
    const routes = [route(rust, file, [binary]), route(js, file, [binary])];

    await expect(compiledRustSourcePages(dist, routes, 'webpack')).resolves.toStrictEqual(
      new Set([rust]),
    );

    const generation = path.join(project, '.upwind', 'rust-routes', key, 'generation', 'route.mjs');
    const incomplete = route(rust, file, [generation]);

    await expect(compiledRustSourcePages(dist, [incomplete], 'webpack')).resolves.toStrictEqual(
      new Set([rust]),
    );
    expect(() => tracedWebpackRustAsset(dist, rust, incomplete.assets)).toThrow(
      'expected one Webpack Wasm asset',
    );
  });
});
