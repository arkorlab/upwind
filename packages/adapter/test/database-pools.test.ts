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
import { type RedisWire, startRedisWire } from './redis-wire.ts';

const ADAPTER_MODULES = fileURLToPath(new URL('../node_modules', import.meta.url));
const REQUEST_CONTEXT = fileURLToPath(
  new URL('../../runtime/src/request-context.ts', import.meta.url),
);
const REQUEST_TIMEOUT_MS = 10_000;
const WAIT_STEP_MS = 20;
const WAIT_ATTEMPTS = 250;

/**
 * An application as one written for Node.js has it: each driver's client made once, at module
 * scope, and Drizzle over each of PostgreSQL's. A request is served inside the runtime's request
 * context, as a Function serves it, and `afterResponse` is what `after()` reaches.
 */
const APPLICATION = `
import { promisify } from 'node:util';
import postgres from 'postgres';
import pg from 'pg';
import { sql as query } from 'drizzle-orm';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import redis from 'redis';
import redis4 from 'redis-4';
import redis5 from 'redis-5';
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

/**
 * The clients of an application on Redis, each made once. In the first request that asks for them,
 * as a Function evaluates the application's modules: \`redis\` gives each client an id at random,
 * which workerd refuses outside a request.
 */
async function redisClients() {
  const { BasicClientSideCache, BasicPooledClientSideCache } = redis;
  const { createClient, createClientPool, RESP_TYPES } = redis;
  const errors = [];
  const greetings = [];
  const listening = (client) => client.on('error', (error) => errors.push(error.code));
  // Connected here, as with a top-level \`await\`, and by no request after that.
  const kept = await listening(
    createClient({ url: __REDIS_URL__, disableOfflineQueue: true }),
  ).connect();
  const cached = listening(
    createClient({ url: __REDIS_URL__, clientSideCache: new BasicClientSideCache({}) }),
  );
  // The application goes on without these while Redis is down: it asks the one whether it is
  // ready, and has the other refuse its commands.
  const asked = connecting(redis5.createClient({ url: __OPTIONAL_REDIS_URL__ }));
  const refusing = connecting(
    createClient({ url: __OPTIONAL_REDIS_URL__, disableOfflineQueue: true }),
  );
  const begun = [asked.isReady, refusing.isReady];
  // It sends to this one all the same.
  const waiting = connecting(createClient({ url: __OPTIONAL_REDIS_URL__ }));
  // Its own methods answer to a callback, as those of release 3 did.
  const legacy4 = listening(redis4.createClient({ url: __REDIS_URL__ + '/1', legacyMode: true }));
  return {
    errors,
    '/redis': kept,
    '/redis-4': listening(redis4.createClient({ url: __REDIS_URL__ })),
    '/redis-5': listening(redis5.createClient({ url: __REDIS_URL__ })),
    '/redis-duplicate': listening(kept.duplicate()),
    '/redis-pool': listening(createClientPool({ url: __REDIS_URL__ }, { maximum: 1 })),
    '/redis-pool-of-client': listening(kept.createPool({ maximum: 1 })),
    // The first one again: answering with bytes, and by callback.
    bytes: listening(kept.withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer })),
    legacy: kept.legacy(),
    // Commands kept apart from their client: a module's, and those \`legacyMode\` moves aside.
    json: kept.json,
    v4: (await selecting(legacy4, promisify(legacy4.select))).v4,
    // On a database other than the one its URL names, as that one is, and with a method of the
    // application's.
    selected: Object.assign(await selecting(listening(createClient({ url: __REDIS_URL__ + '/1' }))), {
      async getTwice(key) {
        return [await this.get(key), await this.get(key)];
      },
    }),
    '/redis-cached': cached,
    '/redis-cached-pool': listening(
      createClientPool(
        { url: __REDIS_URL__ },
        { maximum: 1, clientSideCache: new BasicPooledClientSideCache({}) },
      ),
    ),
    '/redis-cached-pool-of-client': listening(
      cached.createPool({ maximum: 1, clientSideCache: new BasicPooledClientSideCache({}) }),
    ),
    reopened: listening(createClient({ url: __REDIS_URL__ })),
    closed: listening(createClient({ url: __REDIS_URL__ })),
    late: listening(createClient({ url: __REDIS_URL__ })),
    // Told of a connection, each writes to it: to a listener, \`this\` is the client.
    greetings,
    greeting: listening(createClient({ url: __REDIS_URL__ }))
      .once('ready', function () {
        greetings.push(this.set('/redis-listeners:once', 'ready'));
      })
      .on('ready', function () {
        greetings.push(this.set('/redis-listeners:on', 'ready'));
      }),
    refused: listening(
      createClient({ url: 'redis://127.0.0.1:1', socket: { reconnectStrategy: false } }),
    ),
    asked,
    refusing,
    waiting,
    '/redis-begun': begun,
  };
}

function connecting(client) {
  client.on('error', () => {}).connect().catch(() => {});
  return client;
}

async function selecting(client, select = client.select) {
  await client.connect();
  await select(2);
  // Which the server does not have, and leaves the client where it is.
  await select(99).catch(() => {});
  return client;
}

/** Waits for what another request, or the connection, does: for half a second at most. */
async function until(condition) {
  for (let turn = 0; turn < 100 && !condition(); turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let madeClients;
const lateClient = { asked: false, opened: false };

async function askRedis(client, key) {
  afterResponse(async () => {
    await client.get(key + ':after');
  });
  await client.set(key, 'the value of ' + key);
  return await client.get(key);
}

async function redisRoute(pathname) {
  const clients = (madeClients ??= await redisClients());
  switch (pathname) {
    case '/redis-views': {
      await askRedis(clients['/redis'], pathname);
      const bytes = await clients.bytes.get(pathname);
      const legacy = await promisify(clients.legacy.get)(pathname);
      return { bytes: Buffer.isBuffer(bytes), values: [String(bytes), legacy] };
    }
    case '/redis-commands': {
      const release5 = clients['/redis-5'];
      if (!release5.isOpen) await release5.connect();
      return [
        await release5.json.set(pathname, '$', 5),
        await clients.json.set(pathname, '$', 6),
        await clients.v4.set(pathname, 4),
      ];
    }
    case '/redis-seen': {
      // As code that looks at a client sees it, before the connection of its request is there.
      const client = clients['/redis'];
      return {
        constructed: client instanceof client.constructor,
        kept: client.get === client.get && client.json === client.json,
        duplicated: client.duplicate().options.disableOfflineQueue,
      };
    }
    case '/redis-selected':
      return [...(await clients.selected.getTwice(pathname)), await clients.v4.get(pathname)];
    case '/redis-cached':
    case '/redis-cached-pool':
    case '/redis-cached-pool-of-client': {
      const cached = clients[pathname];
      if (!cached.isOpen) await cached.connect();
      return await cached.get(pathname);
    }
    case '/redis-closed': {
      // Opened by one request, and closed by the next, which sends nothing.
      const { closed } = clients;
      const { isOpen } = closed;
      await (isOpen ? closed.close() : closed.connect());
      return isOpen;
    }
    case '/redis-late': {
      // Opened and closed here, and used once another request has opened it. Through a view of it.
      const late = clients.late.withTypeMapping({});
      await late.connect();
      await late.close();
      const before = late.isOpen;
      lateClient.asked = true;
      await until(() => lateClient.opened);
      return [before, late.isOpen, await askRedis(late, pathname)];
    }
    case '/redis-late-open': {
      await until(() => lateClient.asked);
      await clients.late.connect();
      lateClient.opened = true;
      return await askRedis(clients.late, pathname);
    }
    case '/redis-reopened': {
      const { reopened } = clients;
      const before = reopened.isOpen;
      await reopened.connect();
      const answer = await reopened.ping();
      await reopened.close();
      return { answer, isOpen: [before, reopened.isOpen] };
    }
    case '/redis-listeners': {
      const { greeting, greetings } = clients;
      if (!greeting.isOpen) await greeting.connect();
      await greeting.ping();
      // An answer to a command that waited for the connection can come before the event does.
      await until(() => greetings.length > 0);
      return await Promise.all(greetings.splice(0));
    }
    case '/redis-begun':
      return clients[pathname];
    case '/redis-optional': {
      const { asked, refusing } = clients;
      const refused = (error) => error.code ?? error.message;
      if (!asked.isOpen) connecting(asked);
      return Promise.all([
        asked.isReady ? asked.set(pathname, 1).catch(refused) : 'not ready',
        refusing.set(pathname, 1).catch(refused),
      ]);
    }
    case '/redis-awaited': {
      const { waiting } = clients;
      const set = () => waiting.set(pathname, 1).catch((error) => error.code);
      return [waiting.isReady, await set(), waiting.isReady, await set()];
    }
    case '/redis-given-up': {
      // Closed as it connects, which ends that without an error in releases 4 and 5.
      const { asked } = clients;
      const connected = asked.connect();
      asked.destroy();
      await connected;
      return asked.isOpen;
    }
    case '/redis-refused': {
      const { errors, refused } = clients;
      if (!refused.isOpen) await refused.connect().catch(() => null);
      const error = await refused.get(pathname).catch((reason) => reason);
      return { failed: error instanceof Error, errors: errors.splice(0) };
    }
    default: {
      const client = clients[pathname];
      // Any but the first is opened by the request that finds it closed.
      if (pathname !== '/redis' && !client.isOpen) await client.connect();
      // A pool says only whether it is open.
      const ready = client.isReady ?? client.isOpen;
      return { ready, value: await askRedis(client, pathname), errors: clients.errors };
    }
  }
}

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
      return await redisRoute(pathname);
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
  redis: 'redis-0123456789abcdef',
  'redis-4': 'redis-4-0123456789abcdef',
  'redis-5': 'redis-5-0123456789abcdef',
};

/** Where the servers are, as the application has it: `__DATABASE_URL__`, `__REDIS_URL__`. */
type Servers = Readonly<Record<`__${string}_URL__`, string>>;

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
async function viaAppBundle(
  root: string,
  entry: string,
  servers: Servers,
): Promise<WorkerModule[]> {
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
      define: { ...options.transform?.define, ...servers },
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
  servers: Servers,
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
    transform: { define: { ...servers } },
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
  servers: Servers,
): Promise<WorkerModule[]> {
  const entry = path.join(root, 'application.mjs');
  await writeFile(entry, APPLICATION);
  return pipeline === 'app bundle'
    ? await viaAppBundle(root, entry, servers)
    : await viaLinkedModules(root, entry, servers);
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
  it('leaves the drivers out of the server chunks, whichever copy the project resolves', () => {
    const drivers = ['postgres', 'redis', '@redis/client'];
    // Nothing installed where the project is: a workspace package's copy is still linked.
    const config: {
      serverExternalPackages?: string[];
      transpilePackages?: string[];
    } = {};
    externalizeDatabaseDrivers(config);

    expect(config.serverExternalPackages).toStrictEqual(drivers);

    const own = { serverExternalPackages: ['sharp'] };
    externalizeDatabaseDrivers(own);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', ...drivers]);

    // Said once, whoever said it first; never against the project's own transpiling of it.
    externalizeDatabaseDrivers(own);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', ...drivers]);

    const transpiled = { transpilePackages: ['postgres', 'redis'] };
    externalizeDatabaseDrivers(transpiled);

    expect(transpiled).toStrictEqual({
      transpilePackages: ['postgres', 'redis'],
      serverExternalPackages: ['@redis/client'],
    });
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
  'module-scope database clients in workerd, through the %s',
  { timeout: 60_000 },
  (pipeline) => {
    let root: string | undefined;
    let wire: PostgresWire | undefined;
    let redis: RedisWire | undefined;
    /** One that goes away and comes back. */
    let optionalRedis: RedisWire | undefined;
    let runtime: Miniflare | undefined;

    beforeAll(async () => {
      const directory = await mkdtemp(path.join(tmpdir(), 'upwind-database-pools-'));
      root = directory;
      await symlink(ADAPTER_MODULES, path.join(directory, 'node_modules'), 'dir');
      const started = await startPostgresWire();
      wire = started;
      redis = await startRedisWire();
      optionalRedis = await startRedisWire();
      const modules = await bundled(directory, pipeline, {
        __DATABASE_URL__: JSON.stringify(`postgres://app@127.0.0.1:${String(started.port)}/app`),
        // By name, which `redis` would look up over DNS to hear of its server's maintenance.
        __REDIS_URL__: JSON.stringify(`redis://localhost:${String(redis.port)}`),
        __OPTIONAL_REDIS_URL__: JSON.stringify(`redis://127.0.0.1:${String(optionalRedis.port)}`),
      });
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
          await Promise.all([wire?.close(), redis?.close(), optionalRedis?.close()]);
        } finally {
          if (root !== undefined) await rm(root, { recursive: true, force: true });
        }
      }
    });

    function server(): PostgresWire {
      if (wire === undefined) throw new Error('no server');
      return wire;
    }

    function redisServer(): RedisWire {
      if (redis === undefined) throw new Error('no server');
      return redis;
    }

    /**
     * Stops the server that goes away and comes back, and says how to start it again. Not before the
     * connections to it have ended with their requests: one still open would tell the requests that
     * come next.
     */
    async function stopOptionalRedis(): Promise<() => Promise<void>> {
      if (optionalRedis === undefined) throw new Error('no server');
      const { port, sockets } = optionalRedis;
      await wait(() => sockets.size === 0, 'the connections to end');
      await optionalRedis.close();
      return async () => {
        optionalRedis = await startRedisWire(port);
      };
    }

    /** The connections that sent `command`, in the order they did. */
    function redisConnections(...command: string[]): number[] {
      const sent = command.join(' ');
      return redisServer()
        .commands.filter((recorded) => recorded.command.join(' ') === sent)
        .map(({ connection }) => connection);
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

    it.each([
      '/redis',
      '/redis-4',
      '/redis-5',
      '/redis-duplicate',
      '/redis-pool',
      '/redis-pool-of-client',
    ])(
      'serves every request from a Redis connection of its own, one client kept open: %s',
      async (key) => {
        const expected = {
          status: 200,
          body: { ready: true, value: `the value of ${key}`, errors: [] },
        };
        // One after another: the second is the request that wrote to the first one's socket.
        for (let index = 0; index < 3; index += 1) {
          await expect(get(key)).resolves.toStrictEqual(expected);
        }
        const concurrent = await Promise.all(Array.from({ length: 4 }, () => get(key)));

        expect(concurrent).toStrictEqual(Array.from({ length: 4 }, () => expected));

        // What each request ran after its response, on that request's connection.
        await wait(
          () => redisConnections('GET', `${key}:after`).length === 7,
          'the after() commands',
        );
        const answered = new Set(redisConnections('GET', key));

        expect(answered.size).toBe(7);
        expect(new Set(redisConnections('GET', `${key}:after`))).toStrictEqual(answered);
      },
    );

    it('serves the views of a Redis client, and a client each request opens and closes', async () => {
      const value = 'the value of /redis-views';
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/redis-views')).resolves.toStrictEqual({
          status: 200,
          body: { bytes: true, values: [value, value] },
        });
        await expect(get('/redis-reopened')).resolves.toStrictEqual({
          status: 200,
          body: { answer: 'PONG', isOpen: [false, false] },
        });
      }
      // At once, where one has the client open while another opens it.
      const concurrent = await Promise.all(Array.from({ length: 4 }, () => get('/redis-reopened')));

      expect(concurrent.map(({ status }) => status)).toStrictEqual([200, 200, 200, 200]);

      // The client's own command and its views' went over the one connection the request has.
      expect(redisConnections('GET', '/redis-views')).toHaveLength(9);
      expect(new Set(redisConnections('GET', '/redis-views')).size).toBe(3);
      expect(new Set(redisConnections('PING')).size).toBe(7);
    });

    it("serves a Redis module's commands, and those kept apart from their client", async () => {
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/redis-commands')).resolves.toStrictEqual({
          status: 200,
          body: ['OK', 'OK', 'OK'],
        });
      }

      expect(new Set(redisConnections('JSON.SET', '/redis-commands', '$', '5')).size).toBe(3);
      expect(new Set(redisConnections('JSON.SET', '/redis-commands', '$', '6')).size).toBe(3);
      expect(new Set(redisConnections('SET', '/redis-commands', '4')).size).toBe(3);
    });

    it('keeps what the application did to its Redis client: a database selected, a method added', async () => {
      redisServer().strings.set('/redis-selected', 'a value');
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/redis-selected')).resolves.toStrictEqual({
          status: 200,
          body: ['a value', 'a value', 'a value'],
        });
      }
      const connections = new Set(redisConnections('GET', '/redis-selected'));
      // What each connection selected last, of the databases there are: the URL names another.
      const databases = [...connections].map((connection) => {
        const selected = redisServer().commands.filter(
          ({ command }) => command[0] === 'SELECT' && command[1] !== '99',
        );
        return selected.findLast((sent) => sent.connection === connection)?.command[1];
      });

      expect(databases).toStrictEqual(Array.from({ length: 6 }, () => '2'));
    });

    it('is to the code that looks at it what a Redis client is', async () => {
      for (let index = 0; index < 2; index += 1) {
        await expect(get('/redis-seen')).resolves.toStrictEqual({
          status: 200,
          body: { constructed: true, kept: true, duplicated: true },
        });
      }
    });

    it.each(['/redis-cached', '/redis-cached-pool', '/redis-cached-pool-of-client'])(
      'answers no request from what another one cached of Redis: %s',
      async (key) => {
        // What tells a cache that a value changed is told to the connection that read it.
        for (const value of ['first', 'second', 'third']) {
          redisServer().strings.set(key, value);

          await expect(get(key)).resolves.toStrictEqual({ status: 200, body: value });
        }
      },
    );

    it('finds a Redis client as the requests before left it: opened, or closed', async () => {
      for (const body of [false, true, false, true]) {
        await expect(get('/redis-closed')).resolves.toStrictEqual({ status: 200, body });
      }

      // At once: the one has closed the client when the other opens it.
      await expect(
        Promise.all([get('/redis-late'), get('/redis-late-open')]),
      ).resolves.toStrictEqual([
        { status: 200, body: [false, true, 'the value of /redis-late'] },
        { status: 200, body: 'the value of /redis-late-open' },
      ]);
    });

    it("calls the client's listeners on the client of the request the event is of", async () => {
      const before = redisConnections('PING').length;
      for (const body of [['OK', 'OK'], ['OK'], ['OK']]) {
        await expect(get('/redis-listeners')).resolves.toStrictEqual({ status: 200, body });
      }

      const asked = redisConnections('PING').slice(before);

      expect(new Set(asked).size).toBe(3);
      expect(redisConnections('SET', '/redis-listeners:on', 'ready')).toStrictEqual(asked);
      expect(redisConnections('SET', '/redis-listeners:once', 'ready')).toStrictEqual(
        asked.slice(0, 1),
      );
    });

    it('lets an application go on without Redis while it is down, and use it once it is back', async () => {
      const withRedis = { status: 200, body: ['OK', 'OK'] };
      const withoutRedis = { status: 200, body: ['not ready', 'The client is offline'] };

      // In the request that made its clients, an application is told that they are not ready yet.
      await expect(get('/redis-begun')).resolves.toStrictEqual({
        status: 200,
        body: [false, false],
      });
      await expect(get('/redis-optional')).resolves.toStrictEqual(withRedis);

      const startAgain = await stopOptionalRedis();
      const awaited = get('/redis-awaited');

      // The request that finds it gone does not wait for it to come back, and tells the others.
      await expect(get('/redis-optional')).resolves.toStrictEqual({
        status: 200,
        body: ['ECONNREFUSED', 'ECONNREFUSED'],
      });
      await expect(get('/redis-optional')).resolves.toStrictEqual(withoutRedis);

      // A client that is closed as it connects does not have it taken for back.
      await expect(get('/redis-given-up')).resolves.toStrictEqual({ status: 200, body: false });
      await expect(get('/redis-optional')).resolves.toStrictEqual(withoutRedis);

      await startAgain();

      // What a request sends after it has found Redis gone waits until it is back.
      await expect(awaited).resolves.toStrictEqual({
        status: 200,
        body: [true, 'ECONNREFUSED', false, 'OK'],
      });
      // One that is answered without it learns that it is back.
      await expect
        .poll(() => get('/redis-optional'), { timeout: REQUEST_TIMEOUT_MS })
        .toStrictEqual(withRedis);
      await expect(get('/redis-optional')).resolves.toStrictEqual(withRedis);
    });

    it('fails the command, and tells the client, where Redis cannot be reached', async () => {
      // The first request connects the client itself, and each one after it is given its own.
      for (let index = 0; index < 3; index += 1) {
        await expect(get('/redis-refused')).resolves.toStrictEqual({
          status: 200,
          body: { failed: true, errors: ['ECONNREFUSED'] },
        });
      }
    });
  },
);
