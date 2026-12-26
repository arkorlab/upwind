import { perRequest } from './per-request.ts';

export { heldForOthers } from './per-request.ts';
export { upgradeGet, upgradeRequest } from './websocket-client.ts';

/**
 * The clients an application makes once, at module scope, that are neither PostgreSQL's
 * (`database-pools.ts`, which says what happens to a connection the next request uses) nor those of
 * `redis` (`redis-clients.ts`), served one per request: MySQL's and MariaDB's, MongoDB's, `ioredis`,
 * `nodemailer`'s pool, and what `knex`, `mssql` and `sequelize` keep their connections in, whichever
 * database those are to.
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

/** A value made again as it was first made: empty, for what holds others. */
function madeAgain(held: unknown): unknown {
  const { constructor: Kind } = held as Constructed;
  return new Kind();
}

/** What begins a field again for a request, by the description of the symbol it is kept under. */
type Fields = ReadonlyMap<string | undefined, (held: unknown) => unknown>;

/**
 * What a pool of undici holds of its connections, by the description of the symbol each is kept
 * under, and what each begins as: the clients it opened, the requests that wait for one and how many
 * they are, whether it is to say when it can take more, the clients it is closing and, where a pool
 * first asks a server which protocol it speaks, the answer and the client that asks.
 */
const UNDICI_POOL: Fields = new Map([
  ['clients', (): unknown => []],
  ['needDrain', (): unknown => false],
  ['protocol', (): unknown => null],
  ['protocol probe', (): unknown => null],
  ['queue', madeAgain],
  ['queued', (): unknown => 0],
  ['retiring clients', madeAgain],
]);

/**
 * What a balanced pool of undici holds of the requests it was given: those that wait for one of its
 * pools and how many they are, and whether it is to say when it can take more. The pools it balances
 * between are not among them: it has the ones it was made with, for every request.
 */
const UNDICI_BALANCED_POOL: Fields = new Map([
  ['needDrain', (): unknown => false],
  ['queue', madeAgain],
  ['queued', (): unknown => 0],
]);

/** A pool served so: how many fields it had when it was last read, and the state of whoever asks. */
interface ServedPool {
  fields: number;
  readonly state: () => Map<symbol, unknown>;
}

const undiciPools = new WeakMap<Client, ServedPool>();

/**
 * Have the fields of `pool` that are of its connections, and that it still holds itself, held once
 * for each request. What one holds when it is found is of the request that is using the pool: as its
 * constructor left it, for the request it is first used in, or as that request has just set it.
 */
function poolFieldsPerRequest(pool: Client, fields: Fields): void {
  const symbols = Object.getOwnPropertySymbols(pool);
  const served = undiciPools.get(pool) ?? {
    fields: 0,
    state: perRequest(new Map<symbol, unknown>(), () => new Map<symbol, unknown>()),
  };
  if (served.fields === symbols.length) return;
  served.fields = symbols.length;
  undiciPools.set(pool, served);
  for (const symbol of symbols) {
    const begin = fields.get(symbol.description);
    const held = Object.getOwnPropertyDescriptor(pool, symbol);
    if (begin === undefined || held === undefined || !('value' in held)) continue;
    const made: unknown = held.value;
    served.state().set(symbol, made);
    Object.defineProperty(pool, symbol, {
      configurable: true,
      enumerable: held.enumerable ?? true,
      get: () => {
        const own = served.state();
        if (!own.has(symbol)) own.set(symbol, begin(made));
        return own.get(symbol);
      },
      set: (value: unknown) => {
        served.state().set(symbol, value);
      },
    });
  }
}

/**
 * Keep what a pool of undici holds of its connections once for each request, as `statePerRequest`
 * does for the clients above: a request opens clients of its own, and what it cannot send yet waits
 * for those and no others.
 *
 * A pool shared between requests has a request wait for a client another request opened: where the
 * application gave the pool fewer connections than requests arrive at once, and, from undici 8 on,
 * at every server reached over TLS, which a pool first asks for its protocol through one client while
 * every other request waits. What waits is sent from the request that client belongs to, over a
 * connection opened there, which is gone when that request has answered: the request that waited
 * never hears, and is ended with `your Worker's code had hung` and a 502.
 *
 * Called by the pool itself around each request it is given (`dispatch` gives it), since its fields
 * are under symbols of its own: they are known by their descriptions, read before the request, and
 * again after it for one a release first sets while it takes a request (`needDrain`, before undici 8),
 * which is then that request's, every other beginning with it unset.
 */
export function undiciPoolPerRequest<Answer>(pool: Client, dispatch: () => Answer): Answer {
  poolFieldsPerRequest(pool, UNDICI_POOL);
  try {
    return dispatch();
  } finally {
    poolFieldsPerRequest(pool, UNDICI_POOL);
  }
}

