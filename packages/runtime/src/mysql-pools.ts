import { perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/** What a pool of `mysql2` is made with, and keeps as its `config`. */
interface MysqlPoolConfig extends Instance {
  readonly connectionConfig: Instance;
}

/** An object of the same class, with the same properties but for `changes`. */
function copyOf<T extends Instance>(value: T, changes: Partial<T> = {}): T {
  const copy = Object.create(Reflect.getPrototypeOf(value)) as T;
  return Object.assign(copy, value, changes);
}

/** A pool of the request's own that stands for `own`, whose listeners hear what it emits. */
function mysqlPool(RealPool: InstanceClass, own: Instance): Instance {
  type Listener = (...event: unknown[]) => unknown;
  const config = own['config'] as MysqlPoolConfig;
  const pool = new RealPool({
    config: copyOf(config, { connectionConfig: copyOf(config.connectionConfig) }),
  });
  pool['emit'] = (...event: unknown[]): unknown =>
    Reflect.apply(own['emit'] as Listener, own, event);
  return pool;
}

/** Whether a pool has a connection in use, or waited for. */
function isInUse(pool: Instance): boolean {
  const lengthOf = (name: string): number => (pool[name] as { readonly length: number }).length;
  const inUse = lengthOf('_allConnections') - lengthOf('_freeConnections');
  return inUse > 0 || lengthOf('_connectionQueue') > 0;
}

/**
 * `mysql2`'s `Pool`, which an application on MySQL creates once, at module scope, itself or for
 * Drizzle, Kysely and TypeORM to drive: served one per request (`database-pools.ts`, which says
 * why). What its queries go through is the request's: `query` and `execute` ask the pool for a
 * connection, which releases itself to the pool it is of. Its events — `connection`, with which an
 * application prepares each session — are told by the application's pool, where the listeners are.
 *
 * A pool writes itself on its options, so each has its own. They are read as they are then: a
 * password the application puts there later, as one that expires is, is the next request's.
 */
export function scopedMysqlPool(RealPool: InstanceClass): InstanceClass {
  return class Pool extends servedClass(RealPool, ['getConnection', 'releaseConnection', 'end']) {
    constructor(...args: unknown[]) {
      super(...args);
      serve(
        this,
        perRequest<Instance>(this, () => mysqlPool(RealPool, this), isInUse),
      );
    }
  };
}
