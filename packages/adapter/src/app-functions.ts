import {
  type Entrypoint,
  isNodeContainerFunction,
  GO_PROXY_SPLIT_BUNDLE_VERSION,
  ONE_PASS_SPLIT_BUNDLE_VERSION,
  packPrerenders,
  type Prerender,
  PRIMARY_FUNCTION,
} from '@stayingupwind/core/bundle';
import type { AdapterOutput } from 'next';

import { appPlan } from './app-plan.ts';
import type { BlobStore } from './blobs.ts';
import type { BuildContext, RouteCode, ShippedBlob } from './collect.ts';
import {
  auditFunctionSize,
  auditModuleNames,
  MAX_FUNCTION_BYTES,
  overLimit,
} from './dependencies.ts';
import type { EdgeInstrumentation } from './edge-instrumentation.ts';
import type { EdgeEntry } from './edge.ts';
import type { BundledCode } from './function-code.ts';
import type { SplitBudget } from './function-options.ts';
import { leastBytes, withCompressedSizes } from './function-size.ts';
import {
  buildFunction,
  type BuildFunctionInput,
  type BuiltFunction,
  type EntryModule,
} from './function.ts';
import type { KeptMaps } from './kept-maps.ts';
import type { TextModule } from './manifests.ts';
import { instrumentationEntryTraces } from './native-addon-entries.ts';
import type { NativeAddonEntryTrace } from './native-addons.ts';
import { nativeFunctionLayout } from './native-layout.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md
import { NativeFunctionRequiredError } from './native-loads.ts';
import { nextClientAssetPrefix } from './node-asset-prefix.ts';
import type { NodeBuiltFunction } from './node-function.ts';
import { type BodiesLeftOut, withinTheLimit } from './page-body-layout.ts';
import type { PatchContext } from './patches/index.ts';
import { appFunctionLimit, type PlannedFunction } from './plan.ts';
import type { PrerenderedEntries } from './prerendered-entries.ts';
import type { RustStatusFiles } from './rust-routes/status-files.ts';
import { sameChunks } from './same-chunks.ts';
import { carriesMaps, type SourceMapsOption } from './source-maps.ts';
import {
  carriesBlob,
  everyFunction,
  manifestsOf,
  placedEntrypoints,
  placementsOf,
  planRecord,
  routesOf,
} from './split.ts';
import { type FilesRead, filesReadBy, withFiles } from './stray-declarations.ts';
import { inlineAssetFiles } from './traced-files.ts';
import { wasmFunctionLayout, separateWasmRoutes } from './wasm-route-layout.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md
import { collectWasm, type WasmChunk } from './wasm.ts';
import { takeFilesOfAnotherCheckout } from './worktree-files.ts';

/**
 * Building a deployment's Functions out of what the build collected: the app Function holding every
 * route, an app Function holding some of them, and the middleware's. (The Workflow SDK's own is
 * built from the same, in `workflow-function.ts`.)
 *
 * One way of building, whichever it is, so that a Function holding every route is built exactly as
 * it was before any could hold fewer: given no set of routes, every input below is the one the
 * build collected, in the order it was collected in.
 */

/** Where the middleware's code goes (`middlewarePlacement`), and what it reaches. */
export interface MiddlewareParts {
  readonly output: AdapterOutput['MIDDLEWARE'] | undefined;
  readonly node: readonly EntryModule[];
  readonly edge: readonly EdgeEntry[];
  readonly chunks: readonly string[];
  readonly wasm: readonly string[];
}

/** Only the middleware graph actually carried by this Function can have it load a native addon. */
function middlewareEntryTraces(middleware: MiddlewareParts): NativeAddonEntryTrace[] {
  const { output } = middleware;
  if (output === undefined) return [];
  const entries = output.runtime === 'edge' ? middleware.edge : middleware.node;
  return entries.map(({ id }) => ({ id, assets: output.assets }));
}

/** The instrumentation hook and what it reaches (`instrumentationOf`): every Function runs it. */
export interface HookParts {
  readonly file: string | undefined;
  readonly chunks: readonly string[];
  readonly wasm: readonly string[];
  readonly assets: Readonly<Record<string, string>>;
}

