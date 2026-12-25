import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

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
 * - **The engine's WebAssembly ships compiled.** The SDK hands its bytes to `WebAssembly.compile`
 *   on the first run, which workerd refuses as well (`Wasm code generation disallowed by
 *   embedder`). So each of its modules becomes a module the Function carries, compiled when it is
 *   uploaded like any other (`wasm.ts`), and the engine is given that one instead (the
 *   `workflow-quickjs-wasm` patch). Where the bytes are is the release's: before 5.12 the chunk
 *   embeds them as base64, and from 5.12 on it names the files of `quickjs-wasi` they are read
 *   from, which a Function has no `node_modules` to read.
 *
 * What the SDK stores and queues is its World's business, and a host's: the World a deployment
 * talks to is the host's own module (`workflowWorldModule`), registered where the SDK looks for
 * one before any route asks for it (`writeWorldRegistration`).
 */

/**
 * The end of the SDK's flow route. Before it are the project's `basePath`, and the segment a project
 * has `withWorkflow` write its routes under (`workflows.experimentalRoutePrefix`).
 */
export const WORKFLOW_FLOW_PATH = '/.well-known/workflow/v1/flow';

/** The first release with an engine that does not need `node:vm`. */
const MINIMUM_SDK_MAJOR = 5;

const PACKAGE_MANIFEST = 'package.json';

/** The package a project installs, whose version a bundle records. */
const SDK_PACKAGE = 'workflow';

/** The package of the SDK that runs the engine, and the engine's own, which it depends on. */
const CORE_PACKAGE = '@workflow/core';
const ENGINE_PACKAGE = 'quickjs-wasi';

/** The release `fixtures/next-workflow-run` completes a run with, which a refusal can point to. */
export const NEWEST_PROVEN_SDK = '5.13.2';

/**
 * Where the SDK copies the files it loads at run time, beside the flow route it writes: the engine's
 * among them, from 5.12 on.
 */
const ASSETS_DIR = `${WORKFLOW_FLOW_PATH}/__workflow_assets/`;

/**
 * A WebAssembly module embedded in a chunk: a call of the decoder on a base64 literal that starts
 * with the module's magic number and version 1 (`\0asm\1\0\0\0`). Whatever the minifier named the
 * decoder, it is one identifier called with one string literal, which is the shape matched.
 */
