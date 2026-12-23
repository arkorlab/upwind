/* eslint-disable unicorn/no-this-outside-of-class -- webpack provides its loader context as this. */
import path from 'node:path';

// Webpack passes the unmodified bytes to this loader. Next excludes .wasm from its webpack
// chunk traces, so use a private extension that Next carries with exactly the importing route.
const requiresRawBytes = true;
export { requiresRawBytes as raw };

export default function rustWasmLoader(bytes) {
  const { digest, global } = this.getOptions();
  const route = path.basename(path.dirname(path.dirname(this.resourcePath)));
  const asset = `upwind-rust-wasm/${route}/${digest}.wasm.bin`;
  this.emitFile(asset, bytes);
  // The Worker bundle folds away the native branch before shipping these chunks to workerd.
  return `module.exports = typeof __UPWIND_PRECOMPILED_RUST_WASM__ !== 'undefined'
    ? globalThis[${JSON.stringify(global)}]
    : new WebAssembly.Module(require('node:fs').readFileSync(new URL(${JSON.stringify(asset)}, __webpack_base_uri__)));`;
}
