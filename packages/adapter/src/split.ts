import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  type Entrypoint,
  type FunctionModuleType,
  PRIMARY_FUNCTION,
} from '@stayingupwind/core/bundle';

import type { RouteCode, ShippedBlob } from './collect.ts';
import type { EdgeEntry } from './edge.ts';
import type { SplitBudget } from './function-options.ts';
import { moduleSizes } from './function-size.ts';
import type { BuiltFunction } from './function.ts';
import { linkedImportsIn, linkedModuleName } from './linked-externals.ts';
import type { TextModule } from './manifests.ts';
import type { RequiredPackages } from './package-closure.ts';
import { isNamed, packagesNamed } from './package-files.ts';
import {
  type PlanBudget,
  type PlanItem,
  type PlannedFunction,
  planFunctions,
  type PlanUnit,
} from './plan.ts';
import { codeModules } from './source-maps.ts';
import { type Build, filesReadBy } from './stray-declarations.ts';
import { ownFiles, reachedFiles } from './swept-traces.ts';
import { inlineAssetFiles } from './traced-files.ts';

/**
 * Splitting an application's routes across app Functions: what the Functions of a plan are weighed
 * by, and what each is given. (When a build is split, and on what budgets, is `function-options.ts`.)
 *
 * The application is first built as one Function, exactly as it would be otherwise, and weighed. The
 * routes of one that is too large are planned into few Functions within the budgets (`plan.ts`),
 * weighed with what that one build measured, and each Function is built with its own routes and what
 * every Function needs.
 */

const KIB = 1024;
const MIB = KIB * KIB;

/** The module types a Function compiles when it starts. */
const CODE: ReadonlySet<FunctionModuleType> = new Set(['commonjs', 'esm', 'wasm']);

/** What a built Function weighs, and how much of that is code. */
export function weighs(built: BuiltFunction): {
  readonly bytes: number;
  readonly codeBytes: number;
} {
  let bytes = 0;
  let codeBytes = 0;
  for (const module of built.spec.modules) {
    bytes += module.blob.byteLength;
    if (CODE.has(module.type)) {
      codeBytes += module.blob.byteLength;
    }
  }
  return { bytes, codeBytes };
}

export function overBudget(built: BuiltFunction, budget: PlanBudget): boolean {
  const { bytes, codeBytes } = weighs(built);
  return bytes > budget.maxBytes || codeBytes > budget.maxCodeBytes;
}

/** The pages that answer a request no route of a Function's own does. */
const ERROR_PAGES = ['/404', '/500', '/_error', '/_not-found'];

/** The id this package gives the middleware's entrypoint, whatever the `basePath`. */
const MIDDLEWARE_ENTRY_ID = '/_middleware';

/**
 * The entrypoints every app Function carries, whatever routes it holds: what answers a request no
 * route of its own does — the not-found page, and the Pages Router's error pages, each under the
 * `basePath` as Next.js names every output and the runtime looks them up — and the middleware,
 * which a Function runs itself whenever the edge did not.
 */
export function everyFunction(
  basePath: string,
  entries: readonly Entrypoint[],
): ReadonlySet<string> {
  const shared = new Set([MIDDLEWARE_ENTRY_ID, ...ERROR_PAGES.map((page) => `${basePath}${page}`)]);
  // A Wasm Route Handler can have the same pathname as a fallback document. Only its owner ships it.
  for (const entry of entries) {
    if (entry.runtime === 'go' || entry.sourceLanguage === 'rust') shared.delete(entry.id);
  }
  return shared;
}

/** The Pages Router's kinds: its pages travel together (`unitsOf`). */
export const PAGES_ROUTER: ReadonlySet<Entrypoint['kind']> = new Set(['pages', 'pages-api']);

/** Code every Function carries besides its routes': the middleware's, the hook's. */
export interface BasePart {
  /** What it is, for the error that says how much of every Function is its (`plan-refusal.ts`). */
  readonly name: string;
  /** Its trace. */
  readonly assets: Readonly<Record<string, string>>;
  /** The WebAssembly it reaches on the Node.js runtime. */
  readonly wasm: readonly string[];
  /** Its code built for the edge runtime, with that code's WebAssembly. */
  readonly edge?: EdgeEntry | undefined;
}

