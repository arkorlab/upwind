import { Buffer } from 'node:buffer';

import { perRequest } from './per-request.ts';
import { lastingAnswer } from './postgres-answers.ts';

export { scopedBluebirdQueue } from './bluebird-queue.ts';
export { scopedBottleneckConnection } from './bottleneck-connections.ts';
export { scopedBottleneck } from './bottleneck-limiters.ts';
export { scopedIoredis } from './ioredis-clients.ts';
export { scopedPQueue } from './job-queues.ts';
export { lastingMailer, scopedMailPool } from './mail-pools.ts';
export { scopedMariadbPool } from './mariadb-pools.ts';
export { bulkTopology, lastingOperation, scopedMongoClient } from './mongo-clients.ts';
export { scopedMysqlPool } from './mysql-pools.ts';
export { scopedRedis } from './redis-clients.ts';
export { observedStream } from './observed-streams.ts';
export { scopedCloudflareSocket } from './pg-sockets.ts';
export { lastingConnections, scopedSequelizePool } from './sequelize-pools.ts';
export { scopedTarnPool } from './tarn-pools.ts';
export { fetchingUndiciClient, knownConnectors } from './undici-clients.ts';

/**
 * The database clients an application creates once, at module scope, served one per request: those
 * of PostgreSQL here, those of MySQL, MongoDB and Redis in the modules this one exports from, and
 * the pool `nodemailer` keeps its connections to a mail server in. So are things that are no
 * database's: the client of `undici`, the queue Bluebird keeps the callbacks of its promises in, and
 * the queues an application runs its jobs in, `p-queue`'s and Bottleneck's.
 *
 * workerd ties every socket to the request that opened it: a connection opened while one request
 * was served cannot be read or written while another is, and the second request that reaches a
 * pooled connection fails with "Cannot perform I/O on behalf of a different request". On Node.js,
 * and so on Vercel, the same module-scope client is the documented way to use every one of these
 * drivers, and one isolate here serves many requests, so an application written for either fails on
 * its second request.
 *
 * The build resolves each driver to a module that hands the application this module's client in
 * place of the one it created (`databasePoolsPlugin` in the adapter). That client keeps the one the
 * application made as a template, and serves each request from a client of its own, made from the
 * template's options the first time the request uses it: a request opens its own connections, as
 * workerd requires, and everything a request does — its queries, its transaction, the work
 * `after()` runs once it has answered — uses that request's connections. Outside a request (the
 * module being evaluated, a Durable Object, a Workflow step) and in the request the client was
 * created in, the template itself is used, as it was before.
 *
 * A request's client is never ended here: `after()` work may still be using it once the response is
 * written. Its connections go with the request: workerd closes what a request opened when the
 * request is done, and the client is collected with the request's context, the key it is kept by.
 */

/** A function, as far as a Proxy over one forwards it. */
type Callable = (...args: unknown[]) => unknown;

/** What this module reads of a `postgres` client's parsed options. */
interface PostgresOptions {
  fetch_types?: boolean;
  readonly shared?: {
    readonly typeArrayMap?: Readonly<Record<string, unknown>>;
  };
  /** Since 4.0: a client's own types, and what its parsers and serializers are kept in. */
  readonly shared_types?: PostgresTypes;
  readonly parsers?: Readonly<Record<string, unknown>>;
  readonly serializers?: Readonly<Record<string, unknown>>;
}

/** The types of a `postgres` 4 client: how values are read and written, by what PostgreSQL has. */
interface PostgresTypes {
  readonly parsers: Record<string, unknown>;
  readonly serializers: Record<string, unknown>;
  /** Whether the application named a type of its own, which only the database can look up. */
  readonly named: boolean;
  /** Asks the database, by the connection `run` is of, for the types an application defined. */
  readonly load: (run: unknown) => Promise<unknown>;
}

type MakePostgresTypes = (options: PostgresOptions) => PostgresTypes;

/** A `postgres` client: a tagged template, with the methods and fields hung on it. */
type PostgresClient = Callable & {
  readonly options: PostgresOptions;
  reserve: Callable;
};

