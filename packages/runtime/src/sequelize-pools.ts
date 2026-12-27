import { begin, perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/** What Sequelize asks of the pool it makes with functions that open and close its connections. */
const SEQUELIZE_POOL = [
  'acquire',
  'available',
  'destroy',
  'destroyAllNow',
  'drain',
  'release',
  'size',
  'using',
  'waiting',
];

/** Whether a pool has a connection in use, or waited for. */
function isInUse({ using, waiting }: Instance): boolean {
  return (using as number) > 0 || (waiting as number) > 0;
}

/**
 * `sequelize-pool`'s `Pool`, in which Sequelize keeps the connections it opens, whichever database
 * they are to: served one per request (`database-pools.ts`, which says why).
 */
export function scopedSequelizePool(RealPool: InstanceClass): InstanceClass {
  return class Pool extends servedClass(RealPool, SEQUELIZE_POOL) {
    constructor(...args: unknown[]) {
      super(...args);
      serve(
        this,
        perRequest<Instance>(this, () => new RealPool(...args), isInUse),
      );
    }
  };
}

/** What hands Sequelize its connections, whichever database they are to. */
interface ConnectionManager {
  getConnection(options?: unknown): PromiseLike<unknown>;
}

type ConnectionManagerClass = new (...args: unknown[]) => ConnectionManager;

/**
 * Sequelize's connection manager, which asks a server for its version before anything else, on a
 * connection that is in no pool, and keeps the answer for every request there is: the one that asks
 * lasts until it has it (`per-request.ts`).
 */
export function lastingConnections(RealManager: ConnectionManagerClass): ConnectionManagerClass {
  return class ConnectionManager extends RealManager {
    override getConnection(options?: unknown): PromiseLike<unknown> {
      const end = begin();
      // Handed on as it is: before release 6 it is a promise with methods of its own.
      const connection = super.getConnection(options);
      // eslint-disable-next-line unicorn/prefer-await, promise/catch-or-return -- its own `then`, which leaves it as it is; Sequelize hears of its failure.
      connection.then(end, end);
      return connection;
    }
  };
}