/** Everything a Function of this build is built from, whichever routes it holds. */
export interface FunctionsContext {
  readonly bundler?: PatchContext['bundler'];
  /** The app delegates to the deployment's Go Proxy through a Worker service binding. */
  readonly hasGoProxy?: boolean | undefined;
  /** All app Functions route by the deployment's manifest, including handoffs to Go owners. */
  readonly goRoutes?: boolean | undefined;
  /** The deployment has Python Functions, which the first app Function forwards to. */
  readonly pythonRoutes?: boolean | undefined;
  /** The host can route this deployment between separate JavaScript, Go and Rust Workers. */
  readonly isolateWasmRoutes?: boolean | undefined;
  readonly rustStatusFiles?: RustStatusFiles | undefined;
  readonly ctx: BuildContext;
  readonly outDir: string;
  readonly blobs: BlobStore;
  readonly cacheHostModule: string | undefined;
  readonly requireBundleBlobReader?: boolean | undefined;
  readonly sourceMaps: SourceMapsOption;
  /** The maps that came through the build's `runAfterProductionCompile` (`kept-maps.ts`). */
  readonly keptMaps: KeptMaps | undefined;
  /** What Next.js's route modules read: all of it in a Function holding every route (`manifestsOf`). */
  readonly manifests: readonly TextModule[];
  readonly hook: HookParts;
  readonly edgeInstrumentation?: EdgeInstrumentation | undefined;
  /** The module the cache handlers the app configured are loaded from (`writeCacheHandlers`). */
  readonly cacheHandlers: string | undefined;
  readonly middleware: MiddlewareParts;
  /** What `collectEntrypoints` collected: the merged lists, and each route's own. */
  readonly modules: readonly EntryModule[];
  readonly chunks: readonly string[];
  readonly wasm: readonly string[];
  readonly edgeEntries: readonly EdgeEntry[];
  readonly routes: readonly RouteCode[];
  /** The routes whose every page was made as the application was built (`prerenderedEntries`). */
  readonly prerendered?: PrerenderedEntries | undefined;
  /** Whether the host runs Node Containers (`FunctionRoutingOptions`). */
  readonly nodeContainers?: boolean | undefined;
  /** The prerendered bodies the Function carries, then the files it answers itself (`travelsWithFunction`). */
  readonly shipped: readonly ShippedBlob[];
  /**
   * The least of the prerendered bodies the app Functions may carry instead where the host leaves
   * page bodies out only of a build past the size limit (`when: 'over-limit'`), collected only once a
   * layout is past it (`withinTheLimit`). Neither the middleware's Function nor the Workflow SDK's
   * carries a prerendered body, so only the app Functions are ever laid out again.
   */
  readonly shippedOverLimit?: (() => Promise<readonly ShippedBlob[]>) | undefined;
  /**
   * The size that limit is, where the host takes less than the platform does (`hostLimit`): what a
   * Function is past for bodies to be left out of it, or for its routes to be split.
   */
  readonly limitBytes?: number | undefined;
  /** What keeps the routes in one Function on a host that would split them, for its size's error. */
  readonly unsplit?: string | undefined;
  readonly staticBlobs: readonly { readonly sha256: string; readonly bytes: Uint8Array }[];
  /** What the entries read through `node:fs`, for the Function holding every route and the middleware's. */
  readonly files: { readonly app: FilesRead; readonly middleware: FilesRead };
  /** Whether the build carries the Workflow SDK, which every one of its Functions is told. */
  readonly workflowSdk: boolean;
  /**
   * Whether the build has a Pages Router route, which is what signs preview data into a cookie: a
   * request to any of its Functions may then carry some to verify (`StubOptions.previewData`). Asked
   * of the build rather than of a Function, since the cookie one Function sets is sent to all.
   */
  readonly previewData: boolean;
  /** The code of the app Functions bundled so far, for those built again (`appFunctionsOf`). */
  readonly bundled?: BundledCode | undefined;
}

/**
 * Each Function's chunk table names only what its entries can reach: the table is what Rolldown
 * bundles, so the middleware Function stays small and an app Function carries no other's routes.
 * A chunk whose code another chunk of the table has is loaded from that one's file, so the code is
 * bundled once (`same-chunks.ts`).
 */
