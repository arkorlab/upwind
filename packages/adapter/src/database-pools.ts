import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Plugin } from 'rolldown';

import { jsLiteral } from './codegen.ts';

/**
 * The PostgreSQL drivers and the Redis client whose module-scope clients a Function serves one per
 * request (`@stayingupwind/runtime/database-pools`, which says why), and what the build does for
 * them.
 *
 * - `postgres` (postgres.js) and `redis` are left out of the server chunks
 *   (`serverExternalPackages`), as `pg` already is by Next.js's own list, so that the bundler sees
 *   the package being imported: each chunk then names it to the runtime, and the Function bundles
 *   it (`linked-externals.ts`). So is `@redis/client`, which `redis` is made on and other packages
 *   (`@keyv/redis`) import themselves.
 * - Where the Function's bundler resolves either to its entry, it resolves a module of its own
 *   instead, which hands the application the driver with its clients served per request.
 * - postgres.js is the build it publishes for Workers (its `workerd` export, on
 *   `cloudflare:sockets`), the one Cloudflare documents for postgres.js on Workers; and the
 *   `pg-cloudflare` that `pg` loads on Workers is its `workerd` export too, where the default one
 *   is an empty module and `pg` would fail to make a socket. Only these: the `workerd` condition
 *   for every package would change what everything else resolves to.
 * - That build's polyfills are its own but for `process`, `net` and `tls`, which the runtime gives
 *   it (`postgresPolyfills`): the environment it reads libpq's variables from, and a socket that
 *   goes on without TLS where the server declines it and the client prefers it.
 *
 * Only for the Cloudflare target, and only in the Function's bundle: `next build` prerenders on
 * Node.js with the drivers as they are, and a Node.js server keeps its connections across requests.
 * Only postgres.js 3.x (`servedPostgres`).
 */

/**
 * What the drivers are named by — Turbopack links an external as `name-<16 hex digits>` — and how
 * `pg`'s ES module entry and postgres.js's Workers build import their own files this module
 * resolves.
 */
const DRIVER_SPECIFIER =
  /^(?:pg|postgres|pg-cloudflare|@redis\/client)(?:-[0-9a-f]{16})?$|^\.\.\/(?:lib\/index|polyfills)\.js$/u;

/** The id of a module this plugin writes: the driver, its entry file and how it was asked for. */
const SCOPED_PREFIX = '\0upwind-database-pool:';

export type ImportKind = 'import' | 'require';

/**
 * The postgres.js releases served per request: 3.x, whose Workers build is `cf/src` and whose
 * client takes the options another client parsed as they are, sharing its parsers. 4.x is a client
 * of another make — its own Workers entry, and types that each client keeps to itself, so a client
 * made per request would not see the parsers an ORM set on the application's — and is bundled as
 * it resolves.
 */
function servedPostgres(version: string | undefined): boolean {
  return version?.startsWith('3.') === true;
}

/** postgres.js's Workers polyfills, as the runtime amends them (`postgresPolyfills`). */
const POSTGRES_POLYFILLS = 'postgres-polyfills';

interface ScopedModule {
  readonly driver: 'pg' | 'postgres' | 'redis' | typeof POSTGRES_POLYFILLS;
  readonly kind: ImportKind;
  readonly file: string;
}

