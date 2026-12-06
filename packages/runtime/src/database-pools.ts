/**
 * The PostgreSQL clients an application creates once, at module scope, served one per request.
 *
 * workerd ties every socket to the request that opened it: a connection opened while one request
 * was served cannot be read or written while another is, and the second request that reaches a
 * pooled connection fails with "Cannot perform I/O on behalf of a different request". On Node.js,
 * and so on Vercel, the same module-scope client is the documented way to use `postgres` and `pg`,
 * and one isolate here serves many requests, so an application written for either fails on its
 * second request.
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
 *
 * The request is the context object the runtime publishes under
 * `globalThis[Symbol.for('@vercel/request-context')]` (`request-context.ts`), read through that
 * global rather than imported: a driver can be bundled into a module of its own, apart from the
 * runtime, and the global is the one thing both see.
 */

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

interface RequestContextHolder {
  readonly get: () => unknown;
}

/** The request being served, as the object its context is; `undefined` outside one. */
function servedRequest(): WeakKey | undefined {
  const holder: unknown = Reflect.get(globalThis, REQUEST_CONTEXT);
  if (typeof holder !== 'object' || holder === null) return undefined;
  const { get } = holder as Partial<RequestContextHolder>;
  if (typeof get !== 'function') return undefined;
  const context = get();
  return typeof context === 'object' && context !== null ? context : undefined;
}

/**
 * Which client a call is served by: `template` outside a request and in the request it was created
 * in, otherwise the request's own, made by `create` the first time the request asks.
 */
function perRequest<T>(template: T, create: () => T): () => T {
  const createdIn = servedRequest();
  const clients = new WeakMap<WeakKey, T>();
  return () => {
    const request = servedRequest();
    if (request === undefined || request === createdIn) return template;
    let client = clients.get(request);
    if (client === undefined) {
      client = create();
      clients.set(request, client);
    }
    return client;
  };
}

/** What this module reads of a `postgres` client's parsed options. */
interface PostgresOptions {
  readonly fetch_types?: boolean;
  readonly shared?: { readonly typeArrayMap?: Readonly<Record<string, unknown>> };
}

/** A `postgres` client: a tagged template, with the methods and fields hung on it. */
type PostgresClient = ((...args: unknown[]) => unknown) & {
  readonly options: PostgresOptions;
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

/**
 * A client that answers each call with the client of the request making it. A Proxy, so what the
 * client is called as — a tag, `sql(...)` for a helper, `sql.begin`, `sql.unsafe`, `sql.options`,
 * whatever postgres.js hangs on it — comes from the request's client, and so does a property set.
 */
function scopedClient(current: () => PostgresClient): PostgresClient {
  // An arrow function has no own property a Proxy must keep reporting as it is.
  const target = (() => null) as unknown as PostgresClient;
  return new Proxy(target, {
    apply: (_target, self, args): unknown => Reflect.apply(current(), self, args),
    get: (_target, key): unknown => Reflect.get(current(), key),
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
 * The `postgres` default export, as the application imports it: the factory makes the client the
 * application asked for, as the template of a client served per request, and keeps every helper
 * of the factory (`postgres.PostgresError`, `postgres.toCamel`, `postgres.BigInt`, …).
 */
export function scopedPostgres<T extends PostgresFactory>(factory: T): T {
  function postgres(...args: unknown[]): PostgresClient {
    const template = factory(...args);
    return scopedClient(perRequest(template, () => factory(requestOptions(template.options))));
  }
  return Object.assign(postgres, factory);
}

/** What this module needs of a `pg` Pool: a class whose instances emit events. */
interface PgPool {
  query(...args: unknown[]): unknown;
  connect(...args: unknown[]): unknown;
  end(...args: unknown[]): unknown;
  emit(event: string | symbol, ...args: unknown[]): boolean;
  get totalCount(): number;
  get idleCount(): number;
  get waitingCount(): number;
  get expiredCount(): number;
}

type PgPoolClass = new (...args: unknown[]) => PgPool;

/** The `pg` module's exports, as far as this module touches them. */
interface PgModule {
  Pool: PgPoolClass;
}

/**
 * `pg.Pool`, served per request. A subclass, so that `instanceof Pool` holds for a pool the
 * application made (Drizzle's transactions ask), and so that a pool used outside a request is
 * the pool it always was. A request's pool is a `pg` Pool of its own, made with the arguments the
 * application gave; what it emits — `error`, `connect`, `acquire`, `release`, `remove` — is
 * emitted by the application's pool, where its listeners are.
 */
function scopedPool(RealPool: PgPoolClass): PgPoolClass {
  return class Pool extends RealPool {
    readonly #current: () => PgPool;

    constructor(...args: unknown[]) {
      super(...args);
      this.#current = perRequest<PgPool>(this, () => {
        const pool = new RealPool(...args);
        pool.emit = (event, ...values) => this.emit(event, ...values);
        return pool;
      });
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
  };
}

/**
 * The `pg` module, as the application requires it: everything as it is, but `Pool`. A `Client`
 * the application connects at module scope is its own to scope, as it is on any runtime where a
 * connection outlives the request.
 */
export function scopedPg<T extends PgModule>(pg: T): T {
  const scoped = Object.create(
    Reflect.getPrototypeOf(pg),
    Object.getOwnPropertyDescriptors(pg),
  ) as T;
  scoped.Pool = scopedPool(pg.Pool);
  return scoped;
}
