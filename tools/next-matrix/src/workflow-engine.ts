import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { WorkerFunctionSpec as FunctionSpec } from '@stayingupwind/core/bundle';

/** Where the SDK has its engine: the WebAssembly of QuickJS, and of each of its extensions. */
const ENGINE = 'node_modules/@workflow/core/dist/runtime/quickjs-assets.generated.js';

interface EngineAssets {
  readonly quickjsWasm: Uint8Array;
  readonly quickjsExtensions: readonly { readonly name: string; readonly wasm: Uint8Array }[];
}

/**
 * What the workflow Function does not carry of the engine the installed SDK has, compiled. The build
 * passes with a part of it, and the runs that come to the rest fail.
 */
export async function engineHolds(out: string, spec: FunctionSpec): Promise<string[]> {
  const file = path.join(path.dirname(out), ENGINE);
  const { quickjsWasm, quickjsExtensions } = (await import(
    pathToFileURL(file).href
  )) as EngineAssets;
  const carried = new Set(spec.modules.map((module) => module.blob.sha256));
  return [{ name: 'quickjs', wasm: quickjsWasm }, ...quickjsExtensions]
    .filter(({ wasm }) => !carried.has(createHash('sha256').update(wasm).digest('hex')))
    .map(({ name }) => `the workflow Function does not carry the engine's \`${name}\` compiled`);
}
