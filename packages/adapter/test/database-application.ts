import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { rolldown } from 'rolldown';
import { expect } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import {
  bundleLinkedExternals,
  linkedModuleBanner,
  linkedModuleName,
} from '../src/linked-externals.ts';
import { WasmCollector } from '../src/wasm.ts';
import { bundledApp } from './bundled-app.ts';

/**
 * An application on databases, as a Function carries it and workerd runs it: what a suite of the
 * clients that are served per request (`src/database-pools.ts`) asks its questions of.
 */

const ADAPTER_MODULES = fileURLToPath(new URL('../node_modules', import.meta.url));
export const REQUEST_TIMEOUT_MS = 10_000;
const WAIT_STEP_MS = 20;
const WAIT_ATTEMPTS = 250;

function runtimeModule(name: string): string {
  return fileURLToPath(new URL(`../../runtime/src/${name}.ts`, import.meta.url));
}

/** The runtime's request context, whose `afterResponse` is what `after()` reaches. */
export const REQUEST_CONTEXT = runtimeModule('request-context');

/** How a Function's bundle reaches the drivers: either way the build has it carry them. */
export type Pipeline = 'app bundle' | 'linked modules';

export const PIPELINES: readonly Pipeline[] = ['app bundle', 'linked modules'];

export interface DatabaseApplication {
  /** A module that answers each path with what its `route(pathname)` makes. */
  readonly source: string;
  /** The drivers it imports, by the name it has each by: the name this package has it by. */
  readonly drivers: Readonly<Record<string, string>>;
  /** Where its servers are, by what its source names each. */
  readonly servers: Readonly<Record<`__${string}_URL__`, string>>;
  /** What it has in its environment. */
  readonly environment?: Readonly<Record<string, string>>;
}

export interface Answer {
  readonly status: number;
  readonly body: unknown;
}

export interface RunningApplication {
  get(pathname: string): Promise<Answer>;
  /** Asks for `pathname` for a visitor who leaves after so many milliseconds. */
  leave(pathname: string, after: number): Promise<void>;
  close(): Promise<void>;
}

/** What the runtime has ready before any of the application is evaluated (`environment.ts`). */
const INSTALLED: ReadonlyMap<string, string> = new Map([
  ['builtin-arguments', 'installBuiltinArguments'],
  ['client-requests', 'installClientRequests'],
  ['connecting-sockets', 'installConnectingSockets'],
  ['debug-lines', 'installDebugLines'],
  ['event-handlers', 'installEventHandlers'],
  ['named-hosts', 'installNamedHosts'],
  ['tls-connections', 'installTlsConnections'],
]);

const ENVIRONMENT = [...INSTALLED]
  .map(
    ([name, install]) =>
      `import { ${install} } from ${JSON.stringify(runtimeModule(name))};\n${install}();\n`,
  )
  .join('');

/** Where the application's modules find the request they are evaluated in, if in any. */
const CONTEXT = `
import { installRequestContext } from ${JSON.stringify(REQUEST_CONTEXT)};
installRequestContext();
`;

/** A request is served inside the runtime's request context, as a Function serves it. */
const ENTRY = `
import './context.mjs';
import { route } from './routes.mjs';
import { afterResponse, withRequestContext } from ${JSON.stringify(REQUEST_CONTEXT)};

export async function handle(request, ctx) {
  const context = {
    headers: {},
    url: request.url,
    afterResponse,
    waitUntil: (pending) => ctx.waitUntil(pending),
  };
  try {
    return await withRequestContext(context, async () =>
      Response.json(await route(new URL(request.url).pathname)),
    );
  } catch (error) {
    return Response.json({ error: String(error?.stack ?? error) }, { status: 500 });
  }
}
`;

interface WorkerModule {
  readonly type: 'ESModule' | 'CommonJS';
  readonly path: string;
  readonly contents: string;
}

