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
} from './app-functions.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md
import type { SplitBudget } from './function-options.ts';
import type { BuiltFunction } from './function.ts';
import { everyFunction, placedEntrypoints, routesOf } from './split.ts';

interface WasmRouteGroup {
  readonly language: 'go' | 'rust';
  readonly ids: ReadonlySet<string>;
}

/** Give each language one owner, leaving the primary Worker to any JavaScript user routes. */
export function separateWasmRoutes(
  context: FunctionsContext,
  entries: readonly Entrypoint[],
): WasmRouteGroup[] {
  if (context.isolateWasmRoutes !== true) return [];
  const owned = new Set(context.routes.map(({ id }) => id));
  const go = new Set<string>();
  const rust = new Set<string>();
  for (const entry of entries) {
    if (!owned.has(entry.id)) continue;
    if (entry.runtime === 'go') go.add(entry.id);
    if (entry.sourceLanguage === 'rust') rust.add(entry.id);
  }
  const groups: WasmRouteGroup[] = [];
  if (go.size > 0) groups.push({ language: 'go', ids: go });
  if (rust.size > 0) groups.push({ language: 'rust', ids: rust });
  if (groups.length === 0) return groups;
  const every = everyFunction(context.ctx.config.basePath, entries);
  const globalError = `${context.ctx.config.basePath}/_global-error`;
  const hasJavaScript = context.routes.some(
    ({ id }) => !go.has(id) && !rust.has(id) && !every.has(id) && id !== globalError,
  );
  // Without a JavaScript user route one of the languages can use the primary Worker.
  return hasJavaScript ? groups : groups.slice(1);
}

/** Reserve Worker slots for the Wasm owners while the ordinary size planner places the rest. */
export async function wasmFunctionLayout<
  M extends {
    readonly v: number;
    readonly entrypoints: readonly Entrypoint[];
    readonly prerenders: readonly Prerender[];
  },
>(
  context: FunctionsContext,
  manifest: M,
  budget: SplitBudget | undefined,
  options: {
    readonly weighOnly: boolean;
    readonly reservedFunctions?: number | undefined;
    readonly groups: readonly WasmRouteGroup[];
  },
): Promise<AppFunctions<M, BuiltFunction>> {
  const { groups } = options;
  const placements = new Map<string, string>();
  const placeGroups = (primaryCount: number) => {
    return groups.map(({ language, ids }, index) => {
      const name = `app-${primaryCount + index + 1}`;
      for (const id of ids) placements.set(id, name);
      return { language, name, routes: [...ids] };
    });
  };
  // Most builds keep the primary routes in one Worker. Give it the finished manifest up front.
  placeGroups(1);
  const primary = contextForRoutes(
    context,
    new Set(context.routes.filter(({ id }) => !placements.has(id)).map(({ id }) => id)),
  );
  const initial: M = {
    ...manifest,
    v: context.hasGoProxy === true ? GO_PROXY_SPLIT_BUNDLE_VERSION : ONE_PASS_SPLIT_BUNDLE_VERSION,
    entrypoints: placedEntrypoints(manifest.entrypoints, placements),
  };
  const planned = await layOutAppFunctions(
    { ...primary, isolateWasmRoutes: false },
    initial,
    budget,
    {
      ...options,
      reservedFunctions: (options.reservedFunctions ?? 0) + groups.length,
    },
  );
  for (const entry of planned.runtimeManifest.entrypoints) {
    if (entry.function !== undefined) placements.set(entry.id, entry.function);
  }
  const owners = placeGroups(planned.built.length);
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
      // The primary split moved the Wasm owners. Every final manifest must name the same owner.
      const routes = routesOf(worker, context.routes, placements, every);
      built.push({
        ...worker,
        built: await buildAppFunction(
          context,
          json,
          { name: worker.name, routes },
          options.weighOnly,
        ),
      });
    }
  }
  const plan = { ...planned.plan };
  for (const { name, language, routes } of owners) {
    built.push({
      name,
      built: await buildAppFunction(
        context,
        json,
        { name, routes: routesOf({ name }, context.routes, placements, every) },
        options.weighOnly,
      ),
    });
    plan[`${language}Functions`] = [{ name, routes }];
  }
  return { runtimeManifest, built, plan };
}
