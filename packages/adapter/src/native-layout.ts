import {
  type Entrypoint,
  type Prerender,
  PRIMARY_FUNCTION,
  MAX_APP_FUNCTIONS,
  NATIVE_FUNCTION_BUNDLE_VERSION,
  NATIVE_FUNCTION_SPLIT_BUNDLE_VERSION,
} from '@stayingupwind/core/bundle';

import {
  appFunctionInput,
  buildAppFunction,
  layOutAppFunctions,
  runtimeManifestJson,
  contextForRoutes,
  type AppFunctions,
  type FunctionsContext,
} from './app-functions.ts';
import type { RouteCode } from './collect.ts';
import { AuditError, displayPath } from './dependencies.ts';
import type { SplitBudget } from './function-options.ts';
import { INSTRUMENTATION_NATIVE_OWNER } from './native-addon-entries.ts';
import type { NativeLoad } from './native-loads.ts';
import {
  buildNodeFunction,
  type NodeFunctionBuild,
  type NodeFunctionFiles,
} from './node-function.ts';
import { NATIVE_NEXT_RELEASES } from './node-next-release.ts';
import { everyFunction, placedEntrypoints } from './split.ts';

/**
 * The most pages a Function may have for its proof to be tried, Next.js's own error page among them.
 * The proofs go through the whole runtime again for every page, in up to a minute each, and the
 * more pages there are, the less likely every one of them has a shape they know.
 */
const MAX_PROVED_PAGES = 4;

/** Preserve the existing module and Pages Router units, including shared middleware/error hooks. */
export function nativeRouteOwners(
  routes: readonly RouteCode[],
  loads: readonly NativeLoad[],
  every: ReadonlySet<string>,
): ReadonlySet<string> {
  const ids = new Set(routes.map((route) => route.id));
  const native = new Set(loads.flatMap((load) => load.owners));
  if (
    [...native].some((id) => !ids.has(id) && id !== INSTRUMENTATION_NATIVE_OWNER && !every.has(id))
  ) {
    throw new AuditError('A native capability has an unknown Function owner');
  }
  if ([...native].some((id) => id === INSTRUMENTATION_NATIVE_OWNER || every.has(id))) return ids;
  const files = new Set(
    routes
      .filter((route) => native.has(route.id))
      .flatMap((route) => (route.module === undefined ? [] : [route.module.filePath])),
  );
  const pages = routes.some(
    (route) => native.has(route.id) && (route.kind === 'pages' || route.kind === 'pages-api'),
  );
  for (const route of routes) {
    if (
      (route.module !== undefined && files.has(route.module.filePath)) ||
      (pages &&
        route.module !== undefined &&
        route.edge === undefined &&
        (route.kind === 'pages' || route.kind === 'pages-api'))
    )
      native.add(route.id);
  }
  return native;
}

/**
 * No proof covers the App Router's manifest consumers, nor an API route as Turbopack compiles one: a
 * Node Function holding either carries the whole server output instead of a proved closure of it.
 */
function nodeFunctionFiles(routes: readonly RouteCode[]): NodeFunctionFiles {
  // A page's data is a route of its own, over the page's module.
  const pages = new Set(routes.map((route) => route.module?.filePath));
  return pages.size <= MAX_PROVED_PAGES && routes.every((route) => route.kind === 'pages')
    ? 'proved'
    : 'server';
}

/** A native Function as the build's record keeps it: its routes, what it carries, and why. */
function nativeFunctionRecord(
  name: string,
  routes: ReadonlySet<string>,
  { carries, unproved }: NodeFunctionBuild,
) {
  return { name, routes: [...routes], carries, ...(unproved !== undefined && { unproved }) };
}

/**
 * A Node Function carries Next.js's own files, some of them rewritten, which is done over the
 * reviewed bytes of these releases alone. Said here, before each file is refused for its bytes.
 */
function assertReviewedRelease({ ctx }: FunctionsContext, loads: readonly NativeLoad[]): void {
  const reviewed = NATIVE_NEXT_RELEASES.map((release): string => release.version);
  if (reviewed.includes(ctx.nextVersion)) return;
  const addons = new Set(loads.map((load) => displayPath(ctx.projectDir, load.binary)));
  throw new AuditError(
    `A Function that loads a native Node.js addon (${[...addons].join(', ')}) requires Next.js ${reviewed.join(', ')}; found ${ctx.nextVersion}`,
  );
}