/**
 * Keep the requests that wait in a balanced pool of undici once for each request, as
 * `undiciPoolPerRequest` keeps those that wait in a pool. The pools it balances between stay the ones
 * it has, each of which opens connections for the request that asks.
 *
 * A request waits in a balanced pool once every pool of it is busy, for any of them to say that it
 * can take more, and is sent from the request in which one says so. With the wait shared, that is a
 * request over a connection of another request, which is gone when that request has answered: of
 * three requests at once that each asked for more than the pools take at a time, every one was ended
 * with `your Worker's code had hung`.
 *
 * Called by the balanced pool itself around each request it is given, as a pool calls the above.
 */
export function undiciBalancedPoolPerRequest<Answer>(pool: Client, dispatch: () => Answer): Answer {
  poolFieldsPerRequest(pool, UNDICI_BALANCED_POOL);
  try {
    return dispatch();
  } finally {
    poolFieldsPerRequest(pool, UNDICI_BALANCED_POOL);
  }
}

/** A client of undici, as far as this module asks one. */
interface UndiciDispatcher extends Client {
  readonly closed?: boolean;
  readonly destroyed?: boolean;
  readonly dispatch: (options: unknown, handler: unknown) => boolean;
  readonly emit: (event: string, ...said: unknown[]) => boolean;
  readonly on: (event: string, listener: (...said: unknown[]) => void) => unknown;
}

/** What is known of a client of undici. */
interface UndiciClient {
  /** What its constructor or its setter told it of pipelining. */
  pipelining?: unknown;
  /** Which client serves the request that asks: itself where it was made, or one made as it was. */
  own?: () => UndiciDispatcher;
  /** Whether it has been given a request as one that serves the request it was made in alone. */
  served: boolean;
}

const undiciClients = new WeakMap<Client, UndiciClient>();

/** What is known of `client`, which is first asked for by its constructor. */
function knownClient(client: Client): UndiciClient {
  const known = undiciClients.get(client) ?? { served: false };
  undiciClients.set(client, known);
  return known;
}

/** The classes of undici's client, which say so as they are defined: what one is made again by. */
const undiciKinds = new WeakSet();

/** `kind` is a class of undici's client: one of its own is made again with what it was made with. */
export function undiciClientKind(kind: WeakKey): void {
  undiciKinds.add(kind);
}

/** What a client says of its connection, which an application hears from the one it made. */
const SAID_BY_CLIENT = ['connect', 'connectionError', 'disconnect', 'drain'];

/**
 * `client` has just been made with `given`: the request it is made in is served by it, and each
 * other by one made in the same way, the first time that request gives it something to send.
 *
 * A client is one connection, and what waits for it. An application that makes one at module scope,
 * as undici's documentation has it, shares it between the requests an isolate serves at once: a
 * request waits behind another's, and is sent from the request the connection belongs to, which is
 * gone when that request has answered: the one that waited never hears, and is ended with `your
 * Worker's code had hung` and a 502. So is one an agent keeps for an origin.
 *
 * Called by the client's constructor. A class an application made from undici's is left as it is:
 * what its own constructor takes is not what it hands on.
 */
export function undiciClientMade(client: UndiciDispatcher, given: Iterable<unknown>): void {
  const Kind = client.constructor as new (...made: unknown[]) => UndiciDispatcher;
  if (!undiciKinds.has(Kind)) return;
  const made = [...given];
  knownClient(client).own = perRequest(client, () => {
    const again = new Kind(...made);
    for (const event of SAID_BY_CLIENT) again.on(event, (...said) => client.emit(event, ...said));
    return again;
  });
}

/**
 * Give `client` a request, `dispatch` doing so: by the client that serves the request being served.
 * One that is closed or destroyed says so itself. Called by the client, for each request it is given.
 */
export function undiciClientPerRequest(
  client: UndiciDispatcher,
  [options, handler]: readonly [unknown, unknown],
  dispatch: () => boolean,
): boolean {
  const known = knownClient(client);
  if (known.own === undefined || client.closed === true || client.destroyed === true) {
    return dispatch();
  }
  known.served = true;
  const own = known.own();
  return own === client ? dispatch() : own.dispatch(options, handler);
}

/**
 * The pipelining of a client of undici — how many requests it may have under way over its connection,
 * and none to say it keeps no connection once its answer is read: what it was told, for a client that
 * serves one request alone, and none for any other. `told` is what its constructor or its setter
 * assigns.
 *
 * A client that is made again for each request keeps a connection that request alone uses again.
 * Any other is one object for every request: a client of a class made from undici's, or one in code
 * of a shape this does not know. undici frees its connection a turn of the event
 * loop after the answer, when the request is mostly gone and the client stays as busy as it was, and
 * a request that lasts the turn longer leaves the next one a connection it cannot write to:
 * `Cannot perform I/O on behalf of a different request`, and a 500. Keeping none, it opens one for
 * each request it is given.
 */
