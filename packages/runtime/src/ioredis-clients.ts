import { EventEmitter } from 'node:events';

import { eachRequest, holdRequest } from './per-request.ts';
import {
  type Instance,
  type InstanceClass,
  memberOf,
  serve,
  servedClass,
  serveField,
} from './served-classes.ts';

/**
 * The client an application makes once with `new Redis()` or `new Cluster()` of `ioredis`, in which
 * BullMQ keeps its queues as well, served one per request (`database-pools.ts`, which says why).
 *
 * A client sends every command, and every pipeline, with the one of its methods that has the
 * connection, and that is where a request's own client takes over. The application's never connects
 * in a request itself: it has the options, the scripts and the listeners, which hear what a
 * request's client emits. On workerd as it is, a request found the connection of another broken and
 * made it again after a wait, and of requests at once some failed.
 */

type Method = (...args: unknown[]) => unknown;

/** What this module calls of a client or a cluster, in every release from 4. */
interface IoredisClient extends Instance {
  readonly isCluster?: boolean;
  readonly options: Record<string, unknown>;
  readonly status: string;
  /** The commands an application defines, from a script or by name: a client has each as a method. */
  scriptsSet: Readonly<Record<string, unknown>>;
  addedBuiltinSet: ReadonlySet<string>;
  connect(): Promise<unknown>;
  emit: Method;
  flushQueue(error: Error): void;
  listeners: (event: string | symbol) => unknown[];
}

/** Where a client keeps its commands until they are answered, and until it can send them. */
interface IoredisQueues {
  readonly commandQueue: { readonly length: number };
  readonly offlineQueue: { readonly length: number };
}

/** What has the connection, or is worked out from it. */
const MEMBERS = [
  'connect',
  'delayUntilReady',
  'disconnect',
  'mode',
  'multi',
  'nodes',
  'pipeline',
  'quit',
  'refreshSlotsCache',
  'sendCommand',
];
const FIELDS = ['_autoPipelines', '_runningAutoPipelines', 'condition', 'slots', 'stream'];

/** What a client is while it is connecting for the first time, or again after a while. */
const ATTEMPTING: ReadonlySet<string> = new Set(['connect', 'connecting']);
/** What a client is before it is ready, while nothing has failed. */
const CONNECTING: ReadonlySet<string> = new Set([...ATTEMPTING, 'wait']);

/**
 * How long a request goes on, once answered, to learn whether Redis is there. An application may
 * answer without it, and sooner than a connection is made.
 */
const LEARNING_MS = 1000;

const { emit, listeners } = EventEmitter.prototype as unknown as IoredisClient;

/** The listeners `client` has itself. */
function heard(client: IoredisClient, event: unknown): unknown[] {
  return Reflect.apply(listeners, client, [event]) as unknown[];
}