/** What the planner is handed, beyond the routes and the budgets. */
export interface SplitInput extends Build {
  readonly routes: readonly RouteCode[];
  readonly shipped: readonly ShippedBlob[];
  /**
   * What is still shipped of that with every page body left out that may be, where the build can be
   * laid out again without some (`withinTheLimit`): asked only of a plan that needs the room.
   */
  readonly shippedAtLeast?: (() => Promise<readonly ShippedBlob[]>) | undefined;
  /**
   * The digests of the files a Function answers itself (`travelsWithFunction`). Every Function
   * carries those, so a prerendered body that is one of them byte for byte is no route's to weigh.
   */
  readonly staticDigests: ReadonlySet<string>;
  /** The build's manifests: a route's own (`TextModule.routeFile`) is weighed with the route. */
  readonly manifests: readonly TextModule[];
  /** The application built as one Function: what every piece of its code weighs. */
  readonly single: BuiltFunction;
  /** The entrypoints every Function holds (`everyFunction`). */
  readonly every: ReadonlySet<string>;
  /** What every Function carries besides its routes. */
  readonly base: readonly BasePart[];
  readonly budget: SplitBudget;
  /** The most a Function may weigh at all, for where the budgets cannot be held to (`PlanInput`). */
  readonly limitBytes?: number | undefined;
  readonly reservedFunctions?: number | undefined;
}

/** What a plan was made from: what each unit is made of, and what everything weighs. */
export interface SplitAccount {
  readonly input: SplitInput;
  readonly units: readonly PlanUnit[];
  readonly items: ReadonlyMap<string, PlanItem>;
  /** What every Function weighs whatever routes it holds (`baseWeight`). */
  readonly base: { readonly bytes: number; readonly codeBytes: number };
  /** The pieces of it that the middleware, the hook and each error page need, by what needs them. */
  readonly baseParts: ReadonlyMap<string, ReadonlySet<string>>;
  /** What each file put into the one Function's code, by the piece it is weighed as. */
  readonly code: ReadonlyMap<string, number>;
}

/** A file's size, or nothing for one that is not there to weigh. */
async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/** What the code of a server chunk names, of the packages it does not have in it. */
interface ChunkNames {
  /** The linked packages it imports. */
  readonly linked: readonly string[];
  /** The packages it has a path into (`package-files.ts`). */
  readonly packages: ReadonlySet<string>;
}

/**
 * What the planner weighs pieces with: the bytes each file put into the one Function's code, and
 * every piece named so far; the blobs each route's prerenders name; and the route manifests, by
 * the file each was made from.
 */
interface Weights {
  readonly code: ReadonlyMap<string, number>;
  readonly items: Map<string, PlanItem>;
  readonly blobsOf: ReadonlyMap<string, readonly string[]>;
  readonly manifests: ReadonlyMap<string, string>;
  /**
   * The ES modules and the WebAssembly the one Function carried, by name and size: among them each
   * package the chunks linked from `.next/node_modules` (`linked-externals.ts`), under the name a
   * chunk imports it by.
   */
  readonly modules: ReadonlyMap<string, number>;
  /**
   * The files the one Function carried for its code to read, by name and size: of a WebAssembly
   * module, what stands in for it there.
   */
  readonly data: ReadonlyMap<string, number>;
  /** What each server chunk names, as read so far. */
  readonly chunks: Map<string, ChunkNames>;
  /** What each package requires, as read so far (`reachedFiles`). */
  readonly required: RequiredPackages;
}

/**
 * What each byte the bundler reports for a module is worth in the Function. `renderedLength` is a
 * module's code before the output is minified, so the reports add up to more than the code module
 * weighs — 5.6 MiB against a 4.1 MiB `app.cjs`, measured. Scaled to the modules they went into, a
 * route's code is weighed in the bytes it costs a Function to carry.
 */
