import { readFileSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compileFunction, runInNewContext } from 'node:vm';

import { buildPaths, type BuildPaths } from './build-paths.ts';
import { jsLiteral } from './codegen.ts';
import { evaluatesInFunction } from './patches/load-manifest.ts';

/**
 * The files Next.js's route modules read from disk at request time, as `(name, contents)` pairs
 * to ship as text modules. Inside the Function they are read back through the virtual file system
 * at `/bundle/<name>`: their build layout, beneath the reserved mount for an external distDir.
 */
export interface TextModule {
  readonly name: string;
  readonly contents: string;
  /** Node Containers need the original bytes where the Worker can omit compiler settings. */
  readonly workerContents?: string | undefined;
  /**
   * For a route's own manifest, the file it was made from; none for a manifest every route reads.
   * The trace of the route whose module reads it names that file, which is how a build that splits
   * its routes across Functions gives it to the Function holding that route alone (`split.ts`).
   */
  readonly routeFile?: string | undefined;
}

const SERVER_FILES_ASSIGNMENT = 'self.__SERVER_FILES_MANIFEST=';

/**
 * Next.js writes its full config to both server manifests unless it filters it for runtime use
 * (`getNextConfigRuntime`). A plugin's loaders and package list can dwarf the rest of the file.
 * Leave those compiler inputs out of the JSON a Worker parses and the script its edge routes load.
 */
export function workerServerFiles(source: string, format: 'script' | 'json'): string | undefined {
  type ServerFiles = Parameters<typeof jsLiteral>[0] & {
    config?: { transpilePackages?: unknown; turbopack?: { rules?: unknown } };
  };
  const script = format === 'script';
  if (script && !source.startsWith(SERVER_FILES_ASSIGNMENT)) return undefined;
  const json = script ? source.slice(SERVER_FILES_ASSIGNMENT.length) : source;
  let manifest: ServerFiles | null;
  try {
    manifest = JSON.parse(json) as ServerFiles | null;
  } catch {
    // A different script format is still Next.js's to load; never evaluate it here.
    return undefined;
  }
  const config = manifest?.config;
  if (config?.transpilePackages === undefined && config?.turbopack?.rules === undefined) {
    return undefined;
  }
  delete config.transpilePackages;
  delete config.turbopack?.rules;
  return script ? SERVER_FILES_ASSIGNMENT + jsLiteral(manifest) : JSON.stringify(manifest);
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walk(full)));
    } else {
      out.push(full);
    }
  }
  return out;
}

/**
 * How Next.js evaluates a client reference manifest at request time, which has changed once.
 * Before 16.5, `runInNewContext`: the script runs in a fresh context that holds only
 * `process.env.NEXT_DEPLOYMENT_ID`, and what Next.js reads back is that whole context, `process`
 * included. From 16.5, `compileFunction`: the script is the body of a function whose `globalThis`
 * is an empty object and whose `process` holds the deployment id alone, and what Next.js reads back
 * is that object, with no `process` on it unless the script put one there.
 */
export type ManifestEvaluation = 'compileFunction' | 'runInNewContext';

const EVALUATOR = 'next/dist/server/load-manifest.external.js';

/**
 * Which of the two the Next.js this project installed does, read once a build off the same file,
 * and by the same test, the `load-manifest` patch reads to choose its rewrite: what the build ships
 * is then what the patched loader in the Function expects to assign.
 */
export async function manifestEvaluationOf(projectDir: string): Promise<ManifestEvaluation> {
  const evaluator = createRequire(path.join(projectDir, 'package.json')).resolve(EVALUATOR);
  return evaluatesInFunction(await readFile(evaluator, 'utf8'))
    ? 'compileFunction'
    : 'runInNewContext';
}

/**
 * A client reference manifest is a script that assigns into `globalThis.__RSC_MANIFEST`. Next.js
 * evaluates it at request time with `node:vm`, the way `evaluation` names, and reads the manifest
 * back off what that evaluation returns. The adapter runs the very same evaluation here, at build
 * time, with the deployment id the Function will be given, and ships what it returns as JSON: the
 * patched loader takes it in place of evaluating (see `patches/load-manifest.ts`). Nothing about
 * the script's shape is assumed — Turbopack has more than one template — only that its result is
 * JSON.
 */
export function evaluateManifestScript(
  source: string,
  deploymentId: string,
  file: string,
  evaluation: ManifestEvaluation,
): string {
  if (source.length === 0) {
    // What Next.js itself throws for an empty manifest (E328).
    throw new Error(`@stayingupwind/adapter: manifest file is empty: ${file}`);
  }
  const environment = { env: { NEXT_DEPLOYMENT_ID: deploymentId } };
  let evaluated: Record<string, unknown>;
  if (evaluation === 'compileFunction') {
    evaluated = {};
    const run = compileFunction(source, ['globalThis', 'process'], {
      filename: file,
    }) as (manifestGlobal: Record<string, unknown>, nodeProcess: typeof environment) => void;
    run(evaluated, environment);
  } else {
    evaluated = { process: environment };
    // eslint-disable-next-line sonarjs/code-eval -- the evaluation Next.js does at request time, done once here
    runInNewContext(source, evaluated, { filename: file });
  }
  assertJson(evaluated, file, '');
  return JSON.stringify(evaluated);
}

const PLAIN_OBJECT = '[object Object]';