function definitions({ servers }: DatabaseApplication): Record<string, string> {
  return Object.fromEntries(
    Object.entries(servers).map(([name, url]) => [name, JSON.stringify(url)]),
  );
}

/**
 * The application with the drivers bundled into it, as they are where a chunk requires them: every
 * driver that is CommonJS, and each of a webpack build.
 */
async function viaAppBundle(
  root: string,
  entry: string,
  application: DatabaseApplication,
): Promise<WorkerModule[]> {
  const { code } = await bundledApp(root, entry, definitions(application));
  return [{ type: 'CommonJS', path: '/bundle/application.cjs', contents: code }];
}

/** The package a specifier names, with its scope, and the file of it, where it names one. */
function packageAndFile(specifier: string): readonly [name: string, ...file: string[]] {
  const [first = '', ...rest] = specifier.split('/');
  if (!first.startsWith('@')) return [first, ...rest];
  const [name = '', ...file] = rest;
  return [`${first}/${name}`, ...file];
}

/** The name Turbopack links a package under in `.next/node_modules`, as a chunk imports it. */
function linkedName(specifier: string): string {
  const [name, ...file] = packageAndFile(specifier);
  return [`${name}-0123456789abcdef`, ...file].join('/');
}

/** Installs a package at `link`, which may be in the directory of a scope. */
async function linkPackage(target: string, link: string): Promise<void> {
  await mkdir(path.dirname(link), { recursive: true });
  await symlink(target, link);
}

/**
 * The drivers as a Turbopack build links those that are ES modules — each imported by the chunks
 * under its linked name, and bundled by the Function's linked-module bundler — and the application
 * importing them so.
 */
async function viaLinkedModules(
  root: string,
  entry: string,
  application: DatabaseApplication,
): Promise<WorkerModule[]> {
  // What the application imports of its drivers, a file of one (`mysql2/promise`) as well.
  const imported = new Set<string>();
  const isLinked = (specifier: string): boolean => {
    const [name] = packageAndFile(specifier);
    return Object.hasOwn(application.drivers, name);
  };
  await using bundle = await rolldown({
    cwd: root,
    input: entry,
    platform: 'node',
    external: (specifier) => {
      const linked = isLinked(specifier);
      if (linked) imported.add(specifier);
      return linked || specifier.startsWith('node:');
    },
    transform: { define: definitions(application) },
  });
  const { output } = await bundle.generate({
    format: 'esm',
    codeSplitting: false,
    paths: (id) => (isLinked(id) ? `./${linkedModuleName(linkedName(id))}` : id),
  });

  const distDir = path.join(root, '.next');
  await mkdir(path.join(distDir, 'server', 'chunks'), { recursive: true });
  for (const name of Object.keys(application.drivers)) {
    await linkPackage(
      path.join(root, 'node_modules', name),
      path.join(distDir, 'node_modules', linkedName(name)),
    );
  }
  const drivers = await bundleLinkedExternals({
    projectDir: root,
    files: [],
    wasm: new WasmCollector(),
    distDir,
    workDir: path.join(root, 'work'),
    kind: 'app',
    ids: [...imported].map((specifier) => linkedName(specifier)),
  });
  if (drivers === undefined) throw new Error('nothing linked');

  // Nothing the Function would refuse: built-ins, and Workers' own `cloudflare:sockets`.
  const { externals, unresolved } = drivers.trace;
  const refused = [...externals, ...(unresolved ?? [])].filter(
    (name) => !isBuiltin(name) && name !== 'cloudflare:sockets',
  );

  expect(refused).toStrictEqual([]);

  const modules = await Promise.all(
    drivers.modules.map(async (module): Promise<WorkerModule> => {
      return {
        type: 'ESModule',
        path: path.posix.join('/bundle', module.name),
        contents: await readFile(module.file, 'utf8'),
      };
    }),
  );
  const contents = `${linkedModuleBanner('application.mjs')}\n${output[0].code}`;
  return [{ type: 'ESModule', path: '/bundle/application.mjs', contents }, ...modules];
}

