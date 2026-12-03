import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { jsLiteral } from './codegen.ts';
import { type BuildContext, collectEntrypoints } from './collect.ts';
import { prepareGoRuntime } from './go-http/runtime.ts';
import type { GoRouteModule, GoRouteOutput } from './go-route-output.ts';
import {
  compileGoRoutes,
  type GoConditionNames,
  type GoRouteSource,
} from './go-routes/compiler.ts';
import { adapterRoot } from './native/adapter-root.ts';
import { readRustSourcePages, RUST_ROUTE_EXTENSION } from './rust-routes/entries.ts';
import { withWebpackRustAssets } from './rust-routes/webpack-assets.ts';

interface GoInputs {
  readonly routes: readonly GoRouteSource[];
  readonly proxy?: GoRouteSource;
  readonly guard?: GoConditionNames;
}

function entrySource(
  id: string,
  templates: string,
  wasmPath: string,
  guard: GoConditionNames | undefined,
): string {
  const checked =
    guard !== undefined && (guard.conditionHeaders.length > 0 || guard.conditionCookies.length > 0);
  const wasmImport = jsLiteral(`${wasmPath}?module`);
  return [
    "import { Go } from './go-runtime.mjs';",
    `import { serveGoRoute } from ${jsLiteral(path.join(templates, 'go-http', 'bridge.mjs'))};`,
    `import wasm from ${wasmImport};`,
    ...(checked
      ? [
          `import { goProxyConditionHeadersValid } from ${jsLiteral(path.join(templates, 'go-proxy', 'condition-headers.mjs'))};`,
        ]
      : []),
    'export function handler(request) {',
    ...(checked
      ? [
          `  if (!goProxyConditionHeadersValid(request.headers, ${jsLiteral(guard.conditionHeaders)}, ${jsLiteral(guard.conditionCookies)})) return new Response("Bad Request", { status: 400 });`,
        ]
      : []),
    `  return serveGoRoute(Go, wasm, ${jsLiteral(id)}, request, process.env);`,
    '}',
    '',
  ].join('\n');
}

/** Each route's lazy app entry shares routes.wasm. A proxy has its own module and may
 * belong to another Function, or be the only Go output in the project. */
async function buildGoModules(inputs: GoInputs, ctx: BuildContext, bundleDir: string) {
  const { routes, proxy, guard } = inputs;
  const outDir = path.join(bundleDir, 'work', proxy === undefined ? 'go-routes' : 'go-proxy');
  await mkdir(outDir, { recursive: true });
  const turbopackRoot = ctx.config.turbopack.root ?? '';
  const templates = path.join(await adapterRoot(), 'src');
  const { wasmPath, wasmExecPath, conditionHeaders, conditionCookies } = await compileGoRoutes({
    templates,
    routes,
    ...(guard !== undefined && { guard }),
    ...(proxy !== undefined && {
      proxy: {
        sourcePage: proxy.sourcePage,
        basePath: ctx.config.basePath,
        skipProxyUrlNormalize: ctx.config.skipProxyUrlNormalize,
      },
    }),
    projectDir: ctx.projectDir,
    turbopackRoot: turbopackRoot === '' ? ctx.config.outputFileTracingRoot : turbopackRoot,
    outDir,
  });
  const runtime = prepareGoRuntime(await readFile(wasmExecPath, 'utf8'));
  await writeFile(path.join(outDir, 'go-runtime.mjs'), runtime);
  const entries = new Map<string, GoRouteModule>();
  const outputs = proxy === undefined ? routes : [proxy];
  for (const [index, route] of outputs.entries()) {
    const filePath = path.join(outDir, `entry-${index}.mjs`);
    await writeFile(filePath, entrySource(route.id, templates, wasmPath, guard));
    entries.set(route.pathname, { filePath, wasmPath });
  }
  return { entries, conditionHeaders, conditionCookies };
}

type GoProxyModule = GoConditionNames & GoRouteModule;

/** Resolve Go outputs before the ordinary collectors consume the native executable paths. */
export async function collectWorkerEntrypoints(
  ctx: BuildContext,
  outputs: BuildContext['outputs'],
  outDir: string,
  bundler?: 'webpack' | 'turbopack',
): Promise<ReturnType<typeof collectEntrypoints> & { goRoutes?: true; goProxy?: GoProxyModule }> {
  const middleware = outputs.middleware;
  let goProxy: GoProxyModule | undefined;
  if (middleware?.runtime === 'go') {
    if (!['16.5.0', '16.5.0-rc.5', '16.5.0-rc.6'].includes(ctx.nextVersion)) {
      throw new Error(
        `@stayingupwind/adapter: Go Proxy requires Next.js 16.5.0, 16.5.0-rc.6, or 16.5.0-rc.5; found ${ctx.nextVersion}`,
      );
    }
    const built = await buildGoModules({ routes: [], proxy: middleware }, ctx, outDir);
    const compiled = built.entries.get(middleware.pathname);
    if (compiled === undefined) throw new Error('Missing compiled Go proxy');
    goProxy = {
      ...compiled,
      conditionHeaders: built.conditionHeaders,
      conditionCookies: built.conditionCookies,
    };
  }
  const routes = outputs.appRoutes.filter(
    (route): route is GoRouteOutput => route.runtime === 'go',
  );
  // Only a build that registered the compound extension could have routed a Rust wrapper.
  const rust = ctx.config.pageExtensions.includes(RUST_ROUTE_EXTENSION)
    ? await readRustSourcePages(ctx.projectDir, ctx.distDir, ctx.config.pageExtensions)
    : new Set<string>();
  const app =
    routes.length === 0
      ? undefined
      : await buildGoModules(
          { routes, ...(goProxy !== undefined && { guard: goProxy }) },
          ctx,
          outDir,
        );
  const collected = collectEntrypoints(outputs, app?.entries, rust);
  return {
    ...(bundler === 'webpack' && rust.size > 0
      ? withWebpackRustAssets(collected, ctx.distDir)
      : collected),
    ...(app !== undefined && { goRoutes: true }),
    ...(goProxy !== undefined && { goProxy }),
  };
}
