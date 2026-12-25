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
import {
  databasePoolsPlugin,
  externalizeDatabaseDrivers,
  workerdTarget,
} from '../src/database-pools.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import {
  bundleLinkedExternals,
  linkedModuleBanner,
  linkedModuleName,
} from '../src/linked-externals.ts';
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
// A method kept apart from the client it was read from.
const { unsafe } = sql;
const postgresDb = drizzlePostgres(sql);
// Where the server is, from libpq's variables alone; and TLS preferred, which the server declines.
const fromEnvironment = postgres({ max: 1 });
const preferred = postgres(__DATABASE_URL__ + '?sslmode=prefer', { max: 1 });
const pool = new pg.Pool({ connectionString: __DATABASE_URL__ });
const ended = new pg.Pool({ connectionString: __DATABASE_URL__ });
// Options the application changes once its pool has them, to make another pool: pg copied them.
const options = { connectionString: __DATABASE_URL__ };
const captured = new pg.Pool(options);
options.connectionString = 'postgres://app@127.0.0.1:1/elsewhere';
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
    case '/postgres-unsafe':
      return [...(await unsafe('select 7 as seven'))];
    case '/postgres-reserve': {
      const reserved = await sql.reserve();
      try {
        // Another connection, opened once the reservation has one of its own.
        const [other] = await sql\`select 12 as twelve\`;
        return [...(await reserved\`select 8 as eight\`), other];
      } finally {
        reserved.release();
      }
    }
    case '/postgres-environment':
      return [...(await fromEnvironment\`select 9 as nine\`)];
    case '/postgres-prefer':
      return [...(await preferred\`select 10 as ten\`)];
    case '/pg': {
      const { rows } = await pgDb.execute(query\`select 3 as three\`);
      const direct = await pool.query('select 5 as five');
      return { rows, direct: direct.rows, isPool: pool instanceof pg.Pool, poolErrors };
    }
    case '/pg-captured':
      return (await captured.query('select 13 as thirteen')).rows;
    case '/pg-transaction':
      return (await pgDb.transaction((tx) => tx.execute(query\`select 6 as six\`))).rows;
    case '/pg-end': {
      const before = { ending: ended.ending, ended: ended.ended };
      await ended.query('select 11 as eleven');
      await ended.end();
      return { before, after: { ending: ended.ending, ended: ended.ended } };
    }
    case '/statics':
      return {
        postgresError: typeof postgres.PostgresError,
        constructed: new sql.PostgresError({ message: 'made' }) instanceof postgres.PostgresError,
        extended:
          new (class extends sql.PostgresError {})({ message: 'made' }) instanceof sql.PostgresError,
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
  return {
    patches: [],
    stubs: [],
    externals: new Set(),
    unresolved: new Set(),
    wasm: [],
    linked: new Set(),
    vmImporters: new Set(),
  };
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
  return [
    {
      type: 'CommonJS',
      path: '/bundle/application.cjs',
      contents: output[0].code,
    },
  ];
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
    wasm: new WasmCollector(),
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
      return linked === undefined ? id : `./${linkedModuleName(linked)}`;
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
  return [
    {
      type: 'ESModule',
      path: '/bundle/application.mjs',
      contents: application,
    },
    ...modules,
  ];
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
  it('leaves postgres.js out of the server chunks, whichever copy the project resolves', () => {
    // Nothing installed where the project is: a workspace package's copy is still linked.
    const config: {
      serverExternalPackages?: string[];
      transpilePackages?: string[];
    } = {};
    externalizeDatabaseDrivers(config);

    expect(config.serverExternalPackages).toStrictEqual(['postgres']);

    const own = { serverExternalPackages: ['sharp'] };
    externalizeDatabaseDrivers(own);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', 'postgres']);

    // Said once, whoever said it first; never against the project's own transpiling of it.
    externalizeDatabaseDrivers(own);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', 'postgres']);

    const transpiled = { transpilePackages: ['postgres'] };
    externalizeDatabaseDrivers(transpiled);

    expect(transpiled).toStrictEqual({ transpilePackages: ['postgres'] });
  });
});

/** postgres.js of the release given, installed at `owner`: each build says which it is. */
async function installRelease(owner: string, version: string): Promise<void> {
  for (const [file, marker] of [
    ['src/index.js', `the Node.js build of ${version}`],
    ['cf/src/index.js', `the Workers build of ${version}`],
  ] as const) {
    await mkdir(path.dirname(path.join(owner, file)), { recursive: true });
    await writeFile(
      path.join(owner, file),
      `export default function postgres() { return ${JSON.stringify(marker)}; }\n`,
    );
  }
  await writeFile(
    path.join(owner, 'package.json'),
    JSON.stringify({
      name: 'postgres',
      version,
      type: 'module',
      exports: { '.': { workerd: './cf/src/index.js', default: './src/index.js' } },
    }),
  );
}

/**
 * What `entry.js` bundles to, with postgres.js installed at each directory given (relative to the
 * project) in the release given there, and the files given written.
 */
async function bundledReleases(
  releases: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'upwind-database-release-'));
  try {
    for (const [at, version] of Object.entries(releases)) {
      await installRelease(path.join(directory, at, 'node_modules', 'postgres'), version);
    }
    for (const [file, contents] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
      await writeFile(path.join(directory, file), contents);
    }
    await using bundle = await rolldown({
      input: path.join(directory, 'entry.js'),
      cwd: directory,
      plugins: [databasePoolsPlugin()],
      external: (id) => id.includes('database-pools'),
    });
    const { output } = await bundle.generate({ format: 'esm' });
    return output.map((chunk) => ('code' in chunk ? chunk.code : '')).join('\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const IMPORT_POSTGRES = "import postgres from 'postgres';\nexport default postgres;\n";

describe('databasePoolsPlugin', () => {
  it('serves postgres.js 3.x per request, through its Workers build', async () => {
    const code = await bundledReleases({ '.': '3.4.9' }, { 'entry.js': IMPORT_POSTGRES });

    expect(code).toContain('scopedPostgres');
    expect(code).toContain('the Workers build of 3.4.9');
  });

  it('resolves postgres.js 4.x as it would without the plugin', async () => {
    const code = await bundledReleases({ '.': '4.2.0' }, { 'entry.js': IMPORT_POSTGRES });

    expect(code).not.toContain('scopedPostgres');
    expect(code).toContain('the Node.js build of 4.2.0');
  });

  it("serves a workspace package's own 3.x per request, beside the project's 4.x", async () => {
    const code = await bundledReleases(
      { '.': '4.2.0', 'packages/db': '3.4.9' },
      {
        'packages/db/index.js': IMPORT_POSTGRES,
        'entry.js': [
          "import postgres from 'postgres';",
          "import workspace from './packages/db/index.js';",
          'export default [postgres, workspace];',
          '',
        ].join('\n'),
      },
    );

    expect(code).toContain('scopedPostgres');
    expect(code).toContain('the Workers build of 3.4.9');
    expect(code).toContain('the Node.js build of 4.2.0');
    expect(code).not.toContain('the Workers build of 4.2.0');
  });
});

describe.each<Pipeline>(['app bundle', 'linked modules'])(
  'module-scope PostgreSQL clients in workerd, through the %s',
  { timeout: 60_000 },
  (pipeline) => {
    let root: string | undefined;
    let wire: PostgresWire | undefined;
    let runtime: Miniflare | undefined;

    beforeAll(async () => {
      const directory = await mkdtemp(path.join(tmpdir(), 'upwind-database-pools-'));
      root = directory;
      await symlink(ADAPTER_MODULES, path.join(directory, 'node_modules'), 'dir');
      const started = await startPostgresWire();
      wire = started;
      const modules = await bundled(
        directory,
        pipeline,
        `postgres://app@127.0.0.1:${String(started.port)}/app`,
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
          bindings: {
            PGHOST: '127.0.0.1',
            PGPORT: String(started.port),
            PGUSER: 'app',
            PGDATABASE: 'app',
          },
          cf: false,
          telemetry: { enabled: false },
          log: new Log(LogLevel.NONE),
        }),
      );
    });

    // Whatever of the setup was made, even where a step of it failed, and each whatever the
    // others did.
    afterAll(async () => {
      try {
        await runtime?.dispose();
      } finally {
        try {
          await wire?.close();
        } finally {
          if (root !== undefined) await rm(root, { recursive: true, force: true });
        }
      }
    });

    function server(): PostgresWire {
      if (wire === undefined) throw new Error('no server');
      return wire;
    }

    async function get(pathname: string): Promise<{ status: number; body: unknown }> {
      if (runtime === undefined) throw new Error('no runtime');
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
      expect(
        server().queries.filter(({ text }) => text.includes('pg_catalog.pg_type')),
      ).toHaveLength(1);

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
        () => server().queries.filter(({ text }) => text === 'select 2 as two').length === 7,
        'the after() queries',
      );
      const answered = server().queries.filter(({ text }) => text === 'select 1 as one');
      const after = server().queries.filter(({ text }) => text === 'select 2 as two');

      expect(new Set(answered.map(({ connection }) => connection)).size).toBe(7);
      expect(new Set(after.map(({ connection }) => connection))).toStrictEqual(
        new Set(answered.map(({ connection }) => connection)),
      );
    });

    it('serves a kept method, a reservation, libpq variables and preferred TLS', async () => {
      // Kept at module scope, the method still opens each request's own connection.
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/postgres-unsafe')).resolves.toStrictEqual({
          status: 200,
          body: [{ seven: 7 }],
        });
      }
      const kept = server().queries.filter(({ text }) => text === 'select 7 as seven');

      expect(new Set(kept.map(({ connection }) => connection)).size).toBe(3);

      // The array types are known by now, and a reservation still gets a connection of its own:
      // postgres.js hands it over once it has fetched them. So does each connection the request
      // opens after it, since the one opened for a reservation may start once another has taken it.
      const catalog = (): number =>
        server().queries.filter(({ text }) => text.includes('pg_catalog.pg_type')).length;
      const fetched = catalog();
      for (let index = 0; index < 2; index += 1) {
        await expect(get('/postgres-reserve')).resolves.toStrictEqual({
          status: 200,
          body: [{ eight: 8 }, { twelve: 12 }],
        });
      }

      expect(catalog()).toBe(fetched + 4);

      await expect(get('/postgres-environment')).resolves.toStrictEqual({
        status: 200,
        body: [{ nine: 9 }],
      });
      // The test server declines TLS (it answers `N`), so the session goes on without it.
      await expect(get('/postgres-prefer')).resolves.toStrictEqual({
        status: 200,
        body: [{ ten: 10 }],
      });
    });

    it("serves pg's Pool per request, for the pool and for Drizzle's transactions", async () => {
      const expected = {
        status: 200,
        body: {
          rows: [{ three: 3 }],
          direct: [{ five: 5 }],
          isPool: true,
          poolErrors: [],
        },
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
      // A request's pool is made with the options as they were when the application's pool was.
      await expect(get('/pg-captured')).resolves.toStrictEqual({
        status: 200,
        body: [{ thirteen: 13 }],
      });

      // Each request's pool connected for that request, and its second query reused the client.
      const drizzle = server().queries.filter(({ text }) => text === 'select 3 as three');
      const direct = server().queries.filter(({ text }) => text === 'select 5 as five');

      expect(new Set(drizzle.map(({ connection }) => connection)).size).toBe(7);
      expect(new Set(direct.map(({ connection }) => connection))).toStrictEqual(
        new Set(drizzle.map(({ connection }) => connection)),
      );
      expect(server().connections()).toBe(
        new Set(server().queries.map(({ connection }) => connection)).size,
      );
    });

    it("reads whether a pool ended from the pool its request's end() ended", async () => {
      const expected = {
        status: 200,
        body: {
          before: { ending: false, ended: false },
          after: { ending: true, ended: true },
        },
      };

      // Each request's pool, ended by that request; the next one gets a pool of its own.
      await expect(get('/pg-end')).resolves.toStrictEqual(expected);
      await expect(get('/pg-end')).resolves.toStrictEqual(expected);
    });

    it("keeps the driver's helpers and the client's own fields", async () => {
      await expect(get('/statics')).resolves.toStrictEqual({
        status: 200,
        body: {
          postgresError: 'function',
          constructed: true,
          extended: true,
          camel: 'aB',
          begin: 'function',
          max: 2,
          callable: 'function',
        },
      });
    });
  },
);
