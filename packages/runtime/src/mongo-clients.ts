import { begin, eachRequest, lasting } from './per-request.ts';
import { type Instance, type InstanceClass, serve, serveField } from './served-classes.ts';

/**
 * The client an application on MongoDB creates once, at module scope, served per request
 * (`database-pools.ts`, which says why): `mongodb`'s `MongoClient`, which Mongoose drives as well.
 *
 * A client connects itself at the first operation that finds it has no `topology`, where it keeps its
 * connections to every server and what watches over them. Each request finds it so once, and has a
 * topology of its own from there on; the databases, collections and models an application made of the
 * client ask the client for it at every operation. On workerd as it is, requests in turn found the
 * connections of the one before broken and made new ones, and of requests at once some failed.
 */

/** The calls that are opening a client's connections, or closing them. */
const LOCKS = ['connectionLock', 'closeLock'];

/** What it has open on them, which it closes as it is closed itself. */
const OPENED = ['activeCursors', 'activeSessions'];

/**
 * What a topology tells of watching its servers, which a request's does only as long as it is there.
 * Mongoose takes it for the state of the client: disconnected while another request's topology finds
 * its servers, or once the last heartbeat is a while ago, and holds operations back.
 */
const WATCHING = new Set<unknown>([
  'serverDescriptionChanged',
  'serverHeartbeatFailed',
  'serverHeartbeatStarted',
  'serverHeartbeatSucceeded',
  'topologyDescriptionChanged',
]);

/** The topology a client had last, in whichever request. */
const LAST = new WeakMap<Instance, unknown>();

/** What operations are sent in: a session of their own, where the application gives them none. */
interface MongoSession {
  readonly explicit?: boolean;
  inTransaction(): boolean;
}

/**
 * Whether a client is connecting, or has a transaction or a cursor open. A cursor has a session of its
 * own until it is closed. Of any other operation, `lastingOperation` tells.
 */
function isInUse({ connectionLock, activeSessions }: Instance): boolean {
  if (connectionLock !== undefined) return true;
  const sessions = [...((activeSessions ?? []) as Iterable<MongoSession>)];
  return sessions.some((session) => session.explicit !== true || session.inTransaction());
}

type Execute = (client: unknown, operation: unknown, more?: unknown) => unknown;

/**
 * What every operation of a client goes through (`executeOperation`): a request lasts until those it
 * has begun are done, in a session of the application's as well. Up to release 5 it takes a callback,
 * and since release 6 how much time there is.
 */
export function lastingOperation(execute: Execute): Execute {
  return (client, operation, more) => {
    if (typeof more !== 'function') {
      return lasting(execute(client, operation, more) as Promise<unknown>);
    }
    const callback = more as (...answer: unknown[]) => unknown;
    const end = begin();
    return execute(client, operation, (...answer: unknown[]) => {
      end();
      return callback(...answer);
    });
  };
}

/** What a bulk operation reads of the client of a collection, in every release from 4. */
interface MongoCollection {
  readonly client?: Instance;
  readonly s: { readonly db?: { readonly s: { readonly client: Instance } } };
}

/**
 * The topology a bulk operation reads the limits of its server from as it is made. That is before
 * anything has connected in a request, where the client did in another: what that one was told
 * holds.
 */
export function bulkTopology(
  collection: MongoCollection,
  getTopology: (collection: MongoCollection) => unknown,
): unknown {
  const client = collection.client ?? collection.s.db?.s.client;
  const { topology = LAST.get(client ?? {}) } = client ?? {};
  return topology ?? getTopology(collection);
}

export function scopedMongoClient(RealClient: InstanceClass): InstanceClass {
  return class MongoClient extends RealClient {
    constructor(...args: unknown[]) {
      super(...args);
      const state = this['s'] as Instance;
      // Not every release counts both.
      const opened = OPENED.filter((name) => state[name] instanceof Set);
      // A request keeps its own of these, and nothing in them at first.
      const current = eachRequest<Instance>(
        this,
        () => Object.fromEntries(opened.map((name) => [name, new Set()])),
        isInUse,
      );
      serve(this, current);
      serve(state, () => (current() === this ? state : current()));
      for (const name of LOCKS) serveField(this, name);
      serveField(this, 'topology', {
        written: (topology) => {
          if (topology !== undefined) LAST.set(this, topology);
        },
      });
      for (const name of opened) serveField(state, name);
      const emit = this['emit'] as (...event: unknown[]) => boolean;
      this['emit'] = (...event: unknown[]): boolean =>
        (current() === this || !WATCHING.has(event[0])) && Reflect.apply(emit, this, event);
    }
  };
}
