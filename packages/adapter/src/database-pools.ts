import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Plugin, RolldownMagicString } from 'rolldown';

import { jsLiteral } from './codegen.ts';
import { CHANGED_FILES, changeOf, SSH2_ADDON_LOADS } from './driver-changes.ts';

/**
 * The database drivers whose module-scope clients a Function serves one per request
 * (`@stayingupwind/runtime/database-pools`, which says why), and what the build does for them.
 *
 * - They are left out of the server chunks (`serverExternalPackages`), as `pg`, `mongodb` and
 *   `mongoose` already are by Next.js's own list, so that the bundler sees the package being
 *   imported: each chunk then names it to the runtime, and the Function bundles it
 *   (`linked-externals.ts`). So is `@redis/client`, which `redis` is made on and other packages
 *   (`@keyv/redis`) import themselves; `sequelize`, whose pool is a package of its own that it would
 *   take into the chunks with it (`sequelize-pool`); and what else is changed by `driver-changes.ts`.
 * - Where the Function's bundler resolves `postgres` (postgres.js), `pg`, `@neondatabase/serverless`
 *   or `@redis/client` to its entry, it resolves a module of its own instead, which hands the
 *   application the driver with its clients served per request. Of the others, the file that has the
 *   class of a pool or a client is changed as it is loaded (`driver-changes.ts`), since the rest of
 *   the package takes the class from it, and so do the packages on top: Drizzle, Kysely, TypeORM,
 *   Sequelize, knex, Mongoose, BullMQ, `@vercel/postgres`.
 * - postgres.js is the build it publishes for Workers (its `workerd` export, on
 *   `cloudflare:sockets`), the one Cloudflare documents for postgres.js on Workers; and the
 *   `pg-cloudflare` that `pg` loads on Workers is its `workerd` export too, where the default one
 *   is an empty module and `pg` would fail to make a socket. Turso's client is the one it publishes
 *   for the web, as its `workerd` export is: the one for Node.js loads a native addon as it starts,
 *   for a database in a file, whichever database it is then given. Only these: the `workerd`
 *   condition for every package would change what everything else resolves to.
 * - The polyfills of that build of postgres.js 3 are its own but for `process`, `net` and `tls`,
 *   which the runtime gives it (`postgresPolyfills`): the environment it reads libpq's variables
 *   from, and a socket that goes on without TLS where the server declines it and the client prefers
 *   it.
 *
 * Only for the Cloudflare target, and only in the Function's bundle: `next build` prerenders on
 * Node.js with the drivers as they are, and a Node.js server keeps its connections across requests.
 */

/**
 * What the drivers are named by, as Turbopack links an external: `name-<16 hex digits>`; and how
 * `pg`'s ES module entry and postgres.js's Workers build import their own files this module
 * resolves.
 */
const DRIVER_SPECIFIERS = [
  /^(?:@neondatabase\/serverless|@redis\/client|mariadb|pg|pg-cloudflare|postgres)(?:-[0-9a-f]{16})?$/u,
  /^@libsql\/client(?:-[0-9a-f]{16})?(?:\/node)?$/u,
  /^mariadb(?:-[0-9a-f]{16})?\/callback$/u,
  /^\.\.\/(?:lib\/index|polyfills)\.js$/u,
];

/** The id of a module this plugin writes: the driver, its entry file and how it was asked for. */
const SCOPED_PREFIX = '\0upwind-database-pool:';

export type ImportKind = 'import' | 'require';

/**
 * The postgres.js releases served per request, by their Workers build. That of 3.x is `cf/src`, and
 * its client takes the options another client parsed as they are, sharing its parsers. That of 4.x
 * is `src/cf.js`, and each client makes types of its own, with the `Types` of the module next to
 * it, which the runtime gives the clients of all requests. A later one is bundled as it resolves.
 */
const POSTGRES = 'postgres';
const POSTGRES_WITH_TYPES = 'postgres-types';

/** postgres.js's Workers polyfills, as the runtime amends them (`postgresPolyfills`). */
const POSTGRES_POLYFILLS = 'postgres-polyfills';

