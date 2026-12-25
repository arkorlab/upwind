import { heldForOthers, perRequest } from './per-request.ts';

export { heldForOthers } from './per-request.ts';
export { upgradeGet, upgradeRequest } from './websocket-client.ts';

/**
 * The clients an application makes once, at module scope, that are not PostgreSQL's
 * (`database-pools.ts`, which says what happens to a connection the next request uses), served one per
 * request: MySQL's and MariaDB's, MongoDB's, Redis's, `nodemailer`'s pool, and what `knex`, `mssql` and
 * `sequelize` keep their connections in, whichever database those are to.
 *
 * The packages call these themselves: the build writes each call into the package's own code
 * (`connection-clients.ts` in the adapter), so nothing here is the package's module, and what an
 * application imports, extends and asks `instanceof` of is the package's own.
 */

/** A client of any class: what it is besides is for the fields that are named with it to say. */
interface Client {
  readonly constructor: unknown;
}

/** A value of a client's field, as far as another is made like it. */
interface Constructed {
  readonly constructor: new (...args: unknown[]) => Record<string, unknown>;
  readonly options?: unknown;
  readonly emitter?: unknown;
}

/** What makes a field's value as the client's constructor made it: an empty list, a count, a name. */
function asConstructed(value: unknown): () => unknown {
  if (typeof value !== 'object' || value === null) return () => value;
  if (Object.getPrototypeOf(value) === Object.prototype) {
    const constructed = { ...value };
    return () => ({ ...constructed });
  }
  const { constructor: Kind, options, emitter } = value as Constructed;
  if (options === undefined) return () => new Kind();
  // ioredis's connector: made of the client's options, and one to Sentinel given the client it is for.
  return () => Object.assign(new Kind(options), emitter === undefined ? {} : { emitter });
}

/**
 * Keep what a client holds of its connections — they themselves, what waits for one, what it counts,
 * the timers it set — once for each request. A request finds the client as its constructor left it, and
 * opens connections of its own; the client is the one object it was, with its options, its listeners
 * and everything made from it or added to it.
 *
 * Called by the client's constructor, once it has set `fields` and before it connects. Answers whether
 * the client is being used by a request with state of its own, rather than by what it was made in.
 */
export function statePerRequest(client: Client, fields: readonly PropertyKey[]): () => boolean {
  const template = new Map(fields.map((field) => [field, Reflect.get(client, field) as unknown]));
  const makers = [...template].map(([field, value]) => [field, asConstructed(value)] as const);
  const state = perRequest(template, () => new Map(makers.map(([field, make]) => [field, make()])));
  for (const field of fields) {
    Object.defineProperty(client, field, {
      configurable: true,
      enumerable: true,
      get: () => state().get(field),
      set: (value: unknown) => {
        state().set(field, value);
      },
    });
  }
  return () => state() !== template;
}

/** A MongoDB driver's monitor of one server, as far as this module touches it. */
interface MongoMonitor extends Client {
  readonly s: { readonly state: string };
  connect: () => void;
  requestCheck: () => void;
}

/**
 * Keep the connection a MongoDB client watches a server over once for each request, and what it learns
 * of the servers for all of them.
 *
 * The first request's monitors are gone with it, and the client goes on with the servers as they last
 * were: nothing to ask again as long as they answer, which is why a request makes no monitor of its
 * own. When they do not — another member of the replica set is elected, or the server was away — the
 * driver asks for a check, and a monitor whose request is gone answers none: every request the isolate
 * served from then on waited out `serverSelectionTimeoutMS` and failed. So the first check a request
 * asks for starts one.
 */
export function monitorPerRequest(monitor: MongoMonitor, fields: readonly PropertyKey[]): void {
  const ofRequest = statePerRequest(monitor, fields);
  const { requestCheck } = monitor;
  monitor.requestCheck = () => {
    if (ofRequest() && monitor.s.state === 'closed') monitor.connect();
    else Reflect.apply(requestCheck, monitor, []);
  };
}

type Callable = (...args: unknown[]) => unknown;

/** What the clients served whole have in common: Node.js's event emitters. */
interface Emitter {
  eventNames(): (string | symbol)[];
  rawListeners(event: string | symbol): Callable[];
  on(event: string | symbol, listener: Callable): unknown;
}

/** A client of the `redis` package: one server's, a cluster's, a sentinel's or a pool of them. */
interface RedisClient extends Emitter {
  readonly isOpen: boolean;
  connect: () => Promise<unknown>;
}

/** Give a request's own client what the application gave its client: its listeners, and what it set. */
function likeTemplate<T extends Emitter>(client: T, template: T): T {
  for (const event of template.eventNames()) {
    // Those its own constructor registers it has already.
    const own = client.rawListeners(event);
    for (const listener of template.rawListeners(event)) {
      if (!own.includes(listener)) client.on(event, listener);
    }
  }
  for (const key of Object.keys(template)) {
    if (!Object.hasOwn(client, key)) Reflect.set(client, key, Reflect.get(template, key));
  }
  return client;
}

