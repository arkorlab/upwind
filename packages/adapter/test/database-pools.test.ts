import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { rolldown } from 'rolldown';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { appBundleOptions, type AppBundleSinks } from '../src/app-bundle.ts';
import { externalizeDatabaseDrivers, workerdTarget } from '../src/database-pools.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleLinkedExternals, linkedModuleBanner } from '../src/linked-externals.ts';
import { FUNCTION_BANNER } from '../src/patches/banner.ts';
import { WasmCollector } from '../src/wasm.ts';
import { type PostgresWire, startPostgresWire } from './postgres-wire.ts';

const ADAPTER_MODULES = fileURLToPath(new URL('../node_modules', import.meta.url));
const REQUEST_CONTEXT = fileURLToPath(
  new URL('../../runtime/src/request-context.ts', import.meta.url),
);
const REQUEST_TIMEOUT_MS = 10_000;
const WAIT_STEP_MS = 20;
const WAIT_ATTEMPTS = 250;

/**
 * An application as one written for Node.js has it: each driver's client made once, at module
 * scope, and Drizzle over each. A request is served inside the runtime's request context, as a
 * Function serves it, and `afterResponse` is what `after()` reaches.
 */
const APPLICATION = `
import postgres from 'postgres';
import pg from 'pg';
import { sql as query } from 'drizzle-orm';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { afterResponse, installRequestContext, withRequestContext } from ${JSON.stringify(REQUEST_CONTEXT)};

installRequestContext();
const sql = postgres(__DATABASE_URL__, { max: 2 });
const postgresDb = drizzlePostgres(sql);
const pool = new pg.Pool({ connectionString: __DATABASE_URL__ });
const poolErrors = [];
pool.on('error', (error) => poolErrors.push(String(error)));
const pgDb = drizzlePg(pool);

async function route(pathname) {
  switch (pathname) {
    case '/postgres': {
      const rows = await postgresDb.execute(query\`select 1 as one\`);
      afterResponse(async () => {
        await postgresDb.execute(query\`select 2 as two\`);
      });
      return [...rows];
    }
    case '/postgres-transaction':
      return [...(await postgresDb.transaction((tx) => tx.execute(query\`select 4 as four\`)))];
    case '/pg': {
      const { rows } = await pgDb.execute(query\`select 3 as three\`);
      const direct = await pool.query('select 5 as five');
      return { rows, direct: direct.rows, isPool: pool instanceof pg.Pool, poolErrors };
    }
    case '/pg-transaction':
      return (await pgDb.transaction((tx) => tx.execute(query\`select 6 as six\`))).rows;
    case '/statics':
      return {
        postgresError: typeof postgres.PostgresError,
        camel: postgres.toCamel('a_b'),
        begin: typeof sql.begin,
        max: sql.options.max,
        callable: typeof sql,
      };
    default:
      return null;
  }
}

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

/** How a Function's bundle reaches the drivers: either way the build has it carry them. */
type Pipeline = 'app bundle' | 'linked modules';

/** The names Turbopack links the drivers under in `.next/node_modules`, as a chunk imports them. */
const LINKED: Readonly<Record<string, string>> = {
  postgres: 'postgres-0123456789abcdef',
  pg: 'pg-0123456789abcdef',
};

interface WorkerModule {
  readonly type: 'ESModule' | 'CommonJS';
  readonly path: string;
  readonly contents: string;
}

function emptySinks(): AppBundleSinks {
  return { patches: [], stubs: [], externals: new Set(), wasm: [], linked: new Set() };
}

/**
 * The application with the drivers bundled into it, as `app.cjs` is bundled — with the app
 * bundle's own options — where a chunk requires them (a webpack build, a CommonJS dependency).
 */
async function viaAppBundle(root: string, entry: string, define: string): Promise<WorkerModule[]> {
  const options = appBundleOptions(
    root,
    entry,
    {
      patch: {
        projectDir: root,
        distDir: path.join(root, '.next'),
        chunks: [],
        instrumentation: undefined,
        wasm: [],
      },
      wasm: new WasmCollector(),
    },
    emptySinks(),
  );
  await using bundle = await rolldown({
    ...options,
    transform: {
      ...options.transform,
      define: { ...options.transform?.define, __DATABASE_URL__: define },
    },
  });
  const { output } = await bundle.generate({
    format: 'cjs',
    codeSplitting: false,
    banner: FUNCTION_BANNER,
  });
  return [{ type: 'CommonJS', path: '/bundle/application.cjs', contents: output[0].code }];
}

/**
 * The drivers as a Turbopack build links them — ES modules the chunks import by their linked names,
 * bundled by the Function's linked-module bundler — and the application importing them so.
 */
async function viaLinkedModules(
  root: string,
  entry: string,
  define: string,
): Promise<WorkerModule[]> {
  const distDir = path.join(root, '.next');
  await mkdir(path.join(distDir, 'server', 'chunks'), { recursive: true });
  await mkdir(path.join(distDir, 'node_modules'), { recursive: true });
  for (const [name, linked] of Object.entries(LINKED)) {
    await symlink(path.join(ADAPTER_MODULES, name), path.join(distDir, 'node_modules', linked));
  }
  const drivers = await bundleLinkedExternals({
    projectDir: root,
    files: [],
    distDir,
    workDir: path.join(root, 'work'),
    kind: 'app',
    ids: Object.values(LINKED),
  });
  if (drivers === undefined) throw new Error('nothing linked');

  // Nothing the Function would refuse: built-ins, and Workers' own `cloudflare:sockets`.
  expect(drivers.trace.externals.filter((name) => !isBuiltin(name))).toStrictEqual([]);
  expect(drivers.trace.unresolved).toStrictEqual([]);

  await using bundle = await rolldown({
    cwd: root,
    input: entry,
    platform: 'node',
    external: [/^node:/u, ...Object.keys(LINKED)],
    transform: { define: { __DATABASE_URL__: define } },
  });
  const { output } = await bundle.generate({
    format: 'esm',
    codeSplitting: false,
    paths: (id) => {
      const linked = LINKED[id];
      return linked === undefined ? id : `./${linked}`;
    },
  });
  const modules = await Promise.all(
    drivers.modules.map(async (module): Promise<WorkerModule> => {
      return {
        type: 'ESModule',
        path: path.posix.join('/bundle', module.name),
        contents: await readFile(module.file, 'utf8'),
      };
    }),
  );
  const application = `${linkedModuleBanner('application.mjs')}\n${output[0].code}`;
  return [{ type: 'ESModule', path: '/bundle/application.mjs', contents: application }, ...modules];
}

async function bundled(
  root: string,
  pipeline: Pipeline,
  databaseUrl: string,
): Promise<WorkerModule[]> {
  const entry = path.join(root, 'application.mjs');
  await writeFile(entry, APPLICATION);
  const define = JSON.stringify(databaseUrl);
  return pipeline === 'app bundle'
    ? await viaAppBundle(root, entry, define)
    : await viaLinkedModules(root, entry, define);
}

function mainModule(application: string): string {
  return `