/** A native requirement does not license unrelated audit failures or move cache hits to compute. */
export async function nativeFunctionLayout<
  M extends {
    readonly v: number;
    readonly entrypoints: readonly Entrypoint[];
    readonly prerenders: readonly Prerender[];
  },
>(
  context: FunctionsContext,
  manifest: M,
  options: {
    readonly budget: SplitBudget | undefined;
    readonly loads: readonly NativeLoad[];
    readonly weighOnly: boolean;
  },
): Promise<AppFunctions<M>> {
  if (context.hasGoProxy === true) {
    throw new AuditError(
      'Go Proxy requires Worker app Functions. A native Node Container cannot access the private Go Proxy service binding.',
    );
  }
  assertReviewedRelease(context, options.loads);
  const every = everyFunction(context.ctx.config.basePath, manifest.entrypoints);
  const native = nativeRouteOwners(context.routes, options.loads, every);
  if (manifest.entrypoints.some((entry) => entry.runtime === 'go' && native.has(entry.id))) {
    throw new AuditError(
      'A shared native dependency would move a Go/Wasm entrypoint out of its Worker',
    );
  }
  const workers = context.routes.filter((route) => !native.has(route.id) || every.has(route.id));
  const workerOwns = workers.some((route) => !every.has(route.id));
  if (!workerOwns) {
    if (context.routes.some((route) => route.edge !== undefined))
      throw new AuditError(
        'A shared native dependency would move an Edge-runtime entrypoint out of its Worker',
      );
    const runtimeManifest = { ...manifest, v: NATIVE_FUNCTION_BUNDLE_VERSION };
    const input = await appFunctionInput(
      context,
      runtimeManifestJson(runtimeManifest),
      undefined,
      false,
    );
    const built = await buildNodeFunction(input, options.loads, nodeFunctionFiles(context.routes));
    return {
      runtimeManifest,
      built: [{ name: PRIMARY_FUNCTION, built }],
      plan: { nativeFunctions: [nativeFunctionRecord(PRIMARY_FUNCTION, native, built)] },
    };
  }
  const workerIds = new Set(workers.map((route) => route.id));
  const workerContext = contextForRoutes(context, workerIds);
  const planned = await layOutAppFunctions(workerContext, manifest, options.budget, {
    weighOnly: options.weighOnly,
    reservedFunctions: 1,
  });
  if (planned.built.length + 1 > MAX_APP_FUNCTIONS)
    throw new AuditError('Native Function placement exceeds the app Function limit');
  const name = `app-${planned.built.length + 1}`;
  const placements = new Map(
    planned.runtimeManifest.entrypoints.flatMap((entry) =>
      entry.function === undefined ? [] : [[entry.id, entry.function] as const],
    ),
  );
  for (const id of native) if (!every.has(id)) placements.set(id, name);
  const runtimeManifest = {
    ...manifest,
    v: NATIVE_FUNCTION_SPLIT_BUNDLE_VERSION,
    entrypoints: placedEntrypoints(manifest.entrypoints, placements),
  };
  const json = runtimeManifestJson(runtimeManifest);
  const built: AppFunctions<M>['built'][number][] = [];
  for (const worker of planned.built) {
    const held = new Set(
      workers
        .filter(
          (route) =>
            every.has(route.id) || (placements.get(route.id) ?? PRIMARY_FUNCTION) === worker.name,
        )
        .map((route) => route.id),
    );
    built.push({
      ...worker,
      built: await buildAppFunction(
        context,
        json,
        { name: worker.name, routes: held },
        options.weighOnly,
      ),
    });
  }
  const held = new Set(
    context.routes
      .filter((route) => native.has(route.id) || every.has(route.id))
      .map((route) => route.id),
  );
  if (context.routes.some((route) => held.has(route.id) && route.edge !== undefined))
    throw new AuditError(
      'A native Function would carry an Edge-runtime entrypoint; refusing publication',
    );
  const input = await appFunctionInput(context, json, { name, routes: held }, false);
  const carries = nodeFunctionFiles(context.routes.filter((route) => held.has(route.id)));
  const nativeBuilt = await buildNodeFunction(input, options.loads, carries);
  built.push({ name, built: nativeBuilt });
  return {
    runtimeManifest,
    built,
    plan: {
      ...planned.plan,
      nativeFunctions: [nativeFunctionRecord(name, native, nativeBuilt)],
    },
  };
}