/** The runtime's part, in a module of its own ahead of the application, as a Function has it. */
async function environmentModule(root: string): Promise<WorkerModule> {
  const input = path.join(root, 'environment.mjs');
  await writeFile(input, ENVIRONMENT);
  await using bundle = await rolldown({ cwd: root, input, platform: 'node', external: /^node:/u });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  return { type: 'ESModule', path: '/bundle/environment.mjs', contents: output[0].code };
}

/** The application's modules, the first of which has its `handle`. */
async function bundled(
  root: string,
  pipeline: Pipeline,
  application: DatabaseApplication,
): Promise<WorkerModule[]> {
  // Drizzle as well, which is part of the application's own chunks.
  const packages = { 'drizzle-orm': 'drizzle-orm', ...application.drivers };
  for (const [name, copy] of Object.entries(packages)) {
    await linkPackage(path.join(ADAPTER_MODULES, copy), path.join(root, 'node_modules', name));
  }
  await writeFile(path.join(root, 'context.mjs'), CONTEXT);
  await writeFile(path.join(root, 'routes.mjs'), application.source);
  const entry = path.join(root, 'application.mjs');
  await writeFile(entry, ENTRY);
  return pipeline === 'app bundle'
    ? await viaAppBundle(root, entry, application)
    : await viaLinkedModules(root, entry, application);
}

/** The Worker an application is, by which it is bound to itself. */
const NAME = 'databases';

/** What a request says of a visitor who leaves: after how many milliseconds. */
const LEAVES_AFTER = 'x-leaves-after';

function mainModule({ path: application }: WorkerModule): WorkerModule {
  const contents = `
import './environment.mjs';
import * as application from ${JSON.stringify(`./${path.posix.basename(application)}`)};
const { handle } = application.default ?? application;
export default {
  async fetch(request, env, ctx) {
    const leaves = request.headers.get('${LEAVES_AFTER}');
    if (leaves === null) return await handle(request, ctx);
    // As the edge asks a Function, by its binding: what it asked ends with the visitor's request.
    const signal = AbortSignal.timeout(Number(leaves));
    const answer = env.FUNCTION.fetch(request.url, { signal });
    return Response.json(await answer.then(() => 'answered', () => 'left'));
  },
};
`;
  return { type: 'ESModule', path: '/bundle/main.mjs', contents };
}

/** Bundles an application, by way of `pipeline`, and has workerd serve it. */
export async function startApplication(
  pipeline: Pipeline,
  application: DatabaseApplication,
): Promise<RunningApplication> {
  const root = await mkdtemp(path.join(tmpdir(), 'upwind-databases-'));
  let runtime: Miniflare | undefined;
  /** Whatever of it was made, even where a step failed. */
  const close = async (): Promise<void> => {
    try {
      await runtime?.dispose();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  try {
    const modules = await bundled(root, pipeline, application);
    const [first] = modules;
    if (first === undefined) throw new Error('no application');
    const started = new Miniflare(
      convertV4MiniflareOptions({
        name: NAME,
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [mainModule(first), await environmentModule(root), ...modules],
        bindings: { ...application.environment },
        serviceBindings: { FUNCTION: NAME },
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
    runtime = started;
    // Waited for here, or the first request would, on the time of whichever test makes it.
    await started.ready;
    const ask = async (pathname: string, headers = {}): Promise<Answer> => {
      const response = await started.dispatchFetch(`https://app.test${pathname}`, {
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { status: response.status, body: await response.json() };
    };
    const leave = async (pathname: string, after: number): Promise<void> => {
      const answer = await ask(pathname, { [LEAVES_AFTER]: String(after) });

      expect(answer).toStrictEqual({ status: 200, body: 'left' });
    };
    return { get: (pathname) => ask(pathname), leave, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Waits for what a request does once it has answered, as a server hears of it. */
export async function wait(condition: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt += 1) {
    if (condition()) return;
    await sleep(WAIT_STEP_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
}