/** The `postgres` default export: the factory, with the helpers hung on it. */
type PostgresFactory = (...args: unknown[]) => PostgresClient;

/**
 * The options a request's client is made from: the template's own, parsed already. postgres.js
 * takes parsed options as they are (they carry `shared`), so a request's client shares the
 * template's parsers, serializers and transforms by reference, including those an ORM changed on
 * the template (Drizzle does) and the array types a first connection fetched. Those fetched once,
 * a request's connections skip the round trip of fetching them again.
 */
function requestOptions(options: PostgresOptions): PostgresOptions {
  const fetched = Object.keys(options.shared?.typeArrayMap ?? {}).length > 0;
  return { ...options, fetch_types: options.fetch_types === true && !fetched };
}

/** What a forwarding Proxy is made over, bound afresh for each: it is never called itself. */
function forwarded(): null {
  return null;
}

/**
 * A function that answers each call with what `current` is when it is called, and each property
 * with that function's own. A Proxy, so what it is called as — a tag, `sql(...)` for a helper,
 * `sql.begin`, `sql.unsafe`, `sql.options`, whatever postgres.js hangs on the client — comes from
 * the request's client, and so does a property set.
 *
 * A property that is a function is answered by a function of the same kind, made once for its
 * name and kept: postgres.js makes the client's methods as closures over that client, so the method
 * itself would stay the client it was read from, and a module that keeps one (`const { unsafe } =
 * sql`) would go on using the connections of the request it was read in. What is kept instead asks
 * for the request's client each time it is called, and constructs what that client's is: a class
 * hung on the client (`sql.PostgresError`) is still one to `new` and to extend. Anything else is
 * read as it is.
 */
function forwarding<T extends Callable>(current: () => T): T {
  const members = new Map<PropertyKey, Callable>();
  // A bound function has no own property a Proxy must keep reporting as it is (an ordinary
  // function's `prototype` is one), and is constructible, which an arrow function is not.
  const target = forwarded.bind(undefined) as unknown as T;
  return new Proxy(target, {
    apply: (_target, self, args): unknown => lastingAnswer(Reflect.apply(current(), self, args)),
    construct: (_target, args, derived): Record<PropertyKey, unknown> => {
      /** A class, as far as a Proxy over one constructs it. */
      type Constructible = new (...args: unknown[]) => Record<PropertyKey, unknown>;
      const made = current() as unknown as Constructible;
      return Reflect.construct(made, args, derived as Constructible);
    },
    get: (_target, key): unknown => {
      const value: unknown = Reflect.get(current(), key);
      if (typeof value !== 'function') return value;
      let member = members.get(key);
      if (member === undefined) {
        member = forwarding(() => Reflect.get(current(), key) as Callable);
        members.set(key, member);
      }
      return member;
    },
    set: (_target, key, value) => Reflect.set(current(), key, value),
    has: (_target, key) => Reflect.has(current(), key),
    deleteProperty: (_target, key) => Reflect.deleteProperty(current(), key),
    ownKeys: () => Reflect.ownKeys(current()),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(current(), key);
      // What the target does not have, a Proxy may report only as configurable.
      return descriptor === undefined ? undefined : { ...descriptor, configurable: true };
    },
  });
}

/**
 * A request's own client, made from the template's options (`requestOptions`).
 *
 * Its `reserve` puts the array types back on what the template has, for the rest of the request:
 * postgres.js hands a reservation a connection it opens only once that connection has asked for the
 * types, and leaves that connection waiting for good, out of the pool, on one that does not. The
 * connection opened for a reservation reads the setting when it starts, which can be after another
 * connection has freed up and taken the reservation, so the setting stays on rather than going back
 * when the reservation is made. A request that reserves a connection pays that round trip on each
 * connection it opens from then on; one that does not, never.
 */
function requestClient(factory: PostgresFactory, template: PostgresClient): PostgresClient {
  const options = requestOptions(template.options);
  const client = factory(options);
  if (options.fetch_types === template.options.fetch_types) return client;
  const { reserve } = client;
  client.reserve = (...args: unknown[]): unknown => {
    // The template's, which fetches them: a request's client is made not to only where it does.
    options.fetch_types = true;
    return Reflect.apply(reserve, client, args);
  };
  return client;
}