export async function patchFor(
  context: FunctionsContext,
  own: readonly string[],
  wasm: readonly WasmChunk[],
): Promise<PatchContext> {
  const table = new Set(own);
  for (const chunk of context.hook.chunks) {
    table.add(chunk);
  }
  const chunks = [...table];
  return {
    projectDir: context.ctx.projectDir,
    distDir: context.ctx.distDir,
    bundler: context.bundler,
    chunks,
    copies: await sameChunks(chunks, {
      carried: carriesMaps(context.sourceMaps),
      kept: context.keptMaps,
      ...(context.sourceMaps === 'project' && {
        project: {
          projectDir: context.ctx.projectDir,
          distDir: context.ctx.distDir,
          outDir: context.outDir,
        },
      }),
    }),
    instrumentation: context.hook.file,
    cacheHandlers: context.cacheHandlers,
    wasm,
  };
}

/** One app Function of a split: its name, and the routes it holds (`routesOf`). */
export interface HeldRoutes {
  readonly name: string;
  readonly routes: ReadonlySet<string>;
}

/** The runtime a route's code is built for, as `filesReadBy` asks it. */
function runtimeOf(route: RouteCode): 'edge' | 'nodejs' {
  return route.edge === undefined ? 'nodejs' : 'edge';
}

/**
 * Each blob once, the first of a digest kept: a file the Function answers itself can be a
 * prerendered body byte for byte, and one module name cannot be uploaded twice.
 */
function distinct<B extends { readonly sha256: string }>(blobs: readonly B[]): B[] {
  const seen = new Set<string>();
  const once: B[] = [];
  for (const blob of blobs) {
    if (!seen.has(blob.sha256)) {
      seen.add(blob.sha256);
      once.push(blob);
    }
  }
  return once;
}

/** What an app Function holding `held` — or every route — is made of. */
export function partsOf(
  context: FunctionsContext,
  held: HeldRoutes | undefined,
): {
  routes: readonly RouteCode[];
  modules: readonly EntryModule[];
  edge: readonly EdgeEntry[];
  chunks: readonly string[];
  wasm: readonly string[];
  blobs: readonly { readonly sha256: string; readonly bytes: Uint8Array }[];
  files: FilesRead;
  manifests: readonly TextModule[];
} {
  if (held === undefined) {
    return {
      routes: context.routes,
      modules: context.modules,
      edge: context.edgeEntries,
      chunks: context.chunks,
      wasm: context.wasm,
      blobs: distinct([...context.shipped, ...context.staticBlobs]),
      files: context.files.app,
      manifests: context.manifests,
    };
  }
  const own = context.routes.filter((route) => held.routes.has(route.id));
  const known = new Set(context.routes.map((route) => route.id));
  const { output } = context.middleware;
  // What every Function holds besides its routes, whose traces name what it reads as theirs do.
  const base = [...(output === undefined ? [] : [output]), { assets: context.hook.assets }];
  return {
    routes: own,
    modules: own.flatMap((route) => (route.module === undefined ? [] : [route.module])),
    edge: own.flatMap((route) => (route.edge === undefined ? [] : [route.edge])),
    chunks: [...new Set(own.flatMap((route) => route.chunks))],
    wasm: [...new Set(own.flatMap((route) => route.wasm))],
    blobs: distinct([
      ...context.shipped.filter((blob) => carriesBlob(blob, held.routes, known)),
      ...context.staticBlobs,
    ]),
    files: filesReadBy(
      [...own.map((route) => ({ runtime: runtimeOf(route), assets: route.assets })), ...base],
      context.ctx,
    ),
    manifests: manifestsOf(context.manifests, [...own, ...base], [...context.routes, ...base]),
  };
}

/** The inputs left to the ordinary Worker planner after another backend takes its routes. */
export function contextForRoutes(
  context: FunctionsContext,
  ids: ReadonlySet<string>,
): FunctionsContext {
  const parts = partsOf(context, { name: PRIMARY_FUNCTION, routes: ids });
  const known = new Set(context.routes.map((route) => route.id));
  return {
    ...context,
    routes: parts.routes,
    modules: parts.modules,
    chunks: parts.chunks,
    wasm: parts.wasm,
    edgeEntries: parts.edge,
    files: { ...context.files, app: parts.files },
    manifests: parts.manifests,
    shipped: context.shipped.filter((blob) => carriesBlob(blob, ids, known)),
  };
}

/**
 * An app Function: every route's, or — for a build that split its routes — the ones `held` names,
 * with the middleware's code, which every app Function carries to run whenever the edge did not.
 */