const DRIVERS = ['neon', 'pg', POSTGRES, POSTGRES_POLYFILLS, POSTGRES_WITH_TYPES, 'redis'] as const;

interface ScopedModule {
  readonly driver: (typeof DRIVERS)[number];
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
  const [name, kind, ...file] = id.slice(SCOPED_PREFIX.length).split(':');
  const driver = DRIVERS.find((each) => each === name);
  if (driver === undefined || (kind !== 'import' && kind !== 'require')) return undefined;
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
  if (module.driver === 'neon' && module.kind === 'import') {
    // An export of its own takes the place of the same name `export *` brings.
    return `import*as neon from ${driver};import*as scope from ${runtime};export*from ${driver};export const Pool=scope.scopedPgPool(neon.Pool);`;
  }
  if (module.driver === 'pg' || module.driver === 'neon') {
    // In place of `pg/lib/index.js`, which is CommonJS: its ES module entry imports it too.
    return `"use strict";const scope=require(${runtime});module.exports=scope.scopedPg(require(${driver}));`;
  }
  if (module.driver === 'redis') {
    return `"use strict";const scope=require(${runtime});module.exports=scope.scopedRedis(require(${driver}));`;
  }
  if (module.driver === POSTGRES_WITH_TYPES) {
    const types = jsLiteral(path.join(path.dirname(module.file), 'types.js'));
    return `import Postgres from ${driver};import*as types from ${types};import*as scope from ${runtime};export*from ${driver};export default scope.scopedPostgres(Postgres,types.Types);`;
  }
  return module.kind === 'import'
    ? `import Postgres from ${driver};import*as scope from ${runtime};export default scope.scopedPostgres(Postgres);`
    : `"use strict";const scope=require(${runtime});const Postgres=require(${driver});module.exports=scope.scopedPostgres(Postgres.default??Postgres);`;
}

/** postgres.js, as the Function resolves it: its Workers build, served per request. */
function postgresEntry(
  { directory, exports, version }: OwningPackage,
  resolved: string,
  kind: ImportKind,
): string | null {
  if (resolved === path.join(directory, 'cf', 'polyfills.js')) {
    return scopedId({ driver: POSTGRES_POLYFILLS, kind: 'import', file: resolved });
  }
  const [major] = version?.split('.') ?? [];
  if (major !== '3' && major !== '4') return null;
  const target = workerdTarget(exports, kind);
  const file = target === undefined ? resolved : path.join(directory, target);
  return scopedId({ driver: major === '3' ? POSTGRES : POSTGRES_WITH_TYPES, kind, file });
}

/** A package's build for Workers: what its export `subpath` gives them. */
function workersBuild(
  { directory, exports }: OwningPackage,
  kind: ImportKind,
  subpath: string,
): string | null {
  const target = workerdTarget(exports, kind, subpath);
  return target === undefined ? null : path.join(directory, target);
}

/** What the Function resolves `source` to, where that is not the file `resolved` it is asked by. */
function driverEntry(
  source: string,
  owner: OwningPackage,
  resolved: string,
  kind: ImportKind,
): string | null {
  switch (owner.name) {
    case '@libsql/client': {
      return workersBuild(owner, kind, './web');
    }
    case '@neondatabase/serverless': {
      return source.startsWith('.') ? null : scopedId({ driver: 'neon', kind, file: resolved });
    }
    case '@redis/client': {
      // By the name it was asked for by, not by its file: the package is published with a second
      // manifest in its `dist/`, next to its entry.
      return source.startsWith('.')
        ? null
        : scopedId({ driver: 'redis', kind: 'require', file: resolved });
    }
    case 'mariadb': {
      // Its bundle for `require` is minified, with the pool in it.
      const module = /[\\/]dist[\\/](?<entry>callback|promise)\.cjs$/u.exec(resolved);
      const entry = module?.groups?.['entry'];
      return entry === undefined ? null : path.join(owner.directory, `${entry}.js`);
    }
    case 'pg': {
      return resolved === path.join(owner.directory, 'lib', 'index.js')
        ? scopedId({ driver: 'pg', kind: 'require', file: resolved })
        : null;
    }
    case 'pg-cloudflare': {
      return workersBuild(owner, kind, '.');
    }
    case POSTGRES: {
      return postgresEntry(owner, resolved, kind);
    }
    default: {
      return null;
    }
  }
}

