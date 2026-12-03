import {
  type Entrypoint,
  GO_PROXY_SPLIT_BUNDLE_VERSION,
  ONE_PASS_SPLIT_BUNDLE_VERSION,
  type Prerender,
} from '@stayingupwind/core/bundle';

import {
  type AppFunctions,
  buildAppFunction,
  contextForRoutes,
  type FunctionsContext,
  layOutAppFunctions,
  runtimeManifestJson,
} from './app-functions.ts';
import type { BuiltFunction } from './function.ts';
import type { PlanBudget } from './plan.ts';
import { everyFunction, placedEntrypoints, routesOf } from './split.ts';

/** Only an application with a non-Go user route needs protection from starting the Go Worker. */
export function separateGoRouteIds(
  context: FunctionsContext,
  entries: readonly Entrypoint[],
): ReadonlySet<string> | undefined {
  if (context.isolateGoRoutes !== true || context.goRoutes !== true) return undefined;
  const go = new Set(entries.filter((entry) => entry.runtime === 'go').map((entry) => entry.id));
  const every = everyFunction(context.ctx.config.basePath, entries);
  const globalError = `${context.ctx.config.basePath}/_global-error`;
  const mixed = context.routes.some(
    ({ id }) => !go.has(id) && !every.has(id) && id !== globalError,
  );
  return mixed && go.size > 0 ? go : undefined;
}

/**
 * All the Go entries share one compiled module. Keep it in one Worker while the existing
 * size planner places the JS routes, reserving space for the Go owner as it does a native one.
 */
export async function goFunctionLayout<
  M extends {
    readonly v: number;
    readonly entrypoints: readonly Entrypoint[];
    readonly prerenders: readonly Prerender[];
  },
>(
  context: FunctionsContext,
  manifest: M,
  budget: PlanBudget | undefined,
  options: {
    readonly weighOnly: boolean;
    readonly reservedFunctions?: number | undefined;
    readonly go: ReadonlySet<string>;
  },
): Promise<AppFunctions<M, BuiltFunction>> {
  const { go } = options;
  const js = contextForRoutes(
    context,
    new Set(context.routes.filter(({ id }) => !go.has(id)).map(({ id }) => id)),
  );
  // Most builds need one JS Worker. Give it the finished manifest on the first build.
  const placements = new Map([...go].map((id) => [id, 'app-2']));
  const initial: M = {
    ...manifest,
    v: context.hasGoProxy === true ? GO_PROXY_SPLIT_BUNDLE_VERSION : ONE_PASS_SPLIT_BUNDLE_VERSION,
    entrypoints: placedEntrypoints(manifest.entrypoints, placements),
  };
  const planned = await layOutAppFunctions({ ...js, isolateGoRoutes: false }, initial, budget, {
    ...options,
    reservedFunctions: (options.reservedFunctions ?? 0) + 1,
  });
  const goName = `app-${planned.built.length + 1}`;
  for (const entry of planned.runtimeManifest.entrypoints) {
    if (entry.function !== undefined) placements.set(entry.id, entry.function);
  }
  for (const id of go) placements.set(id, goName);
  const runtimeManifest = {
    ...initial,
    entrypoints: placedEntrypoints(manifest.entrypoints, placements),
  };
  const json = runtimeManifestJson(runtimeManifest);
  const every = everyFunction(context.ctx.config.basePath, manifest.entrypoints);
  const built = [];
  for (const worker of planned.built) {
    if (planned.built.length === 1) {
      built.push(worker);
    } else {
      // The JS split moved the Go owner. Every final manifest must name the same owner.
      const routes = routesOf(worker, context.routes, placements, every);
      built.push({
        name: worker.name,
        built: await buildAppFunction(
          context,
          json,
          { name: worker.name, routes },
          options.weighOnly,
        ),
      });
    }
  }
  built.push({
    name: goName,
    built: await buildAppFunction(
      context,
      json,
      { name: goName, routes: routesOf({ name: goName }, context.routes, placements, every) },
      options.weighOnly,
    ),
  });
  return {
    runtimeManifest,
    built,
    plan: { ...planned.plan, goFunctions: [{ name: goName, routes: [...go] }] },
  };
}
