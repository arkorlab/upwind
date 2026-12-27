import { EventEmitter } from 'node:events';

import { holdRequest, lasting, perRequest } from './per-request.ts';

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
 * A request's client is made as the application's was, and connected where the application has its
 * own open. What it emits is told to the application's listeners, each called on the client the
 * application holds: `this.set(…)` in one goes over the request's connection too.
 */

type Options = Readonly<Record<string, unknown>>;
type Method = (...args: unknown[]) => unknown;
/** An object with commands of its own. */
type Commands = Readonly<Record<PropertyKey, unknown>>;

/** What this module calls of a client or a pool, in every release from 4.1: an event emitter. */
interface RedisClient {
  readonly isOpen: boolean;
  /** Not of a pool, nor of a client of the first releases. */
  readonly isReady?: boolean;
  /** Its own copy, which it reads each time it has a command it cannot send. */
  readonly options?: { disableOfflineQueue?: boolean | undefined };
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

/**
 * A request's client keeps no cache: what makes an entry stale is told to the connection that read
 * it, which ends with the request.
 */
const NO_CACHE: Options = { clientSideCache: undefined };

/**
 * How long a request goes on, once answered, to learn whether Redis is there. An application may
 * answer without it, and sooner than a connection is made.
 */
const LEARNING_MS = 1000;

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

function invoke(target: RedisClient | Commands, key: PropertyKey, args: unknown[]): unknown {
  return Reflect.apply(Reflect.get(target, key) as Method, target, args);
}

/** Has `client` refuse what waits for its connection when that fails, or keep it for the next. */
function refuseWaiting(client: RedisClient, refused: boolean | undefined): void {
  const { options } = viewed(client);
  if (options !== undefined) options.disableOfflineQueue = refused;
}

async function elapsed(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * The clients that stand for the one an application made. What one request does to that one, the
 * requests after it find done: opened, closed, or on another database.
 */
class Session {
  readonly #own: () => RedisClient;
  /** What settles once a client that was told to connect has. */
  readonly #connected = new WeakMap<RedisClient, Promise<unknown>>();
  /** Whether the application has it open: connected, in whichever request, and not closed since. */
  #open = false;
  /** Whether Redis was there the last time a client connected, or lost its connection. */
  #up: boolean | undefined;
  /** The clients the application was told are ready while they were still connecting. */
  readonly #toldReady = new WeakSet<RedisClient>();
  /** Whether the application has a command refused that cannot be sent at once. */
  readonly #refusing: boolean | undefined;
  /** What the application has changed of the options it made its client with. */
  #changed: Options = {};
  /** The application's own, where its listeners are. */
  readonly template: RedisClient;
  /** What the application holds in its place, and its listeners are called on. */
  held: RedisClient;

  constructor(template: RedisClient, create: (changed: Options) => RedisClient) {
    this.template = template;
    this.held = template;
    this.#refusing = template.options?.disableOfflineQueue;
    this.#own = perRequest(template, () => {
      const client = this.#forwardingEvents(create(this.#changed));
      // The application did not ask for this connection, and cannot wait for it.
      if (this.#up !== false) refuseWaiting(client, false);
      return client;
    });
    this.#forwardingEvents(template);
  }

  #connect(client: RedisClient): void {
    const connect = async (): Promise<void> => {
      await client.connect();
      // Which one that was closed as it connected answers as well.
      if (client.isOpen) this.#up = true;
    };
    const connected = connect();
    this.#connected.set(client, connected);
    void connected.catch(() => {
      // The client emits why it could not connect, and refuses the commands that wait on it.
    });
    if (client === this.template) {
      // The application may wait for this one in every request to come, whatever this one answers.
      holdRequest(Promise.allSettled([connected]));
    } else if (this.#up !== true) {
      holdRequest(Promise.race([Promise.allSettled([connected]), elapsed(LEARNING_MS)]));
    }
  }