export const EMBEDDED_WASM_CALL =
  /(?<![\w$])[\w$]+\((?<quote>["'`])(?<base64>AGFzbQEAAAA[\d+/A-Za-z]*={0,2})\k<quote>\)/gu;

/** The engine's interpreter, as its package names the file, and how it names each extension's. */
export const INTERPRETER_FILE = 'quickjs.wasm';
export const EXTENSION_SUFFIX = '.so';

/** A file of the engine as a chunk names it: in the table the SDK checks its files by, a sha256 each. */
const ENGINE_FILE_DIGEST =
  /(?<quote>["'`])(?<file>quickjs\.wasm|[\w-]+\.so)\k<quote>:\s*(?<mark>["'`])(?<sha256>[\da-f]{64})\k<mark>/gu;

/**
 * The key on `globalThis` of what `setPrecompiledQuickJSModules()` sets and the engine reads: the
 * name of the state and the version of its shape, as `globalSingleton()` (`@workflow/utils`) joins
 * them, and its call in a chunk that reads there.
 */
export const PRECOMPILED_MODULES = '@workflow/core//quickjsPrecompiledModules/v1';
const PRECOMPILED_MODULES_CALL = /["'`]@workflow\/core\/\/quickjsPrecompiledModules["'`],\s*1\s*,/u;

/** The base64 of every module a chunk embeds, in the order it embeds them. */
export function embeddedWasmLiterals(source: string): string[] {
  return [...source.matchAll(EMBEDDED_WASM_CALL)].flatMap((match) =>
    match.groups?.['base64'] === undefined ? [] : [match.groups['base64']],
  );
}

/** The engine's files a chunk names, each with the sha256 it has to have. */
export function namedEngineFiles(source: string): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  for (const { groups } of source.matchAll(ENGINE_FILE_DIGEST)) {
    if (groups?.['file'] !== undefined && groups['sha256'] !== undefined) {
      files.set(groups['file'], groups['sha256']);
    }
  }
  return files;
}

/**
 * Whether a chunk is the SDK's QuickJS asset module: it names the init function of the engine's
 * `structured-clone` extension, which nothing but that module does, and it embeds the engine's
 * WebAssembly or names the files that hold it.
 */
export function isQuickjsAssetsChunk(source: string): boolean {
  return (
    source.includes('qjs_ext_structured_clone_init') &&
    (source.includes('AGFzbQEAAAA') || namedEngineFiles(source).has(INTERPRETER_FILE))
  );
}

type AppRouteOutput = AdapterOutput['APP_ROUTE'];

/**
 * The flow route among a build's outputs, when the project uses the SDK. There is one at the most:
 * `withWorkflow` clears away the routes it wrote under another prefix before it writes these.
 */
export function flowRouteOf(
  appRoutes: readonly (AppRouteOutput | GoRouteOutput)[],
): AppRouteOutput | undefined {
  return appRoutes.find(
    (output): output is AppRouteOutput =>
      output.runtime !== 'go' && output.pathname.endsWith(WORKFLOW_FLOW_PATH),
  );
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

/**
 * Offer each file of the engine a chunk names to `collector`, and answer their sha256.
 *
 * They are resolved as the SDK resolves them where it runs unbundled, one package from the other:
 * a strict `node_modules` shows `quickjs-wasi` to `@workflow/core` alone, and that to `workflow`. A
 * file that is not the one the chunk names is refused, as the SDK refuses it: the interpreter and
 * the code that drives it are of one release.
 */
async function offerEngineFiles(
  files: ReadonlyMap<string, string>,
  projectDir: string,
  collector: WasmCollector,
): Promise<readonly string[]> {
  try {
    let resolver = createRequire(path.join(projectDir, PACKAGE_MANIFEST));
    for (const name of [SDK_PACKAGE, CORE_PACKAGE]) {
      resolver = createRequire(resolver.resolve(name));
    }
    for (const [name, sha256] of files) {
      const file = resolver.resolve(`${ENGINE_PACKAGE}/${name}`);
      if ((await collector.offer(file)) !== sha256) {
        throw new Error(`${file} is not the file this build of the SDK was made for`);
      }
    }
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(
      `@stayingupwind/adapter: the engine the Workflow SDK runs workflows on could not be read from \`${ENGINE_PACKAGE}\`: ${why}. Install the project's dependencies again, with the version of \`${ENGINE_PACKAGE}\` that \`${CORE_PACKAGE}\` depends on.`,
      { cause: error },
    );
  }
  return [...files.values()];
}

/**
 * Offer the WebAssembly of the SDK's engine to `collector`: what each of `chunks` embeds of it, or
 * the files it names. Each module is published under the name the `workflow-quickjs-wasm` patch has
 * the engine read it by. Answers their sha256.
 *
 * Every Function's chunks are asked, not only the workflow Function's: a chunk the patch rewrites
 * has to find each of its modules published, wherever it was bundled. It is the flow route that
 * reaches the engine, so in practice only that Function finds any.
 */
export async function offerEngineWasm(
  chunks: readonly string[],
  projectDir: string,
  collector: WasmCollector,
): Promise<ReadonlySet<string>> {
  const offered = new Set<string>();
  for (const chunk of chunks) {
    const source = readFileSync(chunk, 'utf8');
    if (!isQuickjsAssetsChunk(source)) {
      continue;
    }
    const files = namedEngineFiles(source);
    const modules =
      files.size === 0
        ? await Promise.all(
            embeddedWasmLiterals(source).map((base64) =>
              collector.offerBytes(new Uint8Array(Buffer.from(base64, 'base64'))),
            ),
          )
        : await offerEngineFiles(files, projectDir, collector);
    for (const sha256 of modules) {
      collector.publish(sha256, arkorWasmGlobal(sha256));
      offered.add(sha256);
    }
  }
  return offered;
}

/**
 * Refuse a build whose workflow Function would carry no engine that runs in it: a release of the SDK
 * that keeps its WebAssembly where neither form above finds it, or that no longer takes it from the
 * place the patch hands it over in. Such a Function starts, answers, and fails every run where its
 * workflow would first be replayed, so nothing before a first run would say so.
 */
export async function assertEngineShips(
  {
    chunks,
    engineWasm,
  }: { chunks: readonly string[]; engineWasm?: ReadonlySet<string> | undefined },
  sdk = '',
): Promise<void> {
  const sources = await Promise.all(chunks.map((chunk) => readFile(chunk, 'utf8')));
  const handedOver = sources.some((source) => namedEngineFiles(source).size > 0);
  const taken = !handedOver || sources.some((source) => PRECOMPILED_MODULES_CALL.test(source));
  if (taken && engineWasm !== undefined && engineWasm.size > 0) {
    return;
  }
  throw new Error(
    `@stayingupwind/adapter: this version does not know how \`${SDK_PACKAGE}\` ${sdk} loads its QuickJS engine, so the workflow Function would carry none it can run, and every run would fail. Install \`${SDK_PACKAGE}\` ${NEWEST_PROVEN_SDK}, the newest release this version is tested with, or upgrade \`@stayingupwind/adapter\`, and build again.`,
  );
}

/**
 * Whether a file the flow route reads, by its name in the Function, is one of the engine's: the
 * SDK reads those only where nobody handed it the engine compiled, and here each is a module of the
 * Function already.
 */
export function isEngineFile(name: string): boolean {
  return name.includes(ASSETS_DIR) && name.endsWith(EXTENSION_SUFFIX);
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
 * that it waits there for the SDK rather than being reported unhandled.
 *
 * Importing `workflow/runtime` to call `setWorld()` would do the same thing at the price of a
 * second copy of the SDK in the Function: the copy the routes use is compiled into Turbopack's
 * chunks, which nothing outside them can import. A project cannot call it from its own hook either.
 * The hook is in every Function, and `workflow/runtime` brings both of the SDK's engines with it, a
 * megabyte of code to evaluate at each start and the `node:vm` the application's Functions are
 * refused for: a World is named here or not at all.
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
 * Vercel's own queue, neither of which a Function has. Each is replaced, as `next build` bundles
 * the project, by a module whose `createWorld()` says so; the SDK asks for nothing else of them. A
 * subpath is a request of its own and is left alone: the SDK still reads
 * `@workflow/world-vercel/run-id`.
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
 * Whether the project installed the SDK, which is what puts its Worlds in the build: found where
 * Node looks from the project — its own `node_modules` and each one above it — and not through
 * `NODE_PATH`, which a package manager running the build may point at a store holding every package
 * of a workspace, the SDK among them, whether this project depends on it or not.
 */
async function installsSdk(projectDir: string): Promise<boolean> {
  let dir = path.resolve(projectDir);
  for (;;) {
    if (await exists(path.join(dir, 'node_modules', SDK_PACKAGE, PACKAGE_MANIFEST))) {
      return true;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return false;
    }
    dir = parent;
  }
}

/** The parts of the config this module touches, as Next.js declares them. */
interface BundlerConfig {
  turbopack?: { resolveAlias?: Record<string, unknown> | undefined } | undefined;
  webpack?: BuildConfig['webpack'];
}

/** What a project's webpack hook answers, as far as an alias touches it. */
interface WebpackConfig {
  readonly resolve?: { readonly alias?: unknown[] | Record<string, unknown> };
  readonly cache?: boolean | { version?: string } | null;
}

/**
 * The same aliases for `next build --webpack`, set after the project's own hook has run. A project
 * without one is given none: `withWorkflow` always sets it, and Next.js has a price for it, its
 * build workers with webpack and the build itself with Turbopack.
 */
function aliasInWebpack(config: BundlerConfig, dir: string): void {
  const previous = config.webpack;
  if (!previous) {
    return;
  }
  config.webpack = function webpack(base, context) {
    // Next invokes a project's hook with the resolved config as its receiver.
    // eslint-disable-next-line unicorn/no-this-outside-of-class -- preserve the project's hook receiver.
    const result = previous.call(this, base, context) as WebpackConfig | undefined;
    const aliases = result?.resolve?.alias;
    if (aliases === undefined || Array.isArray(aliases)) {
      return result;
    }
    for (const [name, { file }] of Object.entries(BUILTIN_WORLDS)) {
      // Closed by `$`, a name is not matched as the start of a subpath's.
      if (aliases[name] === undefined) aliases[`${name}$`] ??= path.join(dir, file);
    }
    // A request webpack finds in its cache is resolved as it was, whatever aliases there are now.
    const cache = result?.cache;
    if (typeof cache === 'object' && cache?.version !== undefined) {
      cache.version += `|${Object.keys(BUILTIN_WORLDS).join(',')}`;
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
  config: BundlerConfig,
  projectDir: string,
  outDirName: string,
): Promise<void> {
  if (!(await installsSdk(projectDir))) {
    return;
  }
  const dir = path.join(projectDir, outDirName);
  const own = config.turbopack?.resolveAlias ?? {};
  const aliases: Record<string, string> = {};
  await mkdir(dir, { recursive: true });
  for (const [name, { file, why }] of Object.entries(BUILTIN_WORLDS)) {
    await writeFile(path.join(dir, file), builtinWorldSource(name, why));
    if (own[name] === undefined) aliases[name] = `./${outDirName}/${file}`;
  }
  config.turbopack = { ...config.turbopack, resolveAlias: { ...own, ...aliases } };
  aliasInWebpack(config, dir);
}