function inputScale(single: BuiltFunction): number {
  const names = codeModules(PRIMARY_FUNCTION);
  const bundled = single.spec.modules
    .filter((module) => module.name === names.app || module.name === names.edge)
    .reduce((total, module) => total + module.blob.byteLength, 0);
  const reported = single.inputs.reduce((total, each) => total + each.bytes, 0);
  return reported === 0 ? 1 : bundled / reported;
}

/** The name a file's code is weighed under: in `app.cjs` (`c:`) or in `edge.cjs` (`e:`). */
function codeKey(file: string, edge: boolean): string {
  return `${edge ? 'e' : 'c'}:${path.resolve(file)}`;
}

function weightsOf(input: SplitInput): Weights {
  const scale = inputScale(input.single);
  // Each bundle's copy apart: a file both bundle went into both, and a Function that holds routes of
  // one runtime only carries one of them.
  const code = new Map<string, number>();
  for (const each of input.single.inputs) {
    const key = codeKey(each.file, each.edge === true);
    code.set(key, (code.get(key) ?? 0) + Math.round(each.bytes * scale));
  }
  const items = new Map<string, PlanItem>();
  const blobsOf = new Map<string, string[]>();
  for (const blob of input.shipped) {
    if (input.staticDigests.has(blob.sha256)) {
      continue;
    }
    const name = `b:${blob.sha256}`;
    items.set(name, { bytes: blob.bytes.byteLength, code: false });
    for (const route of blob.routes) {
      const named = blobsOf.get(route) ?? [];
      named.push(name);
      blobsOf.set(route, named);
    }
  }
  // A route's own manifest at what it weighed in the one Function, where it was a text module.
  const { modules: built } = input.single.spec;
  const texts = moduleSizes(built, ['text']);
  const manifests = new Map<string, string>();
  for (const manifest of input.manifests) {
    const bytes = texts.get(manifest.name);
    if (bytes !== undefined && manifest.routeFile !== undefined) {
      const name = `m:${manifest.name}`;
      items.set(name, { bytes, code: false });
      manifests.set(path.resolve(manifest.routeFile), name);
    }
  }
  const modules = moduleSizes(built, ['esm', 'wasm']);
  const data = moduleSizes(built, ['data']);
  return { code, items, blobsOf, manifests, modules, data, chunks: new Map(), required: new Map() };
}

const SERVER_CHUNKS_SEGMENT = `${path.sep}server${path.sep}chunks${path.sep}`;

/** A file's text, or nothing for one that is not there to read. */
async function textOf(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return '';
  }
}

/** What the server chunks among a route's files name between them. */
async function namedBy(
  files: readonly string[],
  weights: Weights,
): Promise<{ readonly linked: ReadonlySet<string>; readonly packages: ReadonlySet<string> }> {
  const linked = new Set<string>();
  const packages = new Set<string>();
  for (const file of files) {
    if (!file.endsWith('.js') || !file.includes(SERVER_CHUNKS_SEGMENT)) {
      continue;
    }
    let names = weights.chunks.get(file);
    if (names === undefined) {
      const code = await textOf(file);
      names = { linked: linkedImportsIn(code), packages: packagesNamed(code) };
      weights.chunks.set(file, names);
    }
    for (const id of names.linked) {
      linked.add(id);
    }
    for (const name of names.packages) {
      packages.add(name);
    }
  }
  return { linked, packages };
}

/**
 * Every file of a route's code its trace names, its WebAssembly among them, by the bundle it went
 * into: what the one Function's code was weighed by. A route on the edge runtime is built into
 * `edge.cjs`. A trace that names all of `node_modules` is read for what of it the route's code can
 * reach (`swept-traces.ts`).
 *
 * And the linked packages that code imports. Each is a module of its own, outside the code the
 * bundler reported, and goes to a Function only with the routes whose chunks import it — so it is
 * theirs to weigh, not the base's. What two of them share (`__linked/`) is left in the base.
 */