export interface OwningPackage {
  readonly name: string;
  readonly version: string | undefined;
  readonly directory: string;
  readonly exports: unknown;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The file a package's `exports` gives a Workers runtime for `subpath` (its entry, by default),
 * taking `workerd` over the other conditions as Wrangler's bundler does, and then `import` or
 * `require`, then `default`.
 */
export function workerdTarget(
  exports: unknown,
  kind: ImportKind,
  subpath = '.',
): string | undefined {
  let node: unknown;
  if (isRecord(exports) && Object.hasOwn(exports, subpath)) node = exports[subpath];
  else if (subpath === '.') node = exports;
  for (;;) {
    if (typeof node === 'string') return node;
    if (!isRecord(node)) return undefined;
    const record = node;
    const condition = ['workerd', kind, 'default'].find((name) => record[name] !== undefined);
    if (condition === undefined) return undefined;
    node = record[condition];
  }
}

/** The package a resolved file is part of: its nearest `package.json` that names one. */
export async function owningPackage(
  file: string,
  packages: Map<string, OwningPackage | undefined>,
): Promise<OwningPackage | undefined> {
  const visited: string[] = [];
  let directory = path.dirname(file);
  let found: OwningPackage | undefined;
  for (;;) {
    if (packages.has(directory)) {
      found = packages.get(directory);
      break;
    }
    visited.push(directory);
    try {
      const manifest: unknown = JSON.parse(
        await readFile(path.join(directory, 'package.json'), 'utf8'),
      );
      if (isRecord(manifest) && typeof manifest['name'] === 'string') {
        const { version } = manifest;
        found = {
          name: manifest['name'],
          version: typeof version === 'string' ? version : undefined,
          directory,
          exports: manifest['exports'],
        };
        break;
      }
    } catch {
      // No manifest here, or one without a name (`cjs/package.json`, a `type` alone): keep going.
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  for (const each of visited) packages.set(each, found);
  return found;
}

function scopedId(module: ScopedModule): string {
  return `${SCOPED_PREFIX}${module.driver}:${module.kind}:${module.file}`;
}

function scopedOf(id: string): ScopedModule | undefined {
  if (!id.startsWith(SCOPED_PREFIX)) return undefined;
  const [driver, kind, ...file] = id.slice(SCOPED_PREFIX.length).split(':');
  if (
    (driver !== 'pg' &&
      driver !== 'postgres' &&
      driver !== 'redis' &&
      driver !== POSTGRES_POLYFILLS) ||
    (kind !== 'import' && kind !== 'require')
  )
    return undefined;
  return { driver, kind, file: file.join(':') };
}

/** The source of the module the Function resolves a driver to. */
function scopedSource(module: ScopedModule, scope: string): string {
  const driver = jsLiteral(module.file);
  const runtime = jsLiteral(scope);
  if (module.driver === POSTGRES_POLYFILLS) {
    // Named exports of its own take the place of the same names `export *` brings.
    return `import*as original from ${driver};import*as scope from ${runtime};export*from ${driver};const polyfills=scope.postgresPolyfills(original);export const process=polyfills.process;export const net=polyfills.net;export const tls=polyfills.tls;`;
  }
  if (module.driver === 'pg') {
    // In place of `pg/lib/index.js`, which is CommonJS: its ES module entry imports it too.
    return `"use strict";const scope=require(${runtime});module.exports=scope.scopedPg(require(${driver}));`;
  }
  if (module.driver === 'redis') {
    return `"use strict";const scope=require(${runtime});module.exports=scope.scopedRedis(require(${driver}));`;
  }
  return module.kind === 'import'
    ? `import Postgres from ${driver};import*as scope from ${runtime};export default scope.scopedPostgres(Postgres);`
    : `"use strict";const scope=require(${runtime});const Postgres=require(${driver});module.exports=scope.scopedPostgres(Postgres.default??Postgres);`;
}

/** postgres.js's entry, as the Function resolves it: its Workers build, served per request. */
function postgresEntry(owner: OwningPackage, resolved: string, kind: ImportKind): string | null {
  if (!servedPostgres(owner.version)) return null;
  const target = workerdTarget(owner.exports, kind);
  const file = target === undefined ? resolved : path.join(owner.directory, target);
  return scopedId({ driver: 'postgres', kind, file });
}

/**
 * Resolve the drivers as this module describes, in an app Function's bundle and in the bundle of
 * the ES modules its chunks link (`linked-externals.ts`), so that either way a chunk asks for one —
 * a `require` or an `import()`, by name or by Turbopack's link — it gets the same module.
 */
export function databasePoolsPlugin(): Plugin {
  const scope = fileURLToPath(import.meta.resolve('@stayingupwind/runtime/database-pools'));
  const packages = new Map<string, OwningPackage | undefined>();
  return {
    name: 'upwind-database-pools',
    resolveId: {
      filter: { id: DRIVER_SPECIFIER },
      async handler(source, importer, options) {
        if (importer?.startsWith(SCOPED_PREFIX) === true) return null;
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- Rolldown supplies its plugin context as `this`.
        const resolved = await this.resolve(source, importer, {
          ...options,
          skipSelf: true,
        });
        if (resolved?.external !== false) return null;
        const owner = await owningPackage(resolved.id, packages);
        if (owner === undefined) return null;
        const kind: ImportKind = options.kind === 'require-call' ? 'require' : 'import';
        const relative = path.relative(owner.directory, resolved.id).split(path.sep).join('/');
        if (relative === 'cf/polyfills.js' && owner.name === 'postgres') {
          return scopedId({
            driver: POSTGRES_POLYFILLS,
            kind: 'import',
            file: resolved.id,
          });
        }
        if (owner.name === 'pg-cloudflare') {
          const target = workerdTarget(owner.exports, kind);
          return target === undefined ? null : path.join(owner.directory, target);
        }
        if (relative === 'lib/index.js' && owner.name === 'pg') {
          return scopedId({ driver: 'pg', kind: 'require', file: resolved.id });
        }
        // By the name it was asked for by, not by `relative`: the package is published with a second
        // manifest in its `dist/`, next to its entry.
        if (owner.name === '@redis/client' && !source.startsWith('.')) {
          return scopedId({ driver: 'redis', kind: 'require', file: resolved.id });
        }
        return owner.name === 'postgres' ? postgresEntry(owner, resolved.id, kind) : null;
      },
    },
    load: {
      filter: { id: /^\0upwind-database-pool:/u },
      handler(id) {
        const module = scopedOf(id);
        return module === undefined ? null : scopedSource(module, scope);
      },
    },
  };
}

/** The part of the config this module touches, as Next.js declares it. */
export interface ExternalPackagesConfig {
  serverExternalPackages?: string[] | undefined;
  transpilePackages?: string[] | undefined;
}

/** What Next.js's own list does not leave out of the server chunks. */
const EXTERNALIZED = ['postgres', 'redis', '@redis/client'];

/**
 * Leave packages out of the server chunks, for the Function's bundler to resolve itself. Not where
 * the project lists one already, nor where it transpiles one: Next.js refuses a package listed both
 * ways, and a transpiled package is bundled into the chunks whatever is said here.
 */
export function externalizePackages(
  config: ExternalPackagesConfig,
  packages: readonly string[],
): void {
  const own = config.serverExternalPackages ?? [];
  const added = packages.filter(
    (name) => !own.includes(name) && config.transpilePackages?.includes(name) !== true,
  );
  if (added.length > 0) config.serverExternalPackages = [...own, ...added];
}

/**
 * Leave the drivers out of the server chunks, for the Function's bundler to resolve as above:
 * whatever release the project directory resolves, if any, since a workspace package's own copy
 * is linked under a name of its own (`postgres-<hash>`) and resolved as each copy it is
 * (`servedPostgres`), and a project that imports none links none.
 */
export function externalizeDatabaseDrivers(config: ExternalPackagesConfig): void {
  externalizePackages(config, EXTERNALIZED);
}