import * as application from ${JSON.stringify(application)};
const { handle } = application.default ?? application;
export default { fetch: (request, env, ctx) => handle(request, ctx) };
`;
}

async function wait(condition: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt += 1) {
    if (condition()) return;
    await sleep(WAIT_STEP_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('workerdTarget', () => {
  it("takes a package's workerd export over the other conditions, by how it is imported", () => {
    const postgres = {
      types: './types/index.d.ts',
      bun: './src/index.js',
      workerd: './cf/src/index.js',
      import: './src/index.js',
      default: './cjs/src/index.js',
    };
    const pgCloudflare = {
      '.': {
        workerd: { import: './esm/index.mjs', require: './dist/index.js' },
        default: './dist/empty.js',
      },
      './package.json': './package.json',
    };

    expect(workerdTarget(postgres, 'import')).toBe('./cf/src/index.js');
    expect(workerdTarget(postgres, 'require')).toBe('./cf/src/index.js');
    expect(workerdTarget(pgCloudflare, 'import')).toBe('./esm/index.mjs');
    expect(workerdTarget(pgCloudflare, 'require')).toBe('./dist/index.js');
    expect(workerdTarget({ import: './a.js', default: './b.js' }, 'require')).toBe('./b.js');
    expect(workerdTarget('./index.js', 'import')).toBe('./index.js');
    expect(workerdTarget({ node: './node.js' }, 'import')).toBeUndefined();
    expect(workerdTarget(undefined, 'import')).toBeUndefined();
  });
});

describe('externalizeDatabaseDrivers', () => {
  let project: string;

  beforeAll(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-database-drivers-'));
  });

  afterAll(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('leaves postgres.js out of the server chunks only where the project installs it', async () => {
    const config: { serverExternalPackages?: string[]; transpilePackages?: string[] } = {};
    await externalizeDatabaseDrivers(config, project);

    expect(config.serverExternalPackages).toBeUndefined();

    await mkdir(path.join(project, 'node_modules', 'postgres'), { recursive: true });
    await writeFile(path.join(project, 'node_modules', 'postgres', 'package.json'), '{}');
    const own = { serverExternalPackages: ['sharp'] };
    await externalizeDatabaseDrivers(own, project);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', 'postgres']);

    // Said once, whoever said it first; never against the project's own transpiling of it.
    await externalizeDatabaseDrivers(own, project);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', 'postgres']);

    const transpiled = { transpilePackages: ['postgres'] };
    await externalizeDatabaseDrivers(transpiled, project);

    expect(transpiled).toStrictEqual({ transpilePackages: ['postgres'] });
  });
});

describe.each<Pipeline>(['app bundle', 'linked modules'])(
  'module-scope PostgreSQL clients in workerd, through the %s',
  { timeout: 60_000 },
  (pipeline) => {
    let root: string;
    let wire: PostgresWire;
    let runtime: Miniflare;

    beforeAll(async () => {
      root = await mkdtemp(path.join(tmpdir(), 'upwind-database-pools-'));
      await symlink(ADAPTER_MODULES, path.join(root, 'node_modules'), 'dir');
      wire = await startPostgresWire();
      const modules = await bundled(
        root,
        pipeline,
        `postgres://app@127.0.0.1:${String(wire.port)}/app`,
      );
      const [application] = modules;
      if (application === undefined) throw new Error('no application');
      const main = mainModule(`./${path.posix.basename(application.path)}`);
      runtime = new Miniflare(
        convertV4MiniflareOptions({
          name: 'database-pools',
          compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
          compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
          modulesRoot: '/bundle',
          modules: [
            {
              type: 'ESModule',
              path: '/bundle/main.mjs',
              contents: main,
            },
            ...modules,
          ],
          cf: false,
          telemetry: { enabled: false },
          log: new Log(LogLevel.NONE),
        }),
      );
    });

    afterAll(async () => {
      await runtime.dispose();
      await wire.close();
      await rm(root, { recursive: true, force: true });
    });

    async function get(pathname: string): Promise<{ status: number; body: unknown }> {
      const response = await runtime.dispatchFetch(`https://app.test${pathname}`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { status: response.status, body: await response.json() };
    }

    it('serves every request from connections of its own, a transaction and after() included', async () => {
      // One after another: the second is the request that reached the first one's connection.
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/postgres')).resolves.toStrictEqual({
          status: 200,
          body: [{ one: 1 }],
        });
      }

      // The array types are fetched by the first request's connection, and by no later one.
      expect(wire.queries.filter(({ text }) => text.includes('pg_catalog.pg_type'))).toHaveLength(
        1,
      );

      const concurrent = await Promise.all(Array.from({ length: 4 }, () => get('/postgres')));

      expect(concurrent).toStrictEqual(
        Array.from({ length: 4 }, () => ({ status: 200, body: [{ one: 1 }] })),
      );
      await expect(get('/postgres-transaction')).resolves.toStrictEqual({
        status: 200,
        body: [{ four: 4 }],
      });

      // What each request ran after its response, on that request's connection.
      await wait(
        () => wire.queries.filter(({ text }) => text === 'select 2 as two').length === 7,
        'the after() queries',
      );
      const answered = wire.queries.filter(({ text }) => text === 'select 1 as one');
      const after = wire.queries.filter(({ text }) => text === 'select 2 as two');

      expect(new Set(answered.map(({ connection }) => connection)).size).toBe(7);
      expect(new Set(after.map(({ connection }) => connection))).toStrictEqual(
        new Set(answered.map(({ connection }) => connection)),
      );
    });

    it("serves pg's Pool per request, for the pool and for Drizzle's transactions", async () => {
      const expected = {
        status: 200,
        body: { rows: [{ three: 3 }], direct: [{ five: 5 }], isPool: true, poolErrors: [] },
      };
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/pg')).resolves.toStrictEqual(expected);
      }
      const concurrent = await Promise.all(Array.from({ length: 4 }, () => get('/pg')));

      expect(concurrent).toStrictEqual(Array.from({ length: 4 }, () => expected));
      await expect(get('/pg-transaction')).resolves.toStrictEqual({
        status: 200,
        body: [{ six: 6 }],
      });

      // Each request's pool connected for that request, and its second query reused the client.
      const drizzle = wire.queries.filter(({ text }) => text === 'select 3 as three');
      const direct = wire.queries.filter(({ text }) => text === 'select 5 as five');

      expect(new Set(drizzle.map(({ connection }) => connection)).size).toBe(7);
      expect(new Set(direct.map(({ connection }) => connection))).toStrictEqual(
        new Set(drizzle.map(({ connection }) => connection)),
      );
      expect(wire.connections()).toBe(
        new Set(wire.queries.map(({ connection }) => connection)).size,
      );
    });

    it("keeps the driver's helpers and the client's own fields", async () => {
      await expect(get('/statics')).resolves.toStrictEqual({
        status: 200,
        body: {
          postgresError: 'function',
          camel: 'aB',
          begin: 'function',
          max: 2,
          callable: 'function',
        },
      });
    });
  },
);