export function undiciPipelining(client: Client, ...told: readonly unknown[]): unknown {
  const known = knownClient(client);
  if (told.length === 0) return known.served ? known.pipelining : 0;
  known.pipelining = told[0];
  return undefined;
}

/** One of undici's own timers, as far as this module gives it what undici asks of one. */
interface UndiciTimer {
  /** Begin to wait again, from now. */
  refresh: () => unknown;
  /** Wait no more. */
  clear: () => void;
}

/**
 * Have `timer`, which undici has just made to call `callback` with `told` in `delay` milliseconds,
 * wait by a timer of the request that makes it.
 *
 * undici keeps the timers its clients wait by — for a server's headers, for the rest of a body, for
 * a connection — in one list in its module, and looks through the list from one timer, which it
 * sets when the list gets its first. On Workers that timer ends with the request that set it. A
 * timer that was stopped stays in the list until the next look through it, which is a second away
 * at most, and every request that is answered stops its own. So a request that is answered and ends
 * before that look leaves one in the list, the list never has one alone again, and the timer is
 * never set again: from then on none of these timeouts fires in any request of the isolate, and a
 * server that stops answering holds a request until Workers end it. And the list gains every
 * request's timers, and before undici 6.20 the connection each one is for.
 *
 * Called by the timer's constructor, in the place of what it would do: the timer is never in the
 * list, and keeps the two things undici asks of one.
 */
export function undiciTimer(
  timer: UndiciTimer,
  callback: (told: unknown) => void,
  delay: number,
  told: unknown,
): void {
  let waiting = setTimeout(callback, delay, told);
  timer.refresh = () => {
    clearTimeout(waiting);
    waiting = setTimeout(callback, delay, told);
    return timer;
  };
  timer.clear = () => {
    clearTimeout(waiting);
  };
}

/** The socket of `pg-cloudflare`, as far as this module looks into it. */
interface CloudflareSocket {
  /** Set by its `destroy()`. */
  readonly destroyed?: boolean;
  /** The connection of Workers it is on, while it has one. */
  readonly _cfSocket?: { readonly opened?: PromiseLike<unknown> } | null;
  emit: (event: string, ...args: unknown[]) => boolean;
}

/**
 * Have `socket`, which `pg` connects through on Workers and is destroying because of `reason`, say
 * what a socket of Node.js says when it is destroyed.
 *
 * `pg` gives up on a server by destroying the socket it is opening (`connectionTimeoutMillis`, a
 * client's and a pool's), and learns that it has from the socket's `error` or `close`. This socket
 * tells of `close` when Workers have closed its connection, and Workers close a connection they are
 * still opening only once the attempt has ended. Against a server that drops what it is sent, the
 * timeout came, nobody was told, and the request went on waiting for as long as it was let. And it
 * tells of no `reason` at all: a client that gave up on a server that was connected and silent
 * failed with `Connection terminated unexpectedly`, where Node.js says `timeout expired`.
 *
 * So `reason` is told as an `error`, if it is one; and where the connection is not open yet,
 * `close` after it. What Workers tell of that attempt when it ends is of a socket its client has
 * given up, and is not passed on. A connection that is open is closed by the package, which tells
 * of `close` then, as it did. Both are told in the turn the socket is destroyed in, as on Node.js:
 * Workers have closed an open connection before a timer runs, and `pg` goes by the first of the
 * two it hears. Called first in the socket's `destroy()`.
 */
export function cloudflareSocketDestroyed(socket: CloudflareSocket, reason: unknown): void {
  // Destroyed a second time, a socket tells of nothing on Node.js either.
  const opening = socket.destroyed === true ? undefined : socket._cfSocket?.opened;
  if (opening === undefined) return;
  const attempt = { ended: false };
  const ended = (): void => {
    attempt.ended = true;
  };
  // eslint-disable-next-line promise/catch-or-return, unicorn/prefer-await -- Either end of the attempt is its end, and `destroy()` does not wait for one.
  opening.then(ended, ended);
  // Behind the answer above: an attempt that had ended when the socket was destroyed has said so.
  queueMicrotask(() => {
    if (reason instanceof Error) socket.emit('error', reason);
    if (attempt.ended) return;
    socket.emit('close');
    Reflect.defineProperty(socket, 'emit', {
      value: () => false,
      configurable: true,
      writable: true,
    });
  });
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