/** The runtime's module with what the packages are served by. */
function scopeModule(): string {
  return fileURLToPath(import.meta.resolve('@stayingupwind/runtime/database-pools'));
}

/** Changes the files of packages that `files` names, as `driver-changes.ts` has each. */
function changing(
  files: readonly RegExp[],
  packages: Map<string, OwningPackage | undefined>,
): Pick<Plugin, 'transform'> {
  const scope = jsLiteral(scopeModule());
  return {
    transform: {
      filter: { id: [...files] },
      async handler(code, id) {
        const owner = await owningPackage(id, packages);
        if (owner === undefined) return null;
        const file = path.relative(owner.directory, id).split(path.sep).join('/');
        const change = changeOf(owner, file);
        if (change === undefined) return null;
        return { code: change(new RolldownMagicString(code), scope) };
      },
    },
  };
}

/**
 * Resolve the drivers as this module describes, in an app Function's bundle and in the bundle of
 * the ES modules its chunks link (`linked-externals.ts`), so that either way a chunk asks for one —
 * a `require` or an `import()`, by name or by Turbopack's link — it gets the same module.
 */
export function databasePoolsPlugin(): Plugin {
  const scope = scopeModule();
  const packages = new Map<string, OwningPackage | undefined>();
  return {
    name: 'upwind-database-pools',
    resolveId: {
      filter: { id: DRIVER_SPECIFIERS },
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
        return driverEntry(source, owner, resolved.id, kind);
      },
    },
    ...changing(CHANGED_FILES, packages),
    load: {
      filter: { id: /^\0upwind-database-pool:/u },
      handler(id) {
        const module = scopedOf(id);
        return module === undefined ? null : scopedSource(module, scope);
      },
    },
  };
}

/**
 * ssh2 without its addons, for the analysis that says which addons a Node Container has to have
 * (`node-proof.ts`). That one is only read: the Container carries ssh2 as it is published, and each
 * addon the install compiled, which ssh2 loads there.
 */
export function ssh2AddonsPlugin(): Plugin {
  return { name: 'upwind-ssh2-addons', ...changing([SSH2_ADDON_LOADS], new Map()) };
}

/** The part of the config this module touches, as Next.js declares it. */
export interface ExternalPackagesConfig {
  serverExternalPackages?: string[] | undefined;
  transpilePackages?: string[] | undefined;
}

/** What Next.js's own list does not leave out of the server chunks. */
const EXTERNALIZED = [
  '@neondatabase/serverless',
  'bluebird',
  'bottleneck',
  'es6-promise',
  'ioredis',
  'mariadb',
  'mysql2',
  'nodemailer',
  'p-queue',
  'postgres',
  'redis',
  '@redis/client',
  'rsvp',
  'sequelize',
  'ssh2',
  'undici',
];

/**
 * Leave the drivers out of the server chunks, for the Function's bundler to resolve as above:
 * whatever release the project directory resolves, if any, since a workspace package's own copy
 * is linked under a name of its own (`postgres-<hash>`) and resolved as each copy it is
 * (`postgresEntry`), and a project that imports none links none. Not where the project transpiles
 * one: Next.js refuses a package listed both ways, and a transpiled package is bundled into the
 * chunks whatever is said here.
 */
export function externalizeDatabaseDrivers(
  config: ExternalPackagesConfig,
  packages: readonly string[] = EXTERNALIZED,
): void {
  const own = config.serverExternalPackages ?? [];
  const drivers = packages.filter(
    (name) => !own.includes(name) && config.transpilePackages?.includes(name) !== true,
  );
  if (drivers.length > 0) config.serverExternalPackages = [...own, ...drivers];
}
