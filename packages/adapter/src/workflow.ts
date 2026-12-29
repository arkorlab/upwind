import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { UPWIND_WORKFLOW_WORLD_MODULE_ENV } from '@stayingupwind/core/paas';
import type { AdapterOutput } from 'next';

import type { BuildConfig } from './build-config.ts';
import { jsLiteral } from './codegen.ts';
import { exists } from './fs.ts';
import type { GoRouteOutput } from './go-route-output.ts';
import { arkorWasmGlobal, type WasmCollector } from './wasm.ts';

/**
 * The Workflow SDK (`workflow`: Vercel's `"use workflow"` and `"use step"`), as a deployment carries
 * it.
 *
 * `withWorkflow` from `workflow/next` writes the SDK's routes into the project before `next build`
 * runs: `/.well-known/workflow/v1/flow`, which the SDK's queue delivers every run's messages to and
 * which replays the workflow and runs its steps, and `/.well-known/workflow/v1/webhook/[token]`,
 * which a caller outside resumes a run through. Three things about the first one shape this module.
 *
 * - **It does not go in the app Function.** It is answered by a Function of its own, `workflow`,
 *   built from that one route: nothing a visitor asks for reaches it, so it needs no answer to who
 *   may call it, and the engine it carries — a JavaScript interpreter compiled to WebAssembly,
 *   below — weighs on no Function that serves a page.
 * - **The workflow runs on the SDK's QuickJS engine.** A workflow is replayed in a sandbox, which
 *   the SDK builds with `node:vm` unless told otherwise, and workerd's `node:vm` answers every call
 *   with `ERR_METHOD_NOT_IMPLEMENTED`: evaluating code at run time is what workerd refuses. The SDK
 *   ships an engine for exactly such a platform (`WORKFLOW_VM=quickjs`, which the runtime sets),
 *   and that is the first SDK release to: so nothing before 5 is accepted.
 * - **That engine compiles its WebAssembly as it starts,** which workerd refuses as well (`Wasm code
 *   generation disallowed by embedder`). So it is uploaded compiled. Where it is found is the SDK
 *   release's: up to 5.11 the SDK carries it in its own code as base64, and it is taken out of there
 *   as any package's is (`embedded-wasm.ts`); from 5.12 the SDK reads it from files, unless its host
 *   provided it compiled, and the Function does (`carryEngine`, and the `workflow-quickjs-modules`
 *   patch).
 *
 * What the SDK stores and queues is its World's business, and a host's: the World a deployment
 * talks to is the host's own module (`workflowWorldModule`), registered where the SDK looks for
 * one before any route asks for it (`writeWorldRegistration`).
 */

/** The SDK's flow route, under the project's `basePath` and its route prefix (`ROUTE_PREFIX`). */
export const WORKFLOW_FLOW_PATH = '/.well-known/workflow/v1/flow';

/**
 * The path a project may have the SDK write its routes under, beside `basePath`, or nothing:
 * `workflows.experimentalRoutePrefix`, for an application that is not sent `/.well-known/`. The SDK
 * takes plain segments alone, and refuses `[slug]`, `(group)` and what needs escaping.
 */
const ROUTE_PREFIX = /^(?:\/[\w.~-]+)*$/u;

/** The first release with an engine that does not need `node:vm`. */
const MINIMUM_SDK_MAJOR = 5;

const PACKAGE_MANIFEST = 'package.json';

/** The package a project installs, whose version a bundle records. */
const SDK_PACKAGE = 'workflow';
/** The SDK's runtime, and the package it takes its engine from. */
const CORE_PACKAGE = '@workflow/core';
const ENGINE_PACKAGE = 'quickjs-wasi';

type AppRouteOutput = AdapterOutput['APP_ROUTE'];

/** Whether the path of a route, under `basePath`, is the flow route's. */
function isFlowPath(pathname: string, basePath: string): boolean {
  const own = pathname.slice(basePath.length);
  return (
    pathname.startsWith(basePath) &&
    own.endsWith(WORKFLOW_FLOW_PATH) &&
    ROUTE_PREFIX.test(own.slice(0, -WORKFLOW_FLOW_PATH.length))
  );
}

/**
 * The flow route among a build's outputs, when the project uses the SDK, wherever the project had
 * it written: missed, it would be a route of the application like any other, which a visitor can
 * call and which runs no workflow.
 *
 * There is one. The queue delivers to one route, and a second is a copy an earlier build left under
 * another prefix, which the SDK removes, but not a release from before it had the prefix.
 */