/**
 * The same for postgres.js 4, where the types are not in a client's options but its own. The
 * requests' clients share one set, which takes over what an ORM changed on the template's, and
 * which the first of them to need it completes with the types of the database: only that one pays
 * the round trip.
 */
function requestClients(
  factory: PostgresFactory,
  { options }: PostgresClient,
  makeTypes: MakePostgresTypes,
): () => PostgresClient {
  const types = makeTypes(options);
  let loaded = false;
  const load = async (run: unknown): Promise<unknown> => {
    const answer = await types.load(run);
    loaded = true;
    return answer;
  };
  return () => {
    Object.assign(types.parsers, options.parsers);
    Object.assign(types.serializers, options.serializers);
    const known = loaded && !types.named;
    return factory({
      ...options,
      fetch_types: options.fetch_types === true && !known,
      parameters: {},
      shared: { ...options.shared, retries: 0 },
      shared_types: { ...types, load },
    });
  };
}

/**
 * The `postgres` default export, as the application imports it: the factory makes the client the
 * application asked for, as the template of a client served per request, and keeps every helper
 * of the factory (`postgres.PostgresError`, `postgres.toCamel`, `postgres.BigInt`, …). `makeTypes`
 * is what release 4 makes the types of a client with.
 */
export function scopedPostgres<T extends PostgresFactory>(
  factory: T,
  makeTypes?: MakePostgresTypes,
): T {
  function postgres(...args: unknown[]): PostgresClient {
    const template = factory(...args);
    const create =
      makeTypes === undefined
        ? () => requestClient(factory, template)
        : requestClients(factory, template, makeTypes);
    return forwarding(perRequest(template, create));
  }
  return Object.assign(postgres, factory);
}

/** What this module needs of a `pg` Pool: a class whose instances emit events. */
interface PgPool {
  /** The class of its clients: `@vercel/postgres` puts one of its own on a pool it has made. */
  Client?: unknown;
  /** Neon's, once something other than its errors is listened to: it asks nothing by `fetch` then. */
  hasFetchUnsupportedListeners?: boolean;
  query(...args: unknown[]): unknown;
  connect(...args: unknown[]): unknown;
  end(...args: unknown[]): unknown;
  emit(event: string | symbol, ...args: unknown[]): boolean;
  get totalCount(): number;
  get idleCount(): number;
  get waitingCount(): number;
  get expiredCount(): number;
  get ending(): boolean;
  set ending(value: boolean);
  get ended(): boolean;
  set ended(value: boolean);
}

type PgPoolClass = new (...args: unknown[]) => PgPool;

/** The `pg` module's exports, as far as this module touches them. */
interface PgModule {
  Pool: PgPoolClass;
}

/** What `pg` writes on a pool as it constructs and ends it, and reads back. */
interface PoolLifecycle {
  ending: boolean;
  ended: boolean;
}

const LIFECYCLES = new WeakMap<PgPool, PoolLifecycle>();

/**
 * A pool's own lifecycle. Kept apart from the pool, by it: `pg` writes it while its constructor
 * runs, before a subclass's private fields exist.
 */
function lifecycleOf(pool: PgPool): PoolLifecycle {
  let lifecycle = LIFECYCLES.get(pool);
  if (lifecycle === undefined) {
    lifecycle = { ending: false, ended: false };
    LIFECYCLES.set(pool, lifecycle);
  }
  return lifecycle;
}

/**
 * The arguments a request's pools are made with: the application's, its options copied as `pg`
 * copies them when the application's pool is constructed (`password` included, which it may define
 * as a non-enumerable or inherited property), so that a later change to the object the
 * application passed reaches neither its pool nor the pools made for it.
 */
function capturedArgs(args: readonly unknown[]): unknown[] {
  const [options, ...rest] = args;
  if (options === null || typeof options !== 'object') return [...args];
  const copy: Record<string, unknown> = { ...options };
  if ('password' in options) copy['password'] = options.password;
  return [copy, ...rest];
}

