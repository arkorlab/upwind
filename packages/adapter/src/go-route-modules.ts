import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { jsLiteral } from './codegen.ts';
import { type BuildContext, collectEntrypoints } from './collect.ts';
import { prepareGoRuntime } from './go-http/runtime.ts';
import type { GoRouteModule, GoRouteOutput } from './go-route-output.ts';
import { compileGoRoutes } from './go-routes/compiler.ts';
import { adapterRoot } from './native/adapter-root.ts';

/** Put the same compiled module behind each route's lazy app entry. A split Function
 * carries the module once if it owns any of these routes. The adapter output's id is
 * the guest's dispatch key, while its pathname includes the deployment's basePath.
 */
async function buildGoRouteModules(
  routes: readonly GoRouteOutput[],
  ctx: BuildContext,
  bundleDir: string,
): Promise<Map<string, GoRouteModule>> {
  const outDir = path.join(bundleDir, 'work', 'go-routes');
  await mkdir(outDir, { recursive: true });
  const turbopackRoot = ctx.config.turbopack.root ?? '';
  const templates = path.join(await adapterRoot(), 'src');
  const { wasmPath, wasmExecPath } = await compileGoRoutes({
    templates,
    routes: routes.map(({ id, pathname, sourcePage }) => ({ id, pathname, sourcePage })),
    projectDir: ctx.projectDir,
    turbopackRoot: turbopackRoot === '' ? ctx.config.outputFileTracingRoot : turbopackRoot,
    outDir,
  });
  await writeFile(
    path.join(outDir, 'go-runtime.mjs'),
    prepareGoRuntime(await readFile(wasmExecPath, 'utf8')),
  );
  const bridge = path.join(templates, 'go-http', 'bridge.mjs');
  const wasmImport = jsLiteral(`${wasmPath}?module`);
  const entries = new Map<string, GoRouteModule>();
  for (const [index, route] of routes.entries()) {
    const filePath = path.join(outDir, `entry-${index}.mjs`);
    await writeFile(
      filePath,
      [
        "import { Go } from './go-runtime.mjs';",
        `import { serveGoRoute } from ${jsLiteral(bridge)};`,
        `import wasm from ${wasmImport};`,
        'export function handler(request) {',
        `  return serveGoRoute(Go, wasm, ${jsLiteral(route.id)}, request, process.env);`,
        '}',
        '',
      ].join('\n'),
    );
    entries.set(route.pathname, { filePath, wasmPath });
  }
  return entries;
}

/** Resolve Go output modules before the ordinary app/edge collectors read their entrypoints. */
export async function collectWorkerEntrypoints(
  ctx: BuildContext,
  outputs: BuildContext['outputs'],
  outDir: string,
): Promise<ReturnType<typeof collectEntrypoints> & { goRoutes?: true }> {
  const routes = outputs.appRoutes.filter(
    (route): route is GoRouteOutput => route.runtime === 'go',
  );
  if (routes.length === 0) return collectEntrypoints(outputs);
  return {
    ...collectEntrypoints(outputs, await buildGoRouteModules(routes, ctx, outDir)),
    goRoutes: true,
  };
}
