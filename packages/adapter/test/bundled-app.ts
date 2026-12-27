import path from 'node:path';

import { rolldown } from 'rolldown';

import { appBundleOptions } from '../src/app-bundle.ts';
import { FUNCTION_BANNER } from '../src/patches/index.ts';
import { WasmCollector } from '../src/wasm.ts';

export interface BundledApp {
  /** A CommonJS module, as `app.cjs` is one. */
  readonly code: string;
  /** What it leaves to the Function to resolve. */
  readonly externals: ReadonlySet<string>;
}

/**
 * What a Function carries of `entry`, a module of the project at `root`: bundled with the app
 * bundle's own options, as a server chunk is with the packages it requires. Where `define` names an
 * identifier, the module has that expression in its place.
 */
export async function bundledApp(
  root: string,
  entry: string,
  define: Readonly<Record<string, string>> = {},
): Promise<BundledApp> {
  const externals = new Map<string, Set<string>>();
  const options = appBundleOptions(
    root,
    entry,
    {
      patch: {
        projectDir: root,
        distDir: path.join(root, '.next'),
        chunks: [],
        instrumentation: undefined,
        wasm: [],
      },
      wasm: new WasmCollector(),
    },
    {
      patches: [],
      stubs: [],
      externals,
      unresolved: new Map(),
      wasm: [],
      embedded: [],
      linked: new Set(),
    },
  );
  await using bundle = await rolldown({
    ...options,
    transform: {
      ...options.transform,
      define: { ...options.transform?.define, ...define },
    },
  });
  const { output } = await bundle.generate({
    format: 'cjs',
    codeSplitting: false,
    banner: FUNCTION_BANNER,
  });
  return { code: output[0].code, externals: new Set(externals.keys()) };
}