async function codeOf(
  route: RouteCode,
  input: SplitInput,
  weights: Weights,
): Promise<{
  readonly app: readonly string[];
  readonly edge: readonly string[];
  readonly linked: ReadonlySet<string>;
}> {
  const { linked, packages } = await namedBy(ownFiles(route.assets), weights);
  const output = { ...route, named: (name: string) => isNamed(packages, name) };
  const app = await reachedFiles(output, input, weights.required);
  const edge =
    route.edge === undefined
      ? []
      : [...route.edge.files, ...route.edge.wasm.map((asset) => asset.filePath)];
  return {
    app: route.module === undefined ? app : [...app, route.module.filePath],
    edge,
    linked,
  };
}

/**
 * The pieces one route needs, by the name the planner weighs them under: the code its trace reaches
 * (`c:` in `app.cjs`, `e:` in `edge.cjs`), the linked packages that code imports (`l:`), its
 * WebAssembly (`w:`), that code's own included, the files it reads (`f:`), its own manifests (`m:`)
 * and the blobs its prerenders name (`b:`).
 */
async function piecesOf(route: RouteCode, input: SplitInput, weights: Weights): Promise<string[]> {
  const pieces: string[] = [];
  const files = await codeOf(route, input, weights);
  for (const id of files.linked) {
    // Weighed under the module it is carried as: a package imported whole is not its own name.
    const name = linkedModuleName(id);
    const bytes = weights.modules.get(name);
    if (bytes !== undefined) {
      pieces.push(`l:${name}`);
      weights.items.set(`l:${name}`, { bytes, code: true });
    }
  }
  const keys = [
    ...files.app.map((file) => codeKey(file, false)),
    ...files.edge.map((file) => codeKey(file, true)),
  ];
  for (const key of keys) {
    const bytes = weights.code.get(key);
    if (bytes !== undefined) {
      pieces.push(key);
      weights.items.set(key, { bytes, code: true });
    }
  }
  // One module, whether a route has the file of it or has it in its code, and none where nothing
  // reads the file: a trace names more WebAssembly than the Function carries (`WasmCollector`).
  const reached = new Set([...files.app, ...files.edge].map((file) => path.resolve(file)));
  for (const { file, module } of input.single.wasm) {
    const bytes = weights.modules.get(module);
    if (bytes !== undefined && reached.has(path.resolve(file))) {
      pieces.push(`w:${module}`);
      weights.items.set(`w:${module}`, { bytes, code: true });
    }
  }
  // A package's files with it. Without the strays: where the one Function carried them, they are in
  // what every Function weighs (`baseWeight`), since only its code can say whether one of a plan
  // carries them (`carriedFiles`).
  const read =
    route.edge === undefined
      ? filesReadBy([route], input).files
      : inlineAssetFiles([route.edge], input.projectDir, input.distDir);
  const ofPackages = input.single.packageFiles.filter(({ filePath }) =>
    reached.has(path.resolve(filePath)),
  );
  for (const file of [read, ofPackages].flat()) {
    const name = `f:${file.name}`;
    pieces.push(name);
    const bytes = weights.data.get(file.name) ?? (await sizeOf(file.filePath));
    weights.items.set(name, { bytes, code: false });
  }
  for (const file of files.app) {
    const name = weights.manifests.get(path.resolve(file));
    if (name !== undefined) {
      pieces.push(name);
    }
  }
  pieces.push(...(weights.blobsOf.get(route.id) ?? []));
  return pieces;
}

/** Code with no entrypoint behind it — the middleware's, the hook's — as a route to weigh. */
function baseRoute(part: BasePart): RouteCode {
  return {
    id: part.name,
    kind: 'app-route',
    module: undefined,
    edge: part.edge,
    chunks: [],
    wasm: [...part.wasm],
    assets: part.assets,
  };
}

/** What every Function carries anyway: the base routes' pieces, the middleware's, the hook's. */
async function basePieces(
  input: SplitInput,
  weights: Weights,
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const base = new Map<string, ReadonlySet<string>>();
  const traced = [
    ...input.base.map((part) => baseRoute(part)),
    ...input.routes.filter((route) => input.every.has(route.id)),
  ];
  for (const route of traced) {
    base.set(route.id, new Set(await piecesOf(route, input, weights)));
  }
  return base;
}

/**
 * The units the planner places: one per module — entrypoints that share a built file are one
 * module, required once — and one for the whole Pages Router, whose `res.revalidate()` renders any
 * of its pages in the Function that calls it.
 */
