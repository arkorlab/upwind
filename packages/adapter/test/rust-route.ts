import { cp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Handler = (request: Request, params: Record<string, string>) => Response | Promise<Response>;

/** The handlers a build imports from a compiled Rust route, by method, for Node.js to run. */
export async function rustRoute(compiled: {
  modulePath: string;
  wasmPath: string;
}): Promise<Record<string, Handler>> {
  const generation = path.dirname(compiled.modulePath);
  const copy = path.join(`${path.dirname(generation)}-for-node`, path.basename(generation));
  await cp(generation, copy, { recursive: true });
  // A bundler reads the `?module` this imports as the compiled module itself, and Node.js does not.
  await writeFile(
    path.join(copy, 'turbopack-wasm.mjs'),
    [
      "import { readFileSync } from 'node:fs';",
      `export default new WebAssembly.Module(readFileSync(${JSON.stringify(compiled.wasmPath)}));`,
    ].join('\n'),
  );
  const route = path.join(copy, path.basename(compiled.modulePath));
  return (await import(pathToFileURL(route).href)) as Record<string, Handler>;
}