export async function appFunctionInput(
  context: FunctionsContext,
  runtimeManifest: string,
  held: HeldRoutes | undefined,
  deferSizeAudit: boolean,
): Promise<BuildFunctionInput> {
  const { ctx, middleware, hook } = context;
  const parts = partsOf(context, held);
  const edgeEntries = [...parts.edge, ...middleware.edge];
  const wasm = await collectWasm(
    ctx.distDir,
    [...parts.wasm, ...middleware.wasm, ...hook.wasm],
    edgeEntries,
  );
  return {
    kind: 'app',
    goRoutes: context.goRoutes,
    pythonRoutes: context.pythonRoutes,
    rustStatusFiles: context.rustStatusFiles,
    goProxy: context.hasGoProxy,
    ...(held !== undefined && held.name !== PRIMARY_FUNCTION && { name: held.name }),
    projectDir: ctx.projectDir,
    repoRoot: ctx.repoRoot,
    clientAssetPrefix: nextClientAssetPrefix(ctx.config),
    outDir: context.outDir,
    patch: await patchFor(context, [...parts.chunks, ...middleware.chunks], wasm.chunks),
    entries: [...parts.modules, ...middleware.node],
    entryTraces: [
      ...parts.routes,
      ...middlewareEntryTraces(middleware),
      ...(await instrumentationEntryTraces(hook, ctx.distDir)),
    ],
    prerendered: context.prerendered,
    nodeContainers: context.nodeContainers,
    edgeEntries,
    edgeInstrumentation: context.edgeInstrumentation,
    wasm: wasm.collector,
    manifests: parts.manifests,
    runtimeManifest,
    cacheHostModule: context.cacheHostModule,
    requireBundleBlobReader: context.requireBundleBlobReader,
    ...(carriesMaps(context.sourceMaps) && {
      sourceMaps: context.sourceMaps,
      keptMaps: context.keptMaps,
    }),
    blobs: parts.blobs,
    ...withFiles(parts.files, inlineAssetFiles(edgeEntries, ctx.projectDir, ctx.distDir)),
    blobStore: context.blobs,
    deferSizeAudit,
    workflowSdk: context.workflowSdk,
    previewData: context.previewData,
    bundled: context.bundled,
  };
}

export async function buildAppFunction(
  context: FunctionsContext,
  runtimeManifest: string,
  held: HeldRoutes | undefined,
  deferSizeAudit: boolean,
): Promise<BuiltFunction> {
  return buildFunction(await appFunctionInput(context, runtimeManifest, held, deferSizeAudit));
}

/**
 * The middleware's own Function, when the project has a middleware: what its path reads and nothing
 * more — `runtimeManifest` is the trimmed one (`middlewareManifest`), there is no build manifest,
 * which only a route module reads, and no cache, which nothing on that path reads or writes; the
 * cache handlers are installed in the app Functions alone.
 */
export async function buildMiddlewareFunction(
  context: FunctionsContext,
  runtimeManifest: string,
  middleware = context.middleware,
  name?: 'goProxy',
): Promise<BuiltFunction | undefined> {
  const { ctx, hook } = context;
  if (middleware.output === undefined) {
    return undefined;
  }
  const wasm = await collectWasm(ctx.distDir, [...middleware.wasm, ...hook.wasm], middleware.edge);
  return buildFunction({
    kind: 'middleware',
    name,
    goProxy: context.hasGoProxy,
    projectDir: ctx.projectDir,
    repoRoot: ctx.repoRoot,
    clientAssetPrefix: nextClientAssetPrefix(ctx.config),
    outDir: context.outDir,
    patch: await patchFor(context, middleware.chunks, wasm.chunks),
    entries: middleware.node,
    entryTraces: [
      ...middlewareEntryTraces(middleware),
      ...(await instrumentationEntryTraces(hook, ctx.distDir)),
    ],
    edgeEntries: middleware.edge,
    edgeInstrumentation: context.edgeInstrumentation,
    wasm: wasm.collector,
    manifests: [],
    runtimeManifest,
    cacheHostModule: undefined,
    // Its own maps all the same: a middleware frame is only resolvable where they were built.
    ...(carriesMaps(context.sourceMaps) && {
      sourceMaps: context.sourceMaps,
      keptMaps: context.keptMaps,
    }),
    blobs: [],
    ...withFiles(
      context.files.middleware,
      inlineAssetFiles(middleware.edge, ctx.projectDir, ctx.distDir),
    ),
    blobStore: context.blobs,
    workflowSdk: context.workflowSdk,
    previewData: context.previewData,
  });
}