  /** `client`, telling the application's listeners what it emits. */
  #forwardingEvents(client: RedisClient): RedisClient {
    const emit = Reflect.get(EventEmitter.prototype, 'emit') as RedisClient['emit'];
    viewed(client).emit = (...event) => {
      if (event[0] === 'error') this.#lost(viewed(client));
      return Reflect.apply(emit, this.held, event);
    };
    return client;
  }

  /**
   * `client` could not connect, or has lost its connection. Next, it goes through the commands it
   * has not sent. They are refused where the application would have had it so, or sent them on being
   * told that the client is ready, as is what was sent over a connection that is lost.
   */
  #lost(client: RedisClient): void {
    this.#up = false;
    refuseWaiting(client, this.#toldReady.delete(client) || this.#refusing);
    queueMicrotask(() => {
      refuseWaiting(client, this.#refusing);
    });
  }

  /** The client of the request being served: open, where the application has its own open. */
  current(): RedisClient {
    const client = this.#own();
    if (this.#open && !client.isOpen && !this.#connected.has(client)) this.#connect(client);
    return client;
  }

  /** The application opens its client: here, and in the requests after this one. */
  async open(): Promise<void> {
    const client = this.#own();
    this.#open = true;
    // One that is open already was connected here, where the application had not asked.
    if (!client.isOpen) this.#connect(client);
    await this.#connected.get(client);
  }

  /** The application closes its client: here, and in the requests after this one. */
  close(): void {
    this.#open = false;
    this.#connected.delete(this.#own());
  }

  /** The application selects a database, and `answer` is what the server says of it. */
  select(database: unknown, answer: unknown): void {
    const selected = async (): Promise<void> => {
      await answer;
      // The URL is in the other options by now, and the database it names would stand.
      this.#changed = { url: undefined, database };
    };
    void selected().catch(() => {
      // The application is told, and its client stays on the database it was on.
    });
  }

  /**
   * What an application is told that asks whether `client` is ready. What it sends waits for the
   * connection, so a request's client is, from the start. While Redis is down it is not, no more
   * than one on a server that has lost its connection: an application that then goes on without
   * Redis would wait for it here.
   */
  isReady(client: RedisClient): boolean | undefined {
    const { isReady } = client;
    const own = viewed(client);
    const connecting = isReady === false && client.isOpen && own !== viewed(this.template);
    if (!connecting || this.#up === false) return isReady;
    this.#toldReady.add(own);
    return true;
  }
}

/**
 * A module's commands (`client.json`), for an application that reads them once and keeps them: each
 * is sent by the client that `current` has them from as it is called.
 */
function moduleCommands(current: () => Commands): Commands {
  const members = new Map<PropertyKey, Method>();
  return new Proxy(Object.create(current()) as Commands, {
    get: (_commands, key) => {
      const value: unknown = Reflect.get(current(), key);
      if (typeof value !== 'function') return value;
      const member = members.get(key) ?? ((...args: unknown[]) => invoke(current(), key, args));
      members.set(key, member);
      return member;
    },
  });
}

/** A client as the application holds it: each call is answered by `current` as it is made. */
class Facade {
  readonly #session: Session;
  readonly #template: RedisClient;
  readonly #current: () => RedisClient;
  /** What is made once for its name, and may be kept: a method, or an object that has some. */
  readonly #members = new Map<PropertyKey, unknown>();
  readonly client: RedisClient;

  constructor(session: Session, template: RedisClient, current: () => RedisClient) {
    this.#session = session;
    this.#template = template;
    this.#current = current;
    // What the application adds to its client goes on the target, and is there in every request.
    // The target is not the template itself, where release 5 defines `json` for good the first
    // time it is read: a Proxy would have to answer with that one, the first request's, ever after.
    this.client = new Proxy(Object.create(template) as RedisClient, {
      get: (added, key, receiver) =>
        Object.hasOwn(added, key) ? (Reflect.get(added, key, receiver) as unknown) : this.#get(key),
    });
  }

  #get(key: PropertyKey): unknown {
    const client = LISTENING.has(key) ? this.#session.template : this.#current();
    if (key === 'isReady') return this.#session.isReady(client);
    const value: unknown = Reflect.get(client, key);
    if (key === 'constructor') return value;
    const member = this.#members.get(key) ?? this.#member(key, value);
    this.#members.set(key, member);
    return member ?? value;
  }

  /** What stands for `value` in every request, where it is the client's own. */
  #member(key: PropertyKey, value: unknown): unknown {
    if (typeof value === 'function') return (...args: unknown[]) => this.#call(key, args);
    if (typeof value !== 'object' || value === null) return undefined;
    // The client's own commands, where `legacyMode` of release 4 has others in their place.
    if (key === 'v4') {
      const current = (): RedisClient => Reflect.get(this.#current(), key) as RedisClient;
      return new Facade(this.#session, value as RedisClient, current).client;
    }
    return '_self' in value || 'self' in value
      ? moduleCommands(() => Reflect.get(this.#current(), key) as Commands)
      : undefined;
  }

  #call(key: PropertyKey, args: unknown[]): unknown {
    if (key === 'connect') return this.#connect();
    // Another client, which has the options the application gave this one, and no connection yet.
    if (key === 'duplicate') return servedClient(invoke(this.#template, key, args) as SingleClient);
    if (key === 'createPool') return this.#createPool(args[0] as Options | undefined);
    if (LISTENING.has(key)) return this.#listen(key, args);
    const client = this.#current();
    if (CLOSING.has(key)) this.#session.close();
    if (key === 'select' || key === 'SELECT') return this.#select(client, key, args);
    const result = invoke(client, key, args);
    if (VIEWS.has(key)) return this.#view(key, args, result as RedisClient);
    return result instanceof Promise ? lasting(result) : result;
  }

  /** Answers with a promise, or to a callback where the client is one of `legacyMode`. */
  #select(client: RedisClient, key: PropertyKey, args: unknown[]): unknown {
    // Beside the callback, or options, in some of the releases.
    const database = args.find((arg) => typeof arg === 'number' || typeof arg === 'string');
    const callback = args.at(-1);
    if (typeof callback === 'function') {
      const answered = (error: unknown, answer: unknown): void => {
        if (error === null) this.#session.select(database, answer);
        Reflect.apply(callback, undefined, [error, answer]);
      };
      return invoke(client, key, [...args.slice(0, -1), answered]);
    }
    const answer = invoke(client, key, args);
    this.#session.select(database, answer);
    return answer;
  }

  /** Called on what the application holds: `once` calls its listener on what it was called on. */
  #listen(key: PropertyKey, args: unknown[]): unknown {
    const { held, template } = this.#session;
    const result: unknown = Reflect.apply(Reflect.get(template, key) as Method, held, args);
    return result === held ? this.client : result;
  }

  async #connect(): Promise<RedisClient> {
    await this.#session.open();
    return this.client;
  }

  #view(key: PropertyKey, args: unknown[], template: RedisClient): RedisClient {
    const own = perRequest(template, () => invoke(this.#current(), key, args) as RedisClient);
    const current = (): RedisClient => {
      // Which opens the client that the view is of.
      this.#current();
      return own();
    };
    return new Facade(this.#session, template, current).client;
  }

  #createPool(options: Options | undefined): RedisClient {
    // Of a client without a cache: a pool uses that of the client it is made of beside its own.
    const uncached = invoke(this.#template, 'duplicate', [NO_CACHE]) as RedisClient;
    const create = (): RedisClient =>
      invoke(uncached, 'createPool', [{ ...options, ...NO_CACHE }]) as RedisClient;
    return served(create(), create);
  }
}

function served(template: RedisClient, create: (changed: Options) => RedisClient): RedisClient {
  const session = new Session(template, create);
  session.held = new Facade(session, template, () => session.current()).client;
  return session.held;
}

function servedClient(template: SingleClient): SingleClient {
  const create = (changed: Options): RedisClient => template.duplicate({ ...NO_CACHE, ...changed });
  return served(template, create) as SingleClient;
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
      return served(create(), () => create(NO_CACHE));
    };
  }
  return scoped;
}