/** What an application, or a package on top, has put on its pool since it made it. */
function madeUp(own: PgPool): Partial<PgPool> {
  const { Client, hasFetchUnsupportedListeners } = own;
  return {
    ...(Client !== undefined && { Client }),
    ...(hasFetchUnsupportedListeners !== undefined && { hasFetchUnsupportedListeners }),
  };
}

/** Whether a pool has a connection in use, waited for or being made. */
function isInUse({ totalCount, idleCount, waitingCount }: PgPool): boolean {
  return totalCount > idleCount || waitingCount > 0;
}

/**
 * `pg.Pool`, and the one of Neon's driver, which is made on it: served per request. A subclass, so
 * that `instanceof Pool` holds for a pool the application made (Drizzle's transactions ask), and so
 * that a pool used outside a request is the pool it always was. A request's pool is one of its own,
 * made with the arguments the application gave, as they were when it constructed its pool; what it
 * emits — `error`, `connect`, `acquire`, `release`, `remove` — is emitted by the application's pool,
 * where its listeners are; whether it is `ending` or `ended` is read from the pool `end()` ended.
 */
export function scopedPgPool(RealPool: PgPoolClass): PgPoolClass {
  return class Pool extends RealPool {
    readonly #current: () => PgPool;

    constructor(...args: unknown[]) {
      super(...args);
      const captured = capturedArgs(args);
      const create = (): PgPool => {
        const pool = Object.assign(new RealPool(...captured), madeUp(this));
        pool.emit = (event, ...values) => this.emit(event, ...values);
        return pool;
      };
      this.#current = perRequest<PgPool>(this, create, isInUse);
    }

    /** The pool a call is served by; this one while `pg`'s constructor is still running. */
    #served(): PgPool {
      return #current in this ? this.#current() : this;
    }

    override query(...args: unknown[]): unknown {
      const pool = this.#current();
      return pool === this ? super.query(...args) : pool.query(...args);
    }

    override connect(...args: unknown[]): unknown {
      const pool = this.#current();
      return pool === this ? super.connect(...args) : pool.connect(...args);
    }

    override end(...args: unknown[]): unknown {
      const pool = this.#current();
      return pool === this ? super.end(...args) : pool.end(...args);
    }

    override get totalCount(): number {
      const pool = this.#current();
      return pool === this ? super.totalCount : pool.totalCount;
    }

    override get idleCount(): number {
      const pool = this.#current();
      return pool === this ? super.idleCount : pool.idleCount;
    }

    override get waitingCount(): number {
      const pool = this.#current();
      return pool === this ? super.waitingCount : pool.waitingCount;
    }

    override get expiredCount(): number {
      const pool = this.#current();
      return pool === this ? super.expiredCount : pool.expiredCount;
    }

    override get ending(): boolean {
      const pool = this.#served();
      return pool === this ? lifecycleOf(this).ending : pool.ending;
    }

    override set ending(value: boolean) {
      lifecycleOf(this).ending = value;
    }

    override get ended(): boolean {
      const pool = this.#served();
      return pool === this ? lifecycleOf(this).ended : pool.ended;
    }

    override set ended(value: boolean) {
      lifecycleOf(this).ended = value;
    }
  };
}

/**
 * The `pg` module, as the application requires it, or Neon's driver: everything as it is, but
 * `Pool`. A `Client` the application connects at module scope is its own to scope, as it is on any
 * runtime where a connection outlives the request.
 */
export function scopedPg<T extends PgModule>(pg: T): T {
  return Object.create(Reflect.getPrototypeOf(pg), {
    ...Object.getOwnPropertyDescriptors(pg),
    Pool: {
      value: scopedPgPool(pg.Pool),
      configurable: true,
      enumerable: true,
      writable: true,
    },
  }) as T;
}

/**
 * A socket of postgres.js's Workers polyfills (`cf/polyfills.js`): an event emitter over a Workers
 * TCP socket, as far as this module touches one.
 */
