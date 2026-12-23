import type { AdapterOutput } from 'next';

/** Next.js 16.5 adds native Go outputs to the Adapter API used by earlier releases. */
export type GoRouteOutput = Omit<AdapterOutput['APP_ROUTE'], 'runtime'> & { runtime: 'go' };
export type RouteOutput =
  | AdapterOutput['APP_PAGE']
  | AdapterOutput['APP_ROUTE']
  | GoRouteOutput
  | AdapterOutput['PAGES']
  | AdapterOutput['PAGES_API'];

export interface GoRouteModule {
  readonly filePath: string;
  readonly wasmPath: string;
}

/** Native Go traces describe the ELF executable. Route collection and Function splitting must
 * both see the generated JS entry and the Wasm module it actually imports. */
export function workerRouteOutput(
  output: RouteOutput,
  goModules: ReadonlyMap<string, GoRouteModule> | undefined,
): RouteOutput {
  if (output.runtime !== 'go') return output;
  const compiled = goModules?.get(output.pathname);
  if (compiled === undefined) {
    throw new Error(`@stayingupwind/adapter: no compiled Go/Wasm handler for ${output.pathname}`);
  }
  return { ...output, filePath: compiled.filePath, assets: { 'routes.wasm': compiled.wasmPath } };
}
