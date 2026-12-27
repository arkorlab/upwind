import { perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/** What `mariadb`'s own objects, which are what an application holds, ask of the pool they wrap. */
const MARIADB_POOL = [
  'activeConnections',
  'closed',
  'end',
  'escape',
  'escapeId',
  'getConnection',
  'idleConnections',
  'release',
  'taskQueueSize',
  'toString',
  'totalConnections',
];

/** What the pool tells of besides what it tells itself. */
const MARIADB_EVENTS = ['acquire', 'connection', 'connectionClosed', 'enqueue', 'error', 'release'];

/** Whether the pool opens a connection now, which it asks itself before each. */
const MARIADB_OPENS = '_shouldCreateMoreConnections';

/** What the pool hands each connection it has opened, since 3.5.1; before, it is an event. */
const MARIADB_OPENED = '_onNewConnection';

/**
 * A pool that opens a connection where one is waited for. `mariadb`'s opens ten as it is made, one
 * after another, to have them ready: in a request, all but those it asks for are for nothing.
 */
function unhurriedPool(RealPool: InstanceClass): InstanceClass {
  class Pool extends RealPool {}
  const opens = Reflect.get(RealPool.prototype, MARIADB_OPENS) as (this: Instance) => boolean;
  function opensNow(this: Instance): boolean {
    const waiting = (this['taskQueueSize'] as () => number)();
    return waiting > 0 && Reflect.apply(opens, this, []);
  }
  Object.defineProperty(Pool.prototype, MARIADB_OPENS, { value: opensNow, configurable: true });
  return Pool;
}

/** A pool of the request's own that stands for `own`, whose listeners hear what it tells. */
function mariadbPool(RealPool: InstanceClass, own: Instance): Instance {
  type Listener = (...event: unknown[]) => unknown;
  const pool = new RealPool(own['opts']);
  const listen = (pool['on'] as Listener).bind(pool);
  for (const event of MARIADB_EVENTS) {
    listen(event, (...told: unknown[]) =>
      Reflect.apply(own['emit'] as Listener, own, [event, ...told]),
    );
  }
  pool[MARIADB_OPENED] = (...connection: unknown[]): unknown =>
    Reflect.apply(own[MARIADB_OPENED] as Listener, own, connection);
  return pool;
}

/** Whether a pool has a connection in use, or asked for. */
function isInUse(pool: Instance): boolean {
  return ['activeConnections', 'taskQueueSize'].some((name) => (pool[name] as () => number)() > 0);
}

/**
 * `mariadb`'s `Pool`, which its promise API, its callback API and its clusters are made on, and
 * Prisma's driver adapter for MySQL: served one per request (`database-pools.ts`, which says why).
 */
export function scopedMariadbPool(RealPool: InstanceClass): InstanceClass {
  const Unhurried = unhurriedPool(RealPool);
  return class Pool extends servedClass(Unhurried, MARIADB_POOL) {
    constructor(...args: unknown[]) {
      super(...args);
      serve(
        this,
        perRequest<Instance>(this, () => mariadbPool(Unhurried, this), isInUse),
      );
    }
  };
}