interface WorkersSocket {
  ssl?: unknown;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  write(data: Uint8Array, callback?: () => void): boolean;
  once(event: 'data', listener: () => void): unknown;
  emit(event: string, ...args: unknown[]): boolean;
}

type WorkersSocketClass = new () => WorkersSocket;

/** What this module replaces of postgres.js's Workers polyfills. */
interface PostgresWorkersPolyfills {
  readonly net: { readonly Socket: WorkersSocketClass };
  readonly tls: {
    readonly connect: (options: { readonly socket: WorkersSocket }) => WorkersSocket;
  };
}

/** The sockets postgres.js has upgraded to TLS. */
const UPGRADED = new WeakSet<WorkersSocket>();

/** Read a socket's stream on from where its first read left it, as its own reads would. */
async function readOn(socket: WorkersSocket): Promise<void> {
  const { reader } = socket;
  if (reader === null) return;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    socket.emit('data', Buffer.from(value));
  }
}

/**
 * A socket that goes on reading when PostgreSQL declines TLS and the client goes on without it.
 *
 * Where TLS is asked for, the polyfill reads only the server's one-byte answer to the request for
 * it, and leaves the rest to the TLS socket postgres.js upgrades to. When the server declines and
 * the client prefers TLS rather than requiring it (`sslmode=prefer`), postgres.js starts the
 * session on the plain socket instead, and nothing reads the server's answer: the connection waits
 * until it times out. This socket starts reading at the first thing written after that answer, on
 * a socket that was not upgraded. On the paths that upgrade, every write comes before the answer
 * or after the upgrade, and nothing changes.
 */
function resuming(socket: WorkersSocket): WorkersSocket {
  let answered = false;
  let resumed = false;
  socket.once('data', () => {
    answered = true;
  });
  const write = socket.write.bind(socket);
  socket.write = (data, callback) => {
    if (!resumed && answered && Boolean(socket.ssl) && !UPGRADED.has(socket)) {
      resumed = true;
      // As the polyfill's own reads end: an error, then the socket closed.
      // eslint-disable-next-line unicorn/prefer-await -- the socket reads on while the write goes out.
      readOn(socket).catch((error: unknown) => {
        socket.emit('error', error);
        socket.emit('close');
      });
    }
    return write(data, callback);
  };
  return socket;
}

/** The environment as a Function has it: its text and secret bindings, under `nodejs_compat`. */
const environment = {
  get env(): Readonly<Record<string, string | undefined>> {
    const host: unknown = Reflect.get(globalThis, 'process');
    const env: unknown =
      typeof host === 'object' && host !== null ? Reflect.get(host, 'env') : undefined;
    return typeof env === 'object' && env !== null
      ? (env as Readonly<Record<string, string | undefined>>)
      : {};
  },
};

/**
 * What the build gives postgres.js's Workers build in place of three of its polyfills
 * (`databasePoolsPlugin` in the adapter), the rest kept as they are:
 *
 * - `process`, whose `env` there is empty: postgres.js reads `PGHOST`, `PGUSER`, `PGPASSWORD`
 *   and the rest of libpq's variables from it, as it does on Node.js, and a Function has them in
 *   the environment Workers gives it.
 * - `net.Socket` and `tls.connect`, so that a connection that prefers TLS goes on without it when
 *   the server declines, as it does on Node.js (`resuming`).
 */
export function postgresPolyfills<T extends PostgresWorkersPolyfills>(
  original: T,
): {
  readonly process: typeof environment;
  readonly net: T['net'];
  readonly tls: T['tls'];
} {
  const Original = original.net.Socket;
  // A plain function, as the polyfill's own is: postgres.js constructs it with `new`, and the
  // object it returns is the socket.
  const Socket = function ResumingSocket(): WorkersSocket {
    return resuming(new Original());
  } as unknown as WorkersSocketClass;
  return {
    process: environment,
    net: { ...original.net, Socket },
    tls: {
      ...original.tls,
      connect: (options: { readonly socket: WorkersSocket }) => {
        UPGRADED.add(options.socket);
        return original.tls.connect(options);
      },
    },
  };
}