/** The app Functions a build made, by name, the first (`app`) first. */
export interface AppFunctions<
  M,
  B extends BuiltFunction | NodeBuiltFunction = BuiltFunction | NodeBuiltFunction,
> {
  /** What every Function's `runtime.json` holds: the build's, with each route placed where split. */
  readonly runtimeManifest: M;
  readonly built: readonly {
    readonly name: string;
    readonly built: B;
    /** What it holds, of one past the limit that no plan makes smaller (`AppPlan.holds`). */
    readonly holds?: string | undefined;
  }[];
  /** The plan, as the build's record keeps it, when the routes were split. */
  readonly plan: Record<string, unknown> | undefined;
  /**
   * The page bodies left out of them because, with every body in, a Function was past the size
   * limit (`withinTheLimit`). The Functions of the layout not uploaded are then blobs nothing names,
   * the second one's where it is the first that is kept and none was left out.
   */
  readonly bodiesLeftOut?: BodiesLeftOut | undefined;
}

/**
 * The `runtime.json` of a Function that carries the deployment's prerenders, as it is written: the
 * manifest with its prerenders packed (`packPrerenders`), which is how the runtime reads them.
 */
export function runtimeManifestJson(
  manifest: Readonly<Record<string, unknown>> & { readonly prerenders: readonly Prerender[] },
): string {
  return JSON.stringify({ ...manifest, prerenders: packPrerenders(manifest.prerenders) });
}

/**
 * The application's app Functions. Split-capable hosts isolate Go and Rust in mixed deployments. The
 * ordinary Worker routes are built together and weighed against the host's optional size budgets;
 * above budget the planner uses those measurements to build a Worker for each group of routes. For a
 * project that did not ask, on a host that splits only what it could not run otherwise
 * (`SplitBudget.onlyOverLimit`), what they are weighed against is the limit.
 *
 * And laid out again, the same way, with as many of the largest page bodies left out as it takes,
 * where the host left that to the limit and a Function of the first layout is past it
 * (`withinTheLimit`). A split that brings every Function under the limit is not past it: the bodies
 * stay where they are.
 */
export async function appFunctionsOf<
  M extends {
    readonly v: number;
    readonly entrypoints: readonly Entrypoint[];
    readonly prerenders: readonly Prerender[];
  },
>(
  context: FunctionsContext,
  runtimeManifest: M,
  budget: SplitBudget | undefined,
): Promise<AppFunctions<M>> {
  // Before the first Function of the build looks for what an earlier build compiled.
  takeFilesOfAnotherCheckout(context.ctx);
  const known = new Set(context.routes.map((route) => route.id));
  const bundled: BundledCode = new Map();
  const functions = await withinTheLimit<AppFunctions<M>>(context, {
    layOut: async (layout, weighOnly) => {
      const selected = { ...context, ...layout, bundled };
      try {
        return await layOutAppFunctions(selected, runtimeManifest, budget, { weighOnly });
      } catch (error) {
        if (!(error instanceof NativeFunctionRequiredError)) throw error;
        return nativeFunctionLayout(selected, runtimeManifest, {
          budget,
          loads: error.loads,
          weighOnly,
        });
      }
    },
    carries: (laidOut, name, blob) => carriesBlob(blob, heldBy(context, laidOut, name), known),
    replans: budget !== undefined,
  });
  // Each Worker of the layout uploaded, whichever pass weighed it: one workerd can mount. Checked
  // once the layout is chosen, not as it is chosen: a layout with bodies left out that puts a
  // linked subpath and a deeper one of its own in one Worker is refused, though the first layout
  // kept them apart. That layout was chosen before as well, and failed every request instead.
  for (const { name, built } of functions.built) {
    if (!isNodeContainerFunction(built.spec)) auditModuleNames(name, built.spec.modules);
  }
  return { ...functions, built: await withCompressedSizes(context, functions.built) };
}

/**
 * The routes the Function by that name holds in a layout, read off where its manifest places each:
 * every route, in a layout of one.
 */
function heldBy<M extends { readonly entrypoints: readonly Entrypoint[] }>(
  context: FunctionsContext,
  { runtimeManifest: { entrypoints } }: AppFunctions<M>,
  name: string,
): ReadonlySet<string> {
  const placements = new Map(
    entrypoints.flatMap((entry) =>
      entry.function === undefined ? [] : [[entry.id, entry.function] as const],
    ),
  );
  const every = everyFunction(context.ctx.config.basePath, entrypoints);
  return routesOf({ name }, context.routes, placements, every);
}