/**
 * Fail on anything JSON would drop or alter — `undefined`, a function, a symbol, a bigint, an
 * infinite number, a `Date`, a `Map`, a cycle — rather than ship a manifest that differs from
 * what Next.js would have read. Values from `runInNewContext` come from another realm, so their
 * prototypes cannot be compared with this one's; the tag `Object.prototype.toString` gives is
 * realm-independent.
 */
function assertJson(value: unknown, file: string, at: string, seen = new Set<unknown>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`@stayingupwind/adapter: ${file}: ${at || '.'} is ${value}, not JSON`);
    }
    return;
  }
  if (typeof value !== 'object') {
    throw new TypeError(
      `@stayingupwind/adapter: ${file}: ${at || '.'} is ${typeof value}, not JSON`,
    );
  }
  if (seen.has(value)) {
    throw new TypeError(`@stayingupwind/adapter: ${file}: ${at || '.'} is part of a cycle`);
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      assertJson(item, file, `${at}[${index}]`, seen);
    }
  } else if (Object.prototype.toString.call(value) === PLAIN_OBJECT) {
    for (const [key, item] of Object.entries(value)) {
      assertJson(item, file, `${at}.${key}`, seen);
    }
  } else {
    throw new TypeError(
      `@stayingupwind/adapter: ${file}: ${at || '.'} is ${Object.prototype.toString.call(value)}, not JSON`,
    );
  }
  seen.delete(value);
}

/**
 * The JSON files directly under a directory: the build manifests Next.js reads at request time.
 * Excluded rather than listed, because a manifest Next.js reads without a fallback
 * (`routes-manifest`, `prerender-manifest`, `build-manifest`, `required-server-files`…) that a
 * list left out would fail every route, whereas a file it never reads costs only its bytes;
 * the traces (`*.nft.json`) are the one kind known to be of no use to it.
 */
async function jsonFilesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.isFile() && entry.name.endsWith('.json') && !entry.name.endsWith('.nft.json'),
    )
    .map((entry) => path.join(dir, entry.name));
}

/**
 * The module's name inside the Function: the file's path from the project root, with `/` between
 * segments whatever the build machine's own separator is — the runtime mounts the bundle under
 * POSIX paths, and Next.js reads its manifests by those.
 */
function moduleName(paths: BuildPaths, file: string): string {
  paths.assertDataFile(file);
  const name = paths.moduleName(file);
  if (name === undefined) throw new Error(`manifest outside the build: ${file}`);
  return name;
}

/**
 * What a route's share of `prerender-manifest.json` ends with. The 16.6 canaries write one for each
 * route under `server/manifests`, and its module reads that in place of the build's whole manifest,
 * without a fallback; releases before them have neither the files nor the directory.
 */
const ROUTE_PRERENDER_MANIFEST_SUFFIX = '_prerender-manifest.json';

/**
 * A route's own manifests: what its module reads next to itself, by the module's page and no other
 * (`loadManifests`, `server/route-modules/route-module.ts`).
 */
function routeManifestModule(
  paths: BuildPaths,
  file: string,
  deploymentId: string,
  evaluation: ManifestEvaluation,
): TextModule | undefined {
  if (
    file.endsWith('react-loadable-manifest.json') ||
    file.endsWith(ROUTE_PRERENDER_MANIFEST_SUFFIX)
  ) {
    return {
      name: moduleName(paths, file),
      contents: readFileSync(file, 'utf8'),
      routeFile: file,
    };
  }
  if (file.endsWith('_client-reference-manifest.js')) {
    const name = moduleName(paths, file).replace(/\.js$/u, '.json');
    const source = readFileSync(file, 'utf8');
    return {
      name,
      contents: evaluateManifestScript(source, deploymentId, file, evaluation),
      routeFile: file,
    };
  }
  return undefined;
}

/**
 * Everything under `distDir` a route module may `readFileSync`. `deploymentId` is what the
 * Function's `process.env.NEXT_DEPLOYMENT_ID` will be: the manifests are evaluated with it, the way
 * `evaluation` says the installed Next.js does (`manifestEvaluationOf`).
 */
export async function collectManifests(
  projectDir: string,
  distDir: string,
  deploymentId: string,
  // How the installed Next.js evaluates a manifest, asked of it here when the caller has not.
  evaluation?: ManifestEvaluation,
): Promise<TextModule[]> {
  const form = evaluation ?? (await manifestEvaluationOf(projectDir));
  const paths = buildPaths(projectDir, distDir);
  const files: string[] = [];
  const buildId = path.join(distDir, 'BUILD_ID');
  if (await exists(buildId)) {
    files.push(buildId);
  }
  files.push(...(await jsonFilesIn(distDir)), ...(await jsonFilesIn(path.join(distDir, 'server'))));
  const modules: TextModule[] = [];
  const serverFiles = path.join(distDir, 'required-server-files.json');
  for (const file of files) {
    const name = moduleName(paths, file);
    const contents = await readFile(file, 'utf8');
    const workerContents = file === serverFiles ? workerServerFiles(contents, 'json') : undefined;
    modules.push({ name, contents, ...(workerContents !== undefined && { workerContents }) });
  }
  const routeDirs = ['app', 'pages', 'manifests'].map((dir) => path.join(distDir, 'server', dir));
  for (const routeDir of routeDirs) {
    if (!(await exists(routeDir))) {
      continue;
    }
    const routeFiles = await walk(routeDir);
    for (const file of routeFiles) {
      const module = routeManifestModule(paths, file, deploymentId, form);
      if (module !== undefined) {
        modules.push(module);
      }
    }
  }
  return modules;
}