function isOptions(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a client has commands to send, or some whose answer is yet to come. */
function isAsking({ commandQueue, offlineQueue }: Partial<IoredisQueues>): boolean {
  return [commandQueue, offlineQueue].some((queue) => (queue?.length ?? 0) > 0);
}

async function elapsed(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Has `client` connect, whichever way that ends. */
async function connected(client: IoredisClient): Promise<void> {
  try {
    await client.connect();
  } catch {
    // The client emits why it could not connect, and connects again.
  }
}

/** The arguments a client is made with, but that it waits to be connected. */
function waiting(args: readonly unknown[]): unknown[] {
  const given = args.filter((arg) => arg !== null && arg !== undefined && !isOptions(arg));
  return [...given, { ...args.find((arg) => isOptions(arg)), lazyConnect: true }];
}

/** The clients that stand for the one an application made, which is `own`. */
class Session {
  readonly #own: IoredisClient;
  readonly #duplicate: Method;
  /** Whether a client connects by itself. One that waits does once it is told to, or has a command. */
  #opened = false;
  /** Whether Redis was there when a client last connected, or lost its connection. */
  #up: boolean | undefined;
  /** The database the application selected last, in whichever request: the next go on from there. */
  #selected: Readonly<Record<string, unknown>> = {};
  /** The client of the request the application's was made in. */
  #first: IoredisClient | undefined;

  constructor(own: IoredisClient, duplicate: Method) {
    this.#own = own;
    this.#duplicate = duplicate;
  }

  /** `client` connects. What it is told to send before that waits. */
  #open(client: IoredisClient): void {
    const connecting = connected(client);
    if (this.#up !== true) holdRequest(Promise.race([connecting, elapsed(LEARNING_MS)]));
  }

  /** What `client` has to have for a pipeline of its own to have the commands an application defined. */
  #define(client: IoredisClient): void {
    const own = this.#own;
    const { scriptsSet, addedBuiltinSet } = own;
    Object.assign(client, { scriptsSet, addedBuiltinSet });
    for (const name of [Object.keys(scriptsSet), [...addedBuiltinSet]].flat()) {
      for (const method of [name, `${name}Buffer`]) client[method] = own[method];
    }
  }

  #create(): IoredisClient {
    const own = this.#own;
    const options = { ...this.#selected, enableOfflineQueue: true, lazyConnect: true };
    const args = own.isCluster === true ? [[], options] : [options];
    const client = Reflect.apply(this.#duplicate, own, args) as IoredisClient;
    for (const name of ['pipeline', 'multi']) {
      const begin = client[name] as Method;
      client[name] = (...given: unknown[]) => {
        this.#define(client);
        return Reflect.apply(begin, client, given);
      };
    }
    client.listeners = (event) => [...heard(client, event), ...own.listeners(event)];
    client.emit = (...event) => {
      this.#heard(client, event);
      const told = [client, own].filter((each) => heard(each, event[0]).length > 0);
      for (const each of told) Reflect.apply(emit, each, event);
      return told.length > 0;
    };
    if (this.#opened) this.#open(client);
    return client;
  }

  #heard(client: IoredisClient, [event, value]: readonly unknown[]): void {
    if (event === 'select') this.#selected = { db: value };
    if (event !== 'ready' && event !== 'close') return;
    this.#up = event === 'ready';
    // The application did not ask for this connection, and could not wait for it. From here on,
    // what cannot be sent at once is refused where it wants that.
    const { enableOfflineQueue } = this.#own.options;
    client.options['enableOfflineQueue'] = enableOfflineQueue;
    if (event === 'close' && enableOfflineQueue === false) {
      client.flushQueue(
        new Error("Stream isn't writeable and enableOfflineQueue options is false"),
      );
    }
  }

  /**
   * What the application is told of a request's client. One that is connecting is ready, where Redis
   * was there the last time: what the application sends waits for the connection.
   */
  #status({ status }: IoredisClient): string {
    return this.#up === true && CONNECTING.has(status) ? 'ready' : status;
  }

  /**
   * Whether `client` has a command under way, or, where the application made its own in this
   * request, is connecting: what is built on it, as a queue of BullMQ is, may wait for that once,
   * for every request to come.
   */
  #isInUse(client: IoredisClient): boolean {
    const nodes = client.isCluster === true ? (client['nodes'] as () => IoredisClient[])() : [];
    return (
      [client, ...nodes].some((each) => isAsking(each as Partial<IoredisQueues>)) ||
      (client === this.#first && ATTEMPTING.has(client.status))
    );
  }

  /** Has requests served by clients of their own from here on: connected, or not `opened` yet. */
  begin(opened: boolean): void {
    const own = this.#own;
    this.#opened = opened;
    const current = eachRequest(
      own,
      () => this.#create(),
      (client) => this.#isInUse(client),
    );
    serve(own, current);
    for (const name of FIELDS) serveField(own, name);
    serveField(own, 'status', { read: (client) => this.#status(client as IoredisClient) });
    this.#first = current();
    // As it does in Node.js, where the application did not ask it to wait.
    if (opened && this.#first === own) this.#open(own);
  }
}

/** The exports of `ioredis`: its `Redis`, with the others on it. */
type IoredisModule = InstanceClass & { readonly Cluster: InstanceClass };

/** `Redis`, or `Cluster`, served per request. */
function servedClient(Real: InstanceClass): InstanceClass {
  const duplicate = memberOf(Real, 'duplicate')?.value as Method;

  /** Has requests' clients stand for `client`, which was made to wait, as the application asked or not. */
  function begin(client: Instance, lazyConnect: unknown): void {
    const own = client as IoredisClient;
    own.options['lazyConnect'] = lazyConnect;
    new Session(own, duplicate).begin(lazyConnect !== true);
  }

  return class Client extends servedClass(Real, MEMBERS) {
    static createClient(...args: unknown[]): Instance {
      return new Client(...args);
    }

    constructor(...args: unknown[]) {
      super(...waiting(args));
      begin(this, args.find((arg) => isOptions(arg))?.['lazyConnect'] ?? false);
    }

    duplicate(...args: unknown[]): Instance {
      const own = this as unknown as IoredisClient;
      const nodes = own.isCluster === true ? [args[0] ?? []] : [];
      const changed = args[nodes.length] as Instance | undefined;
      const options = { ...changed, lazyConnect: true };
      const client = Reflect.apply(duplicate, this, [...nodes, options]) as Instance;
      Object.setPrototypeOf(client, Client.prototype);
      begin(client, changed?.['lazyConnect'] ?? own.options['lazyConnect']);
      return client;
    }
  };
}

/** `ioredis`, as the application requires it: everything as it is, but `Redis` and `Cluster`. */
export function scopedIoredis(ioredis: IoredisModule): InstanceClass {
  const Redis = servedClient(ioredis);
  const scoped = { Cluster: servedClient(ioredis.Cluster), Redis, default: Redis };
  for (const [name, value] of Object.entries(scoped)) {
    Object.defineProperty(Redis, name, { value, enumerable: true });
  }
  for (const name of Reflect.ownKeys(ioredis)) {
    if (Object.hasOwn(Redis, name)) continue;
    const exported = Reflect.getOwnPropertyDescriptor(ioredis, name) as PropertyDescriptor;
    Object.defineProperty(Redis, name, exported);
  }
  return Redis;
}