/**
 * One layout of the app Functions (`appFunctionsOf`). `weighOnly` leaves every size to the caller,
 * as `deferSizeAudit` leaves the one Function's to the plan: what is past the limit is then a reason
 * to lay them out again rather than a failure, and what is finally uploaded is held to the limit.
 */
export async function layOutAppFunctions<
  M extends {
    readonly v: number;
    readonly entrypoints: readonly Entrypoint[];
    readonly prerenders: readonly Prerender[];
  },
>(
  context: FunctionsContext,
  runtimeManifest: M,
  budget: SplitBudget | undefined,
  options: {
    readonly weighOnly: boolean;
    readonly reservedFunctions?: number | undefined;
  },
): Promise<AppFunctions<M, BuiltFunction>> {
  appFunctionLimit(options.reservedFunctions);
  const groups = separateWasmRoutes(context, runtimeManifest.entrypoints);
  if (groups.length > 0)
    return wasmFunctionLayout(context, runtimeManifest, budget, { ...options, groups });
  const whole = runtimeManifestJson(runtimeManifest);
  const single = await buildAppFunction(context, whole, undefined, true);
  const every = everyFunction(context.ctx.config.basePath, runtimeManifest.entrypoints);
  // Without a single file of its packages, nor a page body that may still be left out of it: past the
  // limit even so.
  const weigh = async ({ name, ids }: Pick<PlannedFunction, 'name' | 'ids'>): Promise<number> => {
    const shipped = (await context.shippedOverLimit?.()) ?? context.shipped;
    const routes = new Set(every);
    for (const id of ids) routes.add(id);
    const lightest = { ...context, shipped };
    return leastBytes(await buildAppFunction(lightest, whole, { name, routes }, true));
  };
  const { functions: plan, holds } = await appPlan(context, {
    single,
    every,
    budget,
    reservedFunctions: options.reservedFunctions,
    // A layout weighed with no lighter one to try after it stands against one that can be uploaded.
    weigh: options.weighOnly && context.shippedOverLimit === undefined ? undefined : weigh,
    // Where there was a lighter one to try, this same layout was weighed before (`withinTheLimit`).
    said: !options.weighOnly && context.shippedOverLimit !== undefined,
  });
  // Held to the limit here rather than as it is made, by what knows which routes are in it and why:
  // that is what there is to act on where no layout makes it smaller. One that only the files of its
  // packages put past it is made again, without as many of those as it takes (`withRoom`).
  const settled = async (
    json: string,
    held: HeldRoutes | undefined,
    built: BuiltFunction,
  ): Promise<AppFunctions<M, BuiltFunction>['built'][number]> => {
    const name = held?.name ?? PRIMARY_FUNCTION;
    const { dependencies, spec } = built;
    const { size } = dependencies;
    const said = overLimit(size, context.limitBytes) === undefined ? undefined : holds?.(name);
    if (options.weighOnly || overLimit(size) === undefined) {
      return { name, built, ...(said !== undefined && { holds: said }) };
    }
    if (leastBytes(built) > MAX_FUNCTION_BYTES) {
      const contents = dependencies;
      auditFunctionSize(name, { modules: spec.modules, size, contents, holds: said });
    }
    return { name, built: await buildAppFunction(context, json, held, false) };
  };
  if (budget === undefined || plan.length < 2) {
    const built = [await settled(whole, undefined, single)];
    return { runtimeManifest, plan: undefined, built };
  }
  const placements = placementsOf(plan);
  const split: M = {
    ...runtimeManifest,
    v: context.hasGoProxy === true ? GO_PROXY_SPLIT_BUNDLE_VERSION : ONE_PASS_SPLIT_BUNDLE_VERSION,
    entrypoints: placedEntrypoints(runtimeManifest.entrypoints, placements),
  };
  const json = runtimeManifestJson(split);
  const built: AppFunctions<M, BuiltFunction>['built'][number][] = [];
  for (const planned of plan) {
    const routes = routesOf(planned, context.routes, placements, every);
    const held = { name: planned.name, routes };
    built.push(await settled(json, held, await buildAppFunction(context, json, held, true)));
  }
  return { runtimeManifest: split, built, plan: planRecord(plan, budget, single) };
}
