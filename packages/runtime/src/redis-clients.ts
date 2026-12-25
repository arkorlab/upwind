import { EventEmitter } from 'node:events';

import { heldForOthers, perRequest } from './per-request.ts';

/**
 * The client an application makes once with `createClient` of `redis` (`@redis/client`), or the pool
 * with `createClientPool`, served one per request, as the PostgreSQL drivers' are
 * (`database-pools.ts`, which says why).
 *
 * `redis` documents one client for the process: made at module scope, connected once, used by every
 * request. In a Function the second request wrote to the first one's socket. It was answered 500,
 * the client set about connecting again within that request, which had ended, and every request
 * after it waited on a connection that never came.
 *
 * A request's client is made as the application's was, and connected as it is made where the
 * application has its own open. What it emits is told to the application's listeners, each called on
 * the client the application holds: `this.set(…)` in one goes over the request's connection too.
 */

type Options = Readonly<Record<string, unknown>>;
type Method = (...args: unknown[]) => unknown;

/** What this module calls of a client or a pool, in every release from 4.1: an event emitter. */
interface RedisClient {
  readonly isOpen: boolean;
  emit: (event: string | symbol, ...values: unknown[]) => boolean;
  connect(): Promise<unknown>;
}

/** A client, as opposed to a pool of them. */
interface SingleClient extends RedisClient {
  duplicate(overrides?: Options): SingleClient;
}

/** The exports of `@redis/client`, as far as this module touches them: pools came with 5. */
interface RedisModule {
  createClient: (options?: Options) => SingleClient;
  createClientPool?: (client?: Options, options?: Options) => RedisClient;
}

/** A client the application made, and what is known of it by the clients made for requests. */
interface Session {
  /** The application's own, where its listeners are. */
  readonly template: RedisClient;
  /** What the application holds in its place, and its listeners are called on. */
  held: RedisClient;
  /** Makes another like it. */
  readonly create: () => RedisClient;
  /** Whether the application has it open: connected, in whichever request, and not closed since. */
  open: boolean;
  /** Those connected here, where the application did not ask, and what settles once each is. */
  readonly connected: WeakMap<RedisClient, Promise<unknown>>;
}

/**
 * What a request's client does not take from the application's. The connection is not one the
 * application asked for, so what is sent first waits for it, even where the application has
 * commands sent without one refused. And it keeps no cache: what makes an entry stale is told to
 * the connection that read it, which ends with the request.
 */
const REQUEST_OPTIONS: Options = { clientSideCache: undefined, disableOfflineQueue: false };

/**
 * What the clients of a Function are made with, unless the application says otherwise. A connection
 * that lasts for a request has no maintenance of its server to hear of, which release 6 asks for by
 * default: to do so it looks the server's name up over DNS, and does not connect where that fails,
 * as it does for `localhost` in workerd.
 */
const FUNCTION_OPTIONS: Options = { maintNotifications: 'disabled' };

/** An event emitter's methods, and what they keep on it. */
const LISTENING: ReadonlySet<PropertyKey> = new Set(Reflect.ownKeys(EventEmitter.prototype));
/** What closes a client, by the names the releases have for it. */
const CLOSING: ReadonlySet<PropertyKey> = new Set([
  'close',
  'destroy',
  'disconnect',
  'quit',
  'QUIT',
]);
/** What answers with the same client, connection included, under other options or another API. */
const VIEWS: ReadonlySet<PropertyKey> = new Set([
  'asap',
  'legacy',
  'withAbortSignal',
  'withCommandOptions',
  'withTypeMapping',
]);

/** The client a view is of, or the client itself. */
function viewed(client: RedisClient): RedisClient {
  return (Reflect.get(client, '_self') as RedisClient | undefined) ?? client;
}

function invoke(client: RedisClient, key: PropertyKey, args: unknown[]): unknown {
  return Reflect.apply(Reflect.get(client, key) as Method, client, args);
}

/** Has the application's listeners told what `client` emits. */
function forwardEvents(client: RedisClient, session: Session): void {
  const emit = Reflect.get(EventEmitter.prototype, 'emit') as RedisClient['emit'];
  viewed(client).emit = (...event) => Reflect.apply(emit, session.held, event);
}

/** The client a request is given in place of the application's. */
function requestClient(session: Session): RedisClient {
  const client = session.create();
  forwardEvents(client, session);
  if (session.open) {
    const connected = client.connect();
    void connected.catch(() => {
      // The client emits why it could not connect, and refuses the commands that wait on it.
    });
    session.connected.set(viewed(client), connected);
  }
  return client;
}

