import { lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { jsLiteral } from '../codegen.ts';
import { isUnder } from '../fs.ts';
import {
  ChangedRustRouteError,
  type EntryVersion,
  openOwnedEntry,
  type PublishedEntry,
  removeOrphan,
  replaceEntry,
  signedWrapper,
} from './detach-entry.ts';
import { completeGeneration, type GenerationInventory } from './generation.ts';
import {
  collectDependencyDirectories,
  consumesRustInput,
  directoryInputs,
  discoverableAppDirectory,
  fileStamp,
} from './watch-paths.ts';
import { rustRouteKey } from './webpack-assets.ts';

// A compound extension is recognized by Next.js without making *every* .rs file in pages/ a page.
export const RUST_ROUTE_EXTENSION = 'upwind-rust.js';
export const RUST_ROUTE_ENTRY = `route.${RUST_ROUTE_EXTENSION}`;
export const RUST_ROUTES_DIR = '.upwind/rust-routes';
const SOURCE = 'route.rs';

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function sourceStamp(file: string): Promise<string> {
  try {
    const stamp = fileStamp(await lstat(file, { bigint: true }));
    if (stamp !== undefined) return stamp;
  } catch (error) {
    if (!missing(error)) throw error;
  }
  throw new ChangedRustRouteError(`${file} was moved while preparing the route`);
}

/** Cache directories from the checkout must not redirect generated output to another project. */
async function cacheDirectory(directory: string, required: boolean): Promise<boolean> {
  try {
    if ((await lstat(directory)).isDirectory()) return true;
    if (required) throw new Error(`@stayingupwind/adapter: ${directory} must be a real directory`);
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return false;
}

/** Next.js gives the project-root app directory precedence over src/app. */
async function findRustAppDir(projectDir: string): Promise<string | undefined> {
  for (const name of ['app', 'src/app']) {
    const directory = path.join(projectDir, name);
    try {
      if ((await stat(directory)).isDirectory()) {
        const resolved = await realpath(directory);
        return isUnder(await realpath(projectDir), resolved) ? resolved : undefined;
      }
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return undefined;
}

function wrapper(dir: string, modulePath: string, methods: readonly string[]): string {
  const relative = path.relative(dir, modulePath).split(path.sep).join('/');
  const specifier = jsLiteral(relative.startsWith('../') ? relative : `./${relative}`);
  return [
    ...(methods.includes('GET') ? ["import { connection } from 'next/server';", ''] : []),
    ...methods.map((method) => {
      return [
        `export async function ${method}(request, context) {`,
        // Rust can read request data or external state outside Next's dynamic API tracking.
        ...(method === 'GET' ? ['  await connection();'] : []),
        `  const rust = await import(${specifier});`,
        `  return rust.${method}(request, (await context.params) ?? {});`,
        '}',
        '',
      ].join('\n');
    }),
  ].join('\n');
}

export interface RustRouteScan {
  readonly distDir: string;
  readonly generatedDirectories: readonly string[];
  readonly directories: Set<string>;
  readonly inputs: Set<string>;
  readonly sourceInputs: Set<string>;
  readonly sourcePages: string[];
  readonly entries: Map<string, PreparedEntry>;
  readonly recoveryDirectories: Set<string>;
  readonly inputDirectories: Set<string>;
}

interface RustRouteDirectory {
  readonly directory: string;
  readonly sourcePage: string;
  readonly source: boolean;
  readonly entry: boolean;
  readonly conflict?: string;
}

interface Discovery {
  distDir: string;
  extensions: readonly string[];
  directories: Set<string>;
  routes: RustRouteDirectory[];
}

/** Discovery starts at the real app root and appends only directory entries. Reject a
 * path whose ancestor or final component has since been redirected through a symlink. */
async function checkRouteDirectory(directory: string): Promise<void> {
  try {
    if ((await realpath(directory)) === directory) return;
  } catch (error) {
    if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
  }
  throw new ChangedRustRouteError(`${directory} was moved during Rust route preparation`);
}

async function checkSourceAbsent(file: string): Promise<void> {
  try {
    // Directories named route.rs are legitimate App Router segments.
    if (!(await lstat(file)).isDirectory())
      throw new ChangedRustRouteError(`${file} returned during Rust route preparation`);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

async function discover(directory: string, segment: string, discovery: Discovery): Promise<void> {
  const { extensions, directories, routes } = discovery;
  await checkRouteDirectory(directory);
  const files = await readdir(directory, { withFileTypes: true });
  await checkRouteDirectory(directory);
  directories.add(directory);
  const source = files.find((file) => file.name === SOURCE && !file.isDirectory());
  if (source !== undefined && !source.isFile()) {
    throw new Error(
      `@stayingupwind/adapter: ${path.join(directory, SOURCE)} must be a regular Rust source file`,
    );
  }
  if (source !== undefined && extensions.includes('rs')) {
    throw new Error(
      `@stayingupwind/adapter: remove rs from pageExtensions to use ${path.join(directory, SOURCE)}; the adapter registers Rust handlers`,
    );
  }
  const entry = files.some((file) => file.name === RUST_ROUTE_ENTRY && !file.isDirectory());
  if (source !== undefined || entry) {
    const conflict = files.find((file) => {
      const { name } = file;
      // Directories named like source files are App Router segments. The exact wrapper
      // destination is the only directory that can block the generation of this route.
      if (file.isDirectory()) return name === RUST_ROUTE_ENTRY;
      return (
        name !== RUST_ROUTE_ENTRY &&
        (name === 'route.go' ||
          extensions.some(
            (extension) => name === `route.${extension}` || name === `page.${extension}`,
          ))
      );
    });
    routes.push({
      directory,
      // Next's AppPageNormalizer applies this escape even to sourcePage (for a public /_name).
      sourcePage: `${segment.replaceAll('%5F', '_')}/route`,
      source: source !== undefined,
      entry,
      ...(conflict !== undefined && { conflict: conflict.name }),
    });
  }
  for (const child of files) {
    if (child.isDirectory()) {
      const childDir = path.join(directory, child.name);
      if (discoverableAppDirectory(childDir, discovery.distDir))
        await discover(childDir, `${segment}/${child.name}`, discovery);
    }
  }
}

/** Resolve ownership from the files that Next actually routes. An independently running
 * preparation cannot republish a stale process-wide snapshot after a newer scan finishes. */
export async function readRustSourcePages(
  projectDir: string,
  distDir = path.join(projectDir, '.next'),
  extensions: readonly string[] = ['tsx', 'ts', 'jsx', 'js'],
): Promise<ReadonlySet<string>> {
  const pages = new Set<string>();
  const app = await findRustAppDir(projectDir);
  if (app === undefined) return pages;
  const routes: RustRouteDirectory[] = [];
  await discover(app, '', { directories: new Set(), routes, distDir, extensions });
  for (const route of routes) {
    if (!route.source || !route.entry || route.conflict !== undefined) continue;
    const owned = await openOwnedEntry(path.join(route.directory, RUST_ROUTE_ENTRY));
    if (owned === undefined) continue;
    try {
      // The source can be removed while inspecting the wrapper.
      if ((await lstat(path.join(route.directory, SOURCE))).isFile()) pages.add(route.sourcePage);
    } catch (error) {
      if (!missing(error)) throw error;
    } finally {
      await owned.handle.close();
    }
  }
  return pages;
}

export interface PreparedEntry {
  readonly modulePath: string | undefined;
  readonly inventory: GenerationInventory;
  readonly sourceStamp: string;
  readonly failed: boolean;
  readonly content: string;
  readonly inputs: ReadonlySet<string>;
  readonly sourceInputs: readonly string[];
  readonly assetInputs: readonly string[];
  readonly directoryInputs: readonly string[];
}

export interface RustRouteRefresh {
  readonly previous: RustRouteScan;
  /** Rediscover app segments while retaining unaffected source and error wrappers. */
  readonly directoryScan?: boolean;
  /** A failed source exhausted its retry limit; only refresh successful consumers. */
  readonly healthyOnly?: boolean;
  /** Undefined when a change could affect the whole dependency graph. */
  readonly changedPaths: ReadonlySet<string> | undefined;
}

interface Preparation {
  readonly refresh?: RustRouteRefresh | undefined;
  readonly distDir?: string | undefined;
}

interface PrepareOptions {
  readonly projectDir: string;
  readonly cache: string;
  readonly published?: PublishedEntry | undefined;
  readonly development: boolean;
  readonly refresh?: RustRouteRefresh | undefined;
}

/** Cargo may know local path dependencies even when its first build produced no artifact. */
function failedCompilerInputs(
  error: unknown,
  field: 'inputs' | 'sourceInputs' | 'assetInputs',
): string[] {
  if (!(error instanceof Error)) return [];
  const paths: unknown = Reflect.get(error, field);
  if (!Array.isArray(paths)) return [];
  return paths.filter(
    (input: unknown): input is string => typeof input === 'string' && path.isAbsolute(input),
  );
}

async function compileEntry(
  route: RustRouteDirectory,
  options: PrepareOptions,
  prior: PreparedEntry | undefined,
): Promise<Omit<PreparedEntry, 'sourceStamp'>> {
  const sourcePath = path.join(route.directory, SOURCE);
  const outputDir = path.join(options.cache, rustRouteKey(route.sourcePage));
  await cacheDirectory(outputDir, true);
  let modulePath: string | undefined;
  let inventory: GenerationInventory = { directories: [], files: [] };
  let body: string;
  let assetInputs: readonly string[];
  let failed = false;
  const inputs = new Set([sourcePath]);
  let sourceInputs: readonly string[];
  try {
    const { compileRustRoute } = await import('./compiler.ts');
    const built = await compileRustRoute({
      sourcePath,
      projectDir: options.projectDir,
      outputDir,
      development: options.development,
    });
    for (const input of built.inputs) inputs.add(input);
    sourceInputs = built.sourceInputs ?? [];
    assetInputs = built.assetInputs ?? [];
    modulePath = built.modulePath;
    inventory = built.inventory;
    body = wrapper(route.directory, modulePath, built.methods);
  } catch (error) {
    if (!options.development) throw error;
    failed = true;
    // An unsuccessful build can lack its dependency trace. Keep just this handler's known inputs.
    if (prior !== undefined) for (const input of prior.inputs) inputs.add(input);
    for (const input of failedCompilerInputs(error, 'inputs')) inputs.add(input);
    sourceInputs = retainedCompilerInputs(error, prior, 'sourceInputs');
    assetInputs = retainedCompilerInputs(error, prior, 'assetInputs');
    const message = error instanceof Error ? error.message : String(error);
    console.error(`@stayingupwind/adapter: ${sourcePath}: ${message}`);
    body = `throw new Error(${jsLiteral(message)});\nexport function GET() {}\n`;
  }
  return {
    modulePath,
    inventory,
    content: signedWrapper(body),
    inputs,
    sourceInputs,
    assetInputs,
    failed,
    directoryInputs: options.development ? await directoryInputs(inputs) : [],
  };
}

function retainedCompilerInputs(
  error: unknown,
  prior: PreparedEntry | undefined,
  field: 'sourceInputs' | 'assetInputs',
): string[] {
  const inputs = new Set(prior?.[field]);
  for (const input of failedCompilerInputs(error, field)) inputs.add(input);
  return [...inputs];
}

async function reusableEntry(
  cached: PreparedEntry,
  existing: EntryVersion | undefined,
  refresh: RustRouteRefresh | undefined,
): Promise<boolean> {
  const changes = refresh?.changedPaths;
  if (changes === undefined || cached.content !== existing?.content) return false;
  if (cached.failed && refresh?.healthyOnly === true) return true;
  if ((cached.failed && refresh?.directoryScan !== true) || consumesRustInput(cached, changes))
    return false;
  return (
    cached.modulePath === undefined ||
    (await completeGeneration(path.dirname(cached.modulePath), cached.inventory))
  );
}

async function preparedEntry(
  route: RustRouteDirectory,
  options: PrepareOptions,
  existing: EntryVersion | undefined,
): Promise<PreparedEntry> {
  const source = path.join(route.directory, SOURCE);
  const cached = options.refresh?.previous.entries.get(source);
  if (cached !== undefined && (await reusableEntry(cached, existing, options.refresh)))
    return cached;
  const stamp = await sourceStamp(source);
  const built = await compileEntry(route, options, cached);
  if ((await sourceStamp(source)) !== stamp)
    throw new ChangedRustRouteError(`${source} changed during compilation`);
  const file = path.join(route.directory, RUST_ROUTE_ENTRY);
  await checkRouteDirectory(route.directory);
  const identity = await replaceEntry(file, existing, built.content, options);
  try {
    if ((await sourceStamp(source)) === stamp) return { ...built, sourceStamp: stamp };
  } catch (error) {
    if (!(error instanceof ChangedRustRouteError)) throw error;
  }
  throw new ChangedRustRouteError(`${source} changed while publishing its wrapper`, {
    published: { file, identity, content: built.content },
  });
}

function reportRouteConflict(
  source: string,
  conflict: string,
  options: PrepareOptions,
  scan: RustRouteScan,
): void {
  const error = new Error(
    `@stayingupwind/adapter: ${source} conflicts with ${path.basename(conflict)}`,
  );
  if (!options.development) throw error;
  // Watch both files so removing either declaration enables the surviving route.
  scan.inputs.add(source);
  scan.inputs.add(conflict);
  scan.sourceInputs.add(source);
  console.error('@stayingupwind/adapter: cannot prepare Rust route:', error);
}

async function prepareEntry(
  route: RustRouteDirectory,
  options: PrepareOptions,
  scan: RustRouteScan,
): Promise<void> {
  const file = path.join(route.directory, RUST_ROUTE_ENTRY);
  await checkRouteDirectory(route.directory);
  const previous = route.entry ? await openOwnedEntry(file) : undefined;
  try {
    if (!route.source || route.conflict !== undefined) {
      const source = path.join(route.directory, SOURCE);
      await checkRouteDirectory(route.directory);
      if (!route.source) await checkSourceAbsent(source);
      if (previous !== undefined) {
        await removeOrphan(file, previous, options, options.published);
        if (!route.source) await checkSourceAbsent(source);
      }
      if (route.conflict !== undefined && route.source)
        reportRouteConflict(source, path.join(route.directory, route.conflict), options, scan);
      return;
    }
    const built = await preparedEntry(route, options, previous);
    scan.sourcePages.push(route.sourcePage);
    const source = path.join(route.directory, SOURCE);
    scan.entries.set(source, built);
    scan.sourceInputs.add(source);
    for (const input of built.inputs) scan.inputs.add(input);
    for (const input of built.sourceInputs) scan.sourceInputs.add(input);
  } finally {
    await previous?.handle.close();
  }
}

/** An editor's temporary files can deliver rename events without changing the route tree. Real
 * directory or route changes invalidate the previous graph, as does deleting its build cache. */
function refreshFor(
  discovery: Discovery,
  refresh: RustRouteRefresh | undefined,
  existingCache: boolean,
): RustRouteRefresh | undefined {
  if (refresh?.changedPaths === undefined) return refresh;
  if (existingCache && refresh.directoryScan === true) return refresh;
  const previous = refresh.previous;
  const sameDirectories =
    discovery.directories.size === previous.directories.size &&
    [...discovery.directories].every((dir) => previous.directories.has(dir));
  const sources = discovery.routes.filter(
    ({ source, conflict }) => source && conflict === undefined,
  );
  const sameRoutes =
    sources.length === previous.entries.size &&
    sources.every(({ directory }) => previous.entries.has(path.join(directory, SOURCE)));
  return existingCache && sameDirectories && sameRoutes
    ? refresh
    : { previous, changedPaths: undefined };
}

/** Do all source and Cargo work while preparing Next's config. An ordinary request only loads the
 * selected route's compiled module. In dev an invalid edit replaces the previous handler with the
 * compile error so an old successful result is never served as if it were the new code. */
async function prepareOnce(
  projectDir: string,
  extensions: readonly string[],
  development: boolean,
  preparation: Preparation & { published?: PublishedEntry | undefined } = {},
): Promise<RustRouteScan> {
  const { refresh, published } = preparation;
  const distDir =
    refresh?.previous.distDir ?? path.resolve(projectDir, preparation.distDir ?? '.next');
  const scan: RustRouteScan = {
    distDir,
    generatedDirectories: [distDir, path.join(projectDir, RUST_ROUTES_DIR)],
    directories: new Set(),
    inputs: new Set(),
    sourceInputs: new Set(),
    sourcePages: [],
    entries: new Map(),
    recoveryDirectories: new Set(),
    inputDirectories: new Set(),
  };
  const routes: RustRouteDirectory[] = [];
  const app = await findRustAppDir(projectDir);
  const discovery = { extensions, directories: scan.directories, routes, distDir: scan.distDir };
  if (app !== undefined) await discover(app, '', discovery);
  const cache = path.join(projectDir, RUST_ROUTES_DIR);
  const required = routes.some(({ source }) => source);
  const existingCache =
    (await cacheDirectory(path.dirname(cache), required)) &&
    (await cacheDirectory(cache, required));
  if (required && !existingCache) await mkdir(cache, { recursive: true });
  const reuse = refreshFor(discovery, refresh, existingCache);
  for (const route of routes) {
    await prepareEntry(route, { projectDir, cache, development, refresh: reuse, published }, scan);
  }
  if (development) await collectDependencyDirectories(scan);
  return scan;
}

export async function prepareRustRoutes(
  projectDir: string,
  extensions: readonly string[],
  development: boolean,
  preparation: Preparation = {},
): Promise<RustRouteScan> {
  const { refresh } = preparation;
  try {
    return await prepareOnce(projectDir, extensions, development, preparation);
  } catch (error) {
    // A dev server and a build may prepare this same checkout. Rediscover on a concurrent edit
    // so a completed Cargo invocation cannot resurrect a removed route or publish stale code.
    if (!(error instanceof ChangedRustRouteError)) throw error;
    return prepareOnce(projectDir, extensions, development, {
      ...preparation,
      published: error.published,
      // Preserve the failed-build pause if another source moves during the healthy-only pass.
      refresh:
        refresh?.healthyOnly === true
          ? refresh
          : refresh && { previous: refresh.previous, changedPaths: undefined },
    });
  }
}