function unitsOf(routes: readonly RouteCode[], every: ReadonlySet<string>): RouteCode[][] {
  const units = new Map<string, RouteCode[]>();
  for (const route of routes) {
    if (every.has(route.id)) {
      continue;
    }
    const key = PAGES_ROUTER.has(route.kind)
      ? 'pages-router'
      : (route.module?.filePath ?? route.edge?.entryKey ?? route.id);
    const unit = units.get(key) ?? [];
    unit.push(route);
    units.set(key, unit);
  }
  return [...units.values()];
}

async function planUnit(
  unit: readonly RouteCode[],
  input: SplitInput,
  weights: Weights,
  base: ReadonlySet<string>,
): Promise<PlanUnit> {
  const pieces = new Set<string>();
  for (const route of unit) {
    const own = await piecesOf(route, input, weights);
    for (const piece of own) {
      if (!base.has(piece)) {
        pieces.add(piece);
      }
    }
  }
  return {
    ids: unit.map((route) => route.id),
    items: [...pieces],
    documents: unit.filter((route) => route.kind === 'app-page' || route.kind === 'pages').length,
  };
}

/**
 * What the one Function weighed beyond what any route can be credited with: what every Function of
 * the plan will weigh — Next.js's own server, the runtime, the manifests every route reads, the
 * error pages, and a prerendered body or a route manifest no route of the build names
 * (`carriesBlob`, `manifestsOf`).
 */
export function baseWeight(
  input: SplitInput,
  units: readonly PlanUnit[],
  items: ReadonlyMap<string, PlanItem>,
): { readonly bytes: number; readonly codeBytes: number } {
  let bytes = 0;
  let codeBytes = 0;
  const routed = new Set(units.flatMap((unit) => unit.items));
  for (const name of routed) {
    const item = items.get(name);
    bytes += item?.bytes ?? 0;
    codeBytes += item?.code === true ? item.bytes : 0;
  }
  const single = weighs(input.single);
  return {
    bytes: Math.max(0, single.bytes - bytes),
    codeBytes: Math.max(0, single.codeBytes - codeBytes),
  };
}

/** The Functions the units of an account are planned into. */
export function functionsOf({ input, units, items, base }: SplitAccount): PlannedFunction[] {
  return planFunctions({
    units,
    items,
    base,
    budget: input.budget,
    aims: input.budget.onlyOverLimit,
    limitBytes: input.limitBytes,
    reservedFunctions: input.reservedFunctions,
  });
}

/** Plan the Functions this application is split into, weighed on what its one Function measured. */
export async function planSplit(
  input: SplitInput,
): Promise<{ readonly functions: readonly PlannedFunction[]; readonly account: SplitAccount }> {
  const weights = weightsOf(input);
  const baseParts = await basePieces(input, weights);
  const inEvery = new Set([...baseParts.values()].flatMap((pieces) => [...pieces]));
  const units: PlanUnit[] = [];
  for (const unit of unitsOf(input.routes, input.every)) {
    units.push(await planUnit(unit, input, weights, inEvery));
  }
  const { items, code } = weights;
  const base = baseWeight(input, units, items);
  const account = { input, units, items, base, baseParts, code };
  return { functions: functionsOf(account), account };
}

/** Where each planned route is, by entrypoint id, for the routes outside the first Function. */
export function placementsOf(plan: readonly PlannedFunction[]): ReadonlyMap<string, string> {
  const placements = new Map<string, string>();
  for (const planned of plan) {
    if (planned.name === PRIMARY_FUNCTION) {
      continue;
    }
    for (const id of planned.ids) {
      placements.set(id, planned.name);
    }
  }
  return placements;
}

/** The entrypoints as a split bundle records them: each placed in its Function, the first's unmarked. */
export function placedEntrypoints(
  entrypoints: readonly Entrypoint[],
  placements: ReadonlyMap<string, string>,
): Entrypoint[] {
  return entrypoints.map((entry) => {
    const name = placements.get(entry.id);
    return name === undefined ? entry : { ...entry, function: name };
  });
}