/** A client as the application holds it: each call is answered by `current` as it is made. */
class Facade {
  readonly #session: Session;
  readonly #current: () => RedisClient;
  readonly #members = new Map<PropertyKey, Method>();
  readonly client: RedisClient;

  constructor(session: Session, template: RedisClient, current: () => RedisClient) {
    this.#session = session;
    this.#current = current;
    this.client = new Proxy(template, {
      get: (_template, key) => this.#get(key),
      set: (_template, key, value) => Reflect.set(this.#clientFor(key), key, value),
    });
  }

  #clientFor(key: PropertyKey): RedisClient {
    return LISTENING.has(key) ? this.#session.template : this.#current();
  }

  #get(key: PropertyKey): unknown {
    const client = this.#clientFor(key);
    // Ready for a command, which waits where the connection is not made yet.
    if (key === 'isReady' && this.#session.connected.has(viewed(client))) return client.isOpen;
    const value: unknown = Reflect.get(client, key);
    if (typeof value !== 'function' || key === 'constructor') return value;
    let member = this.#members.get(key);
    if (member === undefined) {
      member = (...args) => this.#call(key, args);
      this.#members.set(key, member);
    }
    return member;
  }

  #call(key: PropertyKey, args: unknown[]): unknown {
    // Held for the requests that wait for it: `export default client.connect()` is awaited by every
    // one of them, and the one that loaded the module may end before the connection is made.
    if (key === 'connect') return heldForOthers(this.#connect());
    if (CLOSING.has(key)) this.#session.open = false;
    if (LISTENING.has(key)) return this.#listen(key, args);
    const client = this.#current();
    const result = invoke(client, key, args);
    if (result === client) return this.client;
    if (key === 'duplicate') return servedClient(result as SingleClient);
    if (key === 'createPool') {
      const { template } = this.#session;
      return served(result as RedisClient, () => invoke(template, key, args) as RedisClient);
    }
    if (!VIEWS.has(key)) return result;
    const view = result as RedisClient;
    const again = (): RedisClient => invoke(this.#current(), key, args) as RedisClient;
    return new Facade(this.#session, view, perRequest(view, again)).client;
  }

  /** Called on what the application holds: `once` calls its listener on what it was called on. */
  #listen(key: PropertyKey, args: unknown[]): unknown {
    const { held, template } = this.#session;
    const result: unknown = Reflect.apply(Reflect.get(template, key) as Method, held, args);
    return result === held ? this.client : result;
  }

  async #connect(): Promise<RedisClient> {
    this.#session.open = true;
    const client = this.#current();
    const connected = this.#session.connected.get(viewed(client));
    // One connected here is open already, which `connect` refuses.
    await (connected !== undefined && client.isOpen ? connected : client.connect());
    return this.client;
  }
}

function served(template: RedisClient, create: () => RedisClient): RedisClient {
  const session: Session = {
    template,
    held: template,
    create,
    open: false,
    connected: new WeakMap(),
  };
  const current = perRequest(template, () => requestClient(session));
  session.held = new Facade(session, template, current).client;
  forwardEvents(template, session);
  return session.held;
}

function servedClient(template: SingleClient): SingleClient {
  return served(template, () => template.duplicate(REQUEST_OPTIONS)) as SingleClient;
}

/**
 * `@redis/client`, as the application imports it, or as `redis` does: everything as it is, but
 * `createClient` and `createClientPool`. Clusters and sentinels are left as they are: a command
 * sent before one has connected does not wait for it.
 */
export function scopedRedis<T extends RedisModule>(redis: T): T {
  const scoped = Object.create(
    Reflect.getPrototypeOf(redis),
    Object.getOwnPropertyDescriptors(redis),
  ) as T;
  scoped.createClient = (options) =>
    servedClient(redis.createClient({ ...FUNCTION_OPTIONS, ...options }));
  const { createClientPool } = redis;
  if (createClientPool !== undefined) {
    scoped.createClientPool = (client, options) => {
      // The options are copied each time, since a pool writes on those of its clients.
      const create = (overrides?: Options): RedisClient =>
        createClientPool({ ...FUNCTION_OPTIONS, ...client }, { ...options, ...overrides });
      return served(create(), () => create({ clientSideCache: undefined }));
    };
  }
  return scoped;
}