/** `current`'s client, whichever that is when it is asked for something, as one object. */
function servedBy<T extends Emitter>(
  template: T,
  current: () => T,
  answered: (method: PropertyKey, args: unknown[], answer: unknown) => unknown,
): T {
  const methods = new Map<PropertyKey, Callable>();
  const served: T = new Proxy(template, {
    get: (_template, key): unknown => {
      const value: unknown = Reflect.get(current(), key);
      if (typeof value !== 'function' || key === 'constructor') return value;
      let method = methods.get(key);
      if (method === undefined) {
        method = (...args) => {
          const client = current();
          const answer: unknown = Reflect.apply(Reflect.get(client, key) as Callable, client, args);
          // A method that answers its own client, for the next call to be written after it.
          return answer === client ? served : answered(key, args, answer);
        };
        methods.set(key, method);
      }
      return method;
    },
    set: (_template, key, value) => Reflect.set(current(), key, value),
    has: (_template, key) => Reflect.has(current(), key),
  });
  return served;
}

/** The methods of a `redis` client that answer another client, made from it. */
const REDIS_CLIENT_FROM_CLIENT: ReadonlySet<PropertyKey> = new Set([
  'asap',
  'duplicate',
  'withAbortSignal',
  'withCommandOptions',
  'withTypeMapping',
]);

/** What `connect()` answers: the client it is called on, and nothing in `@redis/client` 1. */
async function answering<T>(connecting: Promise<unknown>, served: T): Promise<T | undefined> {
  return (await connecting) === undefined ? undefined : served;
}

/**
 * `template`, served per request from the clients `create` makes.
 *
 * The application connects its client once, where it makes it, so a request's own connects by itself,
 * the first time it is used while the application's is open. Commands wait for the connection, as they
 * do on any client that is still connecting, and `connect()` then answers the connection being made:
 * the application may ask for one in every request.
 */
function redisPerRequest<T extends RedisClient>(template: T, create: () => T): T {
  const connecting = new WeakSet<T>();
  const own = perRequest(template, () => likeTemplate(create(), template));
  const current = (): T => {
    const client = own();
    if (client === template || !template.isOpen || connecting.has(client)) return client;
    connecting.add(client);
    if (client.isOpen) return client;
    const { connect } = client;
    const connected = Reflect.apply(connect, client, []);
    // eslint-disable-next-line unicorn/prefer-await -- The client is used before it is connected.
    connected.catch(() => {
      // Said by the client's `error` event, and by every command that waited for the connection.
    });
    client.connect = () => (client.isOpen ? connected : Reflect.apply(connect, client, []));
    return client;
  };
  const served: T = servedBy(template, current, (method, args, answer) => {
    if (method === 'connect') {
      return heldForOthers(answering(answer as Promise<unknown>, served));
    }
    if (!REDIS_CLIENT_FROM_CLIENT.has(method)) return answer;
    return redisPerRequest(answer as T, () => {
      const client = current();
      return Reflect.apply(Reflect.get(client, method) as Callable, client, args) as T;
    });
  });
  return served;
}

/** A factory of `@redis/client` — `createClient` and those beside it — whose clients are served per request. */
export function redisClients<T extends RedisClient>(
  create: (...args: unknown[]) => T,
): (...args: unknown[]) => T {
  return (...args) => redisPerRequest(create(...args), () => create(...args));
}

/** The options of a `mariadb` pool, as far as this module changes them. */
interface MariadbOptions {
  readonly minimumIdle?: number;
}

/** A `mariadb` pool, as far as this module asks it anything: how many of its queries are waiting. */
interface MariadbPool extends Emitter {
  taskQueueSize: () => number;
}

/** Whether a pool being constructed is a request's own, made below, rather than the application's. */
const constructing = { forRequest: false };

/**
 * A `mariadb` pool, served per request: what its constructor answers in place of itself. Its state is in
 * private fields, which nothing outside can keep per request, so each request has a pool of its own.
 *
 * That one opens a connection for each query that finds none free, and none ahead of one: a pool fills
 * itself to `minimumIdle` as it is made, which is all ten of its connections unless the application says
 * otherwise, and in a pool that lives for one request nine of them serve nobody. Nor can it be 0:
 * before 3.5 a pool opens a connection for having fewer than that free and for nothing else, so every
 * query of such a pool waits out `acquireTimeout`, in the 3.4.5 that Prisma's adapter installs too. It is
 * as many as there are queries waiting for one, whenever the pool asks.
 */
export function mariadbPool<T extends MariadbPool>(pool: T, options: MariadbOptions): T {
  if (constructing.forRequest) return pool;
  const { constructor: Pool } = pool as unknown as {
    readonly constructor: new (options: MariadbOptions) => T;
  };
  const own = perRequest(pool, () => {
    let client: T | undefined;
    constructing.forRequest = true;
    try {
      client = new Pool({
        ...options,
        get minimumIdle() {
          return client?.taskQueueSize() ?? 0;
        },
      });
      return likeTemplate(client, pool);
    } finally {
      constructing.forRequest = false;
    }
  });
  return servedBy(pool, own, (_method, _args, answer) => answer);
}