/**
 * The routes one Function of a plan holds, with the ones every Function holds. A route the plan
 * placed nowhere — none should be — is the first Function's, which is where a host sends a request
 * it cannot place.
 */
export function routesOf(
  planned: Pick<PlannedFunction, 'name'>,
  routes: readonly RouteCode[],
  placements: ReadonlyMap<string, string>,
  every: ReadonlySet<string>,
): ReadonlySet<string> {
  return new Set(
    routes
      .filter((route) => {
        if (every.has(route.id)) {
          return true;
        }
        return (placements.get(route.id) ?? PRIMARY_FUNCTION) === planned.name;
      })
      .map((route) => route.id),
  );
}

/**
 * Whether a Function carries a shipped blob: when it holds a route that names it — or, for a blob
 * named by a route with no entrypoint in this build, always. The plan counts such a blob where it
 * counts everything no route can be credited with, among what every Function weighs
 * (`baseWeight`), and a Function carries what it was weighed with. Next.js names a prerender's page
 * among the entrypoints, so in practice there is none.
 */
export function carriesBlob(
  blob: ShippedBlob,
  held: ReadonlySet<string>,
  known: ReadonlySet<string>,
): boolean {
  return blob.routes.some((route) => !known.has(route) || held.has(route));
}

/** What a trace is read off: an output's `assets`, the files it reads by where they are. */
interface Traced {
  readonly assets: Readonly<Record<string, string>>;
}

/** The route manifests (`TextModule.routeFile`, resolved) the traces of `outputs` name. */
function routeFilesNamed(outputs: readonly Traced[], routeFiles: ReadonlySet<string>): Set<string> {
  const named = new Set<string>();
  for (const output of outputs) {
    for (const file of ownFiles(output.assets)) {
      const resolved = path.resolve(file);
      if (routeFiles.has(resolved)) {
        named.add(resolved);
      }
    }
  }
  return named;
}

/**
 * The manifests a Function of a plan carries, in the order the build collected them: each that is
 * no route's own, and of the routes' own (`TextModule.routeFile`) those the traces of `held` name —
 * the Function's routes, the ones every Function holds, the middleware and the hook. Next.js reads a
 * route's own manifests in that route's module alone, by the module's page (`loadManifests`), and a
 * Function hands a request for a route it does not hold on before any module is asked
 * (`MISDIRECTED_STATUS`), so none of them is read anywhere else. One that no trace of `traced`, the
 * whole build, names is carried by every Function, as the plan weighs it (`baseWeight`).
 */
export function manifestsOf(
  manifests: readonly TextModule[],
  held: readonly Traced[],
  traced: readonly Traced[],
): TextModule[] {
  const routeFiles = new Set(
    manifests.flatMap((manifest) =>
      manifest.routeFile === undefined ? [] : [path.resolve(manifest.routeFile)],
    ),
  );
  const own = routeFilesNamed(held, routeFiles);
  const named = routeFilesNamed(traced, routeFiles);
  return manifests.filter((manifest) => {
    if (manifest.routeFile === undefined) {
      return true;
    }
    const file = path.resolve(manifest.routeFile);
    return own.has(file) || !named.has(file);
  });
}

/**
 * The plan as the build's record keeps it: what the application weighed in one Function, the budgets
 * the split was given, which a plan may go past (`PlanInput.aims`), and per Function its routes and
 * what it was expected to weigh.
 */
export function planRecord(
  plan: readonly PlannedFunction[],
  budget: PlanBudget,
  single: BuiltFunction,
): Record<string, unknown> {
  const inMiB = (bytes: number): number => Number((bytes / MIB).toFixed(2));
  const { bytes, codeBytes } = weighs(single);
  return {
    asOne: { sizeMiB: inMiB(bytes), codeMiB: inMiB(codeBytes) },
    budget: { maxMiB: budget.maxBytes / MIB, maxCodeMiB: budget.maxCodeBytes / MIB },
    functions: plan.map((planned) => {
      return {
        name: planned.name,
        routes: planned.ids,
        expectedMiB: inMiB(planned.bytes),
        expectedCodeMiB: inMiB(planned.codeBytes),
      };
    }),
  };
}
