import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { adapterRoot } from '../native/adapter-root.ts';
import { arkorWasmGlobal } from '../wasm.ts';

/** Webpack and Turbopack resolve package import conditions themselves, including for a route
 * first discovered during next dev. Neither the application's webpack hook nor its rules change. */
export async function writeWasmImports(staging: string): Promise<void> {
  const digest = createHash('sha256')
    .update(await readFile(path.join(staging, 'bindings_bg.wasm')))
    .digest('hex');
  const loader = 'webpack-wasm-loader.mjs';
  const loaderPath = path.join(await adapterRoot(), 'src/rust-routes', loader);
  const request = `!!./${loader}?digest=${digest}&global=${arkorWasmGlobal(digest)}!./bindings_bg.wasm?module`;
  const manifest = {
    type: 'module',
    imports: {
      '#upwind-rust-wasm': { webpack: './webpack-wasm.mjs', default: './turbopack-wasm.mjs' },
    },
  };
  await Promise.all([
    writeFile(path.join(staging, 'package.json'), `${JSON.stringify(manifest)}\n`),
    writeFile(
      path.join(staging, 'webpack-wasm.mjs'),
      `export { default } from ${JSON.stringify(request)};\n`,
    ),
    writeFile(
      path.join(staging, 'turbopack-wasm.mjs'),
      'export { default } from "./bindings_bg.wasm?module";\n',
    ),
    copyFile(loaderPath, path.join(staging, loader)),
  ]);
}