export function flowRouteOf(
  appRoutes: readonly (AppRouteOutput | GoRouteOutput)[],
  basePath: string,
): AppRouteOutput | undefined {
  const flows = appRoutes.filter(
    (output): output is AppRouteOutput =>
      output.runtime !== 'go' && isFlowPath(output.pathname, basePath),
  );
  if (flows.length > 1) {
    throw new Error(
      `@stayingupwind/adapter: this build has more than one flow route of the Workflow SDK, and a deployment runs workflows on one: ${flows.map((flow) => flow.pathname).join(', ')}. Delete every \`.well-known/workflow\` directory in the project's app directory, and build again: \`withWorkflow\` writes the one it needs.`,
    );
  }
  return flows[0];
}

/**
 * The directory of the package a module belongs to: the nearest one up whose `package.json` names
 * it. `workflow` does not export its `package.json`, so it is found from what it does export.
 */
async function packageDirOf(entry: string, name: string): Promise<string | undefined> {
  let dir = path.dirname(entry);
  for (;;) {
    const manifest = path.join(dir, PACKAGE_MANIFEST);
    if (await exists(manifest)) {
      const parsed = JSON.parse(await readFile(manifest, 'utf8')) as { name?: unknown };
      if (parsed.name === name) {
        return dir;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

/**
 * The SDK release the project installed, refused when it is older than the engine a Function can
 * run. Read from the project's own resolution of the package, which is the copy its build bundled.
 */
export async function workflowSdkVersion(projectDir: string): Promise<string> {
  const require = createRequire(path.join(projectDir, PACKAGE_MANIFEST));
  let entry: string;
  try {
    entry = require.resolve(SDK_PACKAGE);
  } catch (error) {
    throw new Error(
      `@stayingupwind/adapter: this build carries the Workflow SDK's routes, but \`${SDK_PACKAGE}\` cannot be resolved from ${projectDir}`,
      { cause: error },
    );
  }
  const dir = await packageDirOf(entry, SDK_PACKAGE);
  if (dir === undefined) {
    throw new Error(
      `@stayingupwind/adapter: no package.json of \`${SDK_PACKAGE}\` was found above ${entry}`,
    );
  }
  const { version } = JSON.parse(await readFile(path.join(dir, PACKAGE_MANIFEST), 'utf8')) as {
    version?: unknown;
  };
  if (typeof version !== 'string') {
    throw new TypeError(`@stayingupwind/adapter: \`${SDK_PACKAGE}\` names no version`);
  }
  const major = Number.parseInt(version, 10);
  if (Number.isNaN(major) || major < MINIMUM_SDK_MAJOR) {
    throw new Error(
      `@stayingupwind/adapter: \`${SDK_PACKAGE}\` ${version} runs workflows on \`node:vm\`, which workerd does not implement; ${String(MINIMUM_SDK_MAJOR)}.0.0 is the first release with an engine that runs there (QuickJS). Upgrade \`${SDK_PACKAGE}\` and build again.`,
    );
  }
  return version;
}

/** The engine as a Function carries it: the global each of its modules is published under. */
export interface WorkflowEngine {
  /** The interpreter. */
  readonly quickjs: string;
  /** Its extensions, by the name the SDK asks for each. */
  readonly extensions: Readonly<Record<string, string>>;
}

/** The interpreter among the engine's files; every other is an extension, named for what it adds. */
const ENGINE_FILE = 'quickjs.wasm';
const EXTENSION_FILE = '.so';

/**
 * The digests an SDK that reads its engine from files checks them against (`quickjsAssetDigests` in
 * `@workflow/core`), which is where the engine's files are named: an object of strings, and so the
 * same whatever a minifier renamed around it.
 */
const ENGINE_DIGESTS = /\{[^{}]*quickjs\.wasm[^{}]*\}/gu;
const ENGINE_DIGEST = /["'`](?<file>[\w.-]+)["'`]\s*:\s*["'`](?<sha256>[\da-f]{64})["'`]/gu;

/**
 * The sha256 of each file of the engine a module asks for, by name; none for any other module. None
 * either when one of them is neither the interpreter nor an extension: that is an engine this has no
 * way to hand over whole, and a build that got none is refused (`auditEngine`).
 */
export function engineDigestsIn(source: string): ReadonlyMap<string, string> | undefined {
  for (const [table] of source.matchAll(ENGINE_DIGESTS)) {
    const digests = new Map(
      [...table.matchAll(ENGINE_DIGEST)].map(([, file = '', sha256 = '']) => [file, sha256]),
    );
    const files = [...digests.keys()];
    if (
      digests.has(ENGINE_FILE) &&
      files.every((file) => file === ENGINE_FILE || file.endsWith(EXTENSION_FILE))
    ) {
      return digests;
    }
  }
  return undefined;
}

/** The first of those tables among `files`, read one at a time: the route's own is all there is. */
async function engineDigests(
  files: readonly string[],
): Promise<ReadonlyMap<string, string> | undefined> {
  for (const file of files) {
    const digests = engineDigestsIn(await readFile(file, 'utf8'));
    if (digests !== undefined) {
      return digests;
    }
  }
  return undefined;
}

/**
 * Where the engine's files are, found as the SDK's own build finds them: in the package its runtime
 * depends on, from the runtime the project's `workflow` depends on.
 */
function engineFiles(projectDir: string): (file: string) => string {
  const project = createRequire(path.join(projectDir, PACKAGE_MANIFEST));
  const sdk = createRequire(project.resolve(SDK_PACKAGE));
  const core = createRequire(sdk.resolve(CORE_PACKAGE));
  return (file) => core.resolve(`${ENGINE_PACKAGE}/${file}`);
}

/**
 * Give `collector` the engine that `files` — the flow route's own modules — read from files at run
 * time, and answer where the Function publishes each module of it. `undefined` when they read none:
 * an SDK that embeds its engine (`embedded-wasm.ts`), or one that finds it some way unknown here.
 *
 * The SDK's build copies these files beside the flow route, for the route to read there. They are
 * read here from where it copied them, since the copies are in the route's trace only at its usual
 * path, which a project may move (`experimentalRoutePrefix`). And they are held to the digests here,
 * since the engine checks what it reads and not what it is provided: another release's extension
 * would be linked against an interpreter it was not built for.
 */
export async function carryEngine(
  projectDir: string,
  files: readonly string[],
  collector: WasmCollector,
): Promise<WorkflowEngine | undefined> {
  const digests = await engineDigests(files);
  if (digests === undefined) {
    return undefined;
  }
  const extensions: Record<string, string> = {};
  let quickjs = '';
  try {
    const locate = engineFiles(projectDir);
    for (const [file, expected] of digests) {
      const sha256 = await collector.offer(locate(file));
      if (sha256 !== expected) {
        throw new Error(`the ${file} installed is not the one the build was made with`);
      }
      const global = arkorWasmGlobal(sha256);
      collector.publish(sha256, global);
      if (file === ENGINE_FILE) {
        quickjs = global;
      } else {
        extensions[path.basename(file, EXTENSION_FILE)] = global;
      }
    }
  } catch (error) {
    throw new Error(
      `@stayingupwind/adapter: could not read the engine \`${SDK_PACKAGE}\` runs workflows on: ${error instanceof Error ? error.message : String(error)}. Install the project's packages again and build again.`,
      { cause: error },
    );
  }
  return { quickjs, extensions };
}

/** Where the SDK's build copies the engine's files, beside the flow route. */
const ENGINE_COPIES = `${path.sep}__workflow_assets${path.sep}`;

/**
 * Whether a file a flow route's trace names is such a copy, which nothing reads in a Function that
 * was given the engine. The heap the build may have prepared beside them (`quickjs-baseline.bin`) is
 * not one: the engine reads that itself.
 */
export function isEngineCopy(filePath: string): boolean {
  return filePath.includes(ENGINE_COPIES) && /\.(?:so|wasm)$/u.test(filePath);
}

/** The registration's name under the build's own directory. */
const REGISTRATION_MODULE = 'workflow-world.cjs';

/**
 * Write the module that registers the host's World and answer its path; it goes among the host's
 * instrumentation modules, so its `register` runs before any route of the deployment does.
 *
 * It does what the SDK's own `setWorld()` does (`@workflow/core`, `runtime/world.ts`): the World
 * is kept on `globalThis` under the SDK's keys, which every copy of the SDK in the Function reads —
 * Next.js compiles one per layer, and `getWorld()` in each of them finds it there. A factory that
 * answers a promise is registered as the promise the SDK awaits, its rejection handled meanwhile so
 * that it waits there for the SDK rather than being reported unhandled. The project's own hook runs
 * after the host's, so a project that calls `setWorld()` itself still has the last word.
 *
 * Importing `workflow/runtime` to call `setWorld()` would do the same thing at the price of a
 * second copy of the SDK in the Function: the copy the routes use is compiled into Turbopack's
 * chunks, which nothing outside them can import.
 */
export async function writeWorldRegistration(outDir: string, worldModule: string): Promise<string> {
  const source = [
    '// Generated by @stayingupwind/adapter: the host’s World, where the Workflow SDK looks for one.',
    `const host = require(${jsLiteral(worldModule)});`,
    "const CACHE = Symbol.for('@workflow/world//cache');",
    "const STUBBED_CACHE = Symbol.for('@workflow/world//stubbedCache');",
    "const CACHE_PROMISE = Symbol.for('@workflow/world//cachePromise');",
    "const STUBBED_CACHE_PROMISE = Symbol.for('@workflow/world//stubbedCachePromise');",
    'module.exports = {',
    '  register() {',
    '    const world = host.createWorld();',
    "    if (typeof world?.then === 'function') {",
    // Awaited by the SDK only when a route first asks for its World: until then a rejection would
    // be one nobody handled, reported as such, though the SDK will see it as soon as it looks.
    '      Promise.resolve(world).catch(() => {});',
    '      globalThis[CACHE] = undefined;',
    '      globalThis[STUBBED_CACHE] = undefined;',
    '      globalThis[CACHE_PROMISE] = world;',
    '      globalThis[STUBBED_CACHE_PROMISE] = world;',
    '      return;',
    '    }',
    '    globalThis[CACHE] = world;',
    '    globalThis[STUBBED_CACHE] = world;',
    '    globalThis[CACHE_PROMISE] = undefined;',
    '    globalThis[STUBBED_CACHE_PROMISE] = undefined;',
    '  },',
    '};',
    '',
  ].join('\n');
  const file = path.join(outDir, REGISTRATION_MODULE);
  await writeFile(file, source);
  return file;
}

/**
 * The SDK's own Worlds, which a Function cannot run, and the module each is replaced by.
 *
 * `@workflow/core` imports both of them statically (`runtime/world.ts`), for the `createWorld()` it
 * falls back on when nothing registered a World, so both are compiled into every route that touches
 * the SDK: a megabyte of the app Function, an HTTP client with a WebAssembly parser of its own and
 * Vercel's credential helpers among it — for Worlds that keep their state on a file system or reach
 * Vercel's own queue, neither of which a Function has. Each is replaced, as `next build` bundles the
 * project, by a module whose `createWorld()` says so; the SDK asks for nothing else of them. A subpath
 * is a request of its own and is left alone: the SDK still reads `@workflow/world-vercel/run-id`.
 */
const BUILTIN_WORLDS: Readonly<Record<string, { readonly file: string; readonly why: string }>> = {
  '@workflow/world-local': {
    file: 'workflow-world-local.mjs',
    why: 'it keeps its runs on a file system and delivers them over localhost',
  },
  '@workflow/world-vercel': {
    file: 'workflow-world-vercel.mjs',
    why: "it reaches Vercel's own queue and storage, with Vercel's credentials",
  },
};

/** The variable a project names the SDK's World in, and what it says where it names one of the SDK's. */
const TARGET_WORLD_ENV = 'WORKFLOW_TARGET_WORLD';
const SDK_WORLD_NAMES: ReadonlySet<string> = new Set([
  '',
  'local',
  'vercel',
  ...Object.keys(BUILTIN_WORLDS),
]);

/**
 * Refuses a build whose project names a World of its own, where the World it would be built with is
 * the one `upwind build` and `upwind deploy` name (`UPWIND_WORKFLOW_WORLD_MODULE_ENV`).
 *
 * The World registered is the one the SDK runs on, whatever `WORKFLOW_TARGET_WORLD` says. The project's
 * would be passed over with nothing said: its runs would be kept on Cloudflare from then on and not
 * where the project keeps them, and the ones it has there would never go on. So whoever builds says
 * first that it is meant.
 */
export function refuseOtherWorld(worldModule: string | undefined): void {
  const named = process.env[TARGET_WORLD_ENV] ?? '';
  if (
    worldModule === undefined ||
    worldModule !== process.env[UPWIND_WORKFLOW_WORLD_MODULE_ENV] ||
    SDK_WORLD_NAMES.has(named)
  ) {
    return;
  }
  throw new Error(
    `@stayingupwind/adapter: ${TARGET_WORLD_ENV} names ${named}, which a Worker cannot load. On Cloudflare, upwind runs the Workflow SDK on a World of its own, in Durable Objects, and runs already in ${named} are not carried over. To build with upwind's, run this command with ${TARGET_WORLD_ENV}=local.`,
  );
}

function builtinWorldSource(name: string, why: string): string {
  const message = `${name} cannot run in a Function: ${why}. The host registers the World this deployment uses.`;
  return [
    `// Generated by @stayingupwind/adapter: ${name}, which a Function cannot run.`,
    'export function createWorld() {',
    `  throw new Error(${jsLiteral(message)});`,
    '}',
    '',
  ].join('\n');
}

/**
 * Whether the project installed an SDK this module's Worlds stand in for, which is what puts the
 * SDK's own in the build: found where Node looks from the project — its own `node_modules` and each
 * one above it — and not through `NODE_PATH`, which a package manager running the build may point at
 * a store holding every package of a workspace, the SDK among them, whether this project depends on
 * it or not.
 *
 * A release before 5 is left with its own. It asks more of them than `createWorld()`, so the build
 * would stop at an import that is not there, ahead of the message that says which release to install
 * (`workflowSdkVersion`).
 */
async function installsSdk(projectDir: string): Promise<boolean> {
  let dir = path.resolve(projectDir);
  for (;;) {
    const manifest = path.join(dir, 'node_modules', SDK_PACKAGE, PACKAGE_MANIFEST);
    if (await exists(manifest)) {
      const { version = '' } = JSON.parse(await readFile(manifest, 'utf8')) as { version?: string };
      return Number.parseInt(version, 10) >= MINIMUM_SDK_MAJOR;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return false;
    }
    dir = parent;
  }
}

/** The part of the config this module touches, as Next.js declares it. */
type AliasedConfig = Partial<Pick<BuildConfig, 'webpack'>> & {
  turbopack?: { resolveAlias?: Record<string, unknown> | undefined } | undefined;
};

/** What Next.js hands a project's Webpack hook, and gets back from it, as far as an alias goes. */
interface WebpackConfig {
  resolve?: { alias?: Record<string, unknown> };
  cache?: boolean | { version?: string };
}

/**
 * The same for a build with Webpack, whose aliases are its own: `$` ends a name that is matched
 * whole. Added to the hook `withWorkflow` sets, and not to a config without one, since Next.js runs
 * Webpack in one process where a config has a hook.
 *
 * Webpack keeps between builds where each request led, and asks no alias again: the cache of a build
 * from before these has the SDK's own Worlds in it, so it is given a version of its own.
 */
function aliasForWebpack(config: AliasedConfig, modules: Readonly<Record<string, string>>): void {
  const previous = config.webpack;
  if (!previous) {
    return;
  }
  config.webpack = function webpack(...given) {
    // Next invokes a project's hook with the resolved config as its receiver.
    // eslint-disable-next-line unicorn/no-this-outside-of-class -- preserve the project's hook receiver.
    const result = previous.apply(this, given) as WebpackConfig | undefined;
    if (!result) {
      // Next.js has a message of its own for a hook that forgot to return.
      return result;
    }
    const alias = { ...result.resolve?.alias };
    for (const [name, file] of Object.entries(modules)) {
      if (alias[name] === undefined) {
        alias[`${name}$`] ??= file;
      }
    }
    result.resolve = { ...result.resolve, alias };
    if (typeof result.cache === 'object') {
      result.cache.version = [result.cache.version, ...Object.keys(modules)].join('|');
    }
    return result;
  };
}

/**
 * Point the SDK's own Worlds at modules that refuse to run, for a project that installed the SDK:
 * written into the build's own directory, since Turbopack resolves nothing outside the project, and
 * named relative to the project root as `resolveAlias` takes them. An alias the project set for
 * either name is the project's, and is left as it is.
 */
export async function aliasBuiltinWorlds(
  config: AliasedConfig,
  projectDir: string,
  outDirName: string,
): Promise<void> {
  if (!(await installsSdk(projectDir))) {
    return;
  }
  const dir = path.join(projectDir, outDirName);
  const own = config.turbopack?.resolveAlias ?? {};
  const aliases: Record<string, string> = {};
  const modules: Record<string, string> = {};
  await mkdir(dir, { recursive: true });
  for (const [name, world] of Object.entries(BUILTIN_WORLDS)) {
    const file = path.join(dir, world.file);
    await writeFile(file, builtinWorldSource(name, world.why));
    modules[name] = file;
    if (own[name] === undefined) {
      aliases[name] = `./${outDirName}/${world.file}`;
    }
  }
  config.turbopack = { ...config.turbopack, resolveAlias: { ...own, ...aliases } };
  aliasForWebpack(config, modules);
}
