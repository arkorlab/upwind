import { perRequest } from './per-request.ts';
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
        perRequest<Instance>(this, () => new RealPool(...args)),
      );
    }
  };
}
