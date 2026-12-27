import { perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/** What knex asks of the pool it makes with functions that open and close its connections. */
const TARN_POOL = [
  'acquire',
  'destroy',
  'numFree',
  'numPendingAcquires',
  'numPendingCreates',
  'numPendingValidations',
  'numUsed',
  'release',
];

/** The emitter a pool tells its events with, as far as a pool uses one. */
interface Listeners {
  listeners(event: string): unknown[];
  removeAllListeners(): void;
}

/** The listeners the application gave `own`, for a request's pool, which ends without them. */
function listenersOf(own: Instance): Listeners {
  return {
    listeners: (event) => (own['emitter'] as Listeners).listeners(event),
    removeAllListeners() {
      // What a pool does as it ends. The application's are there for the requests to come.
    },
  };
}

/** Whether a pool has a connection in use, waited for, or being made. */
function isInUse(pool: Instance): boolean {
  const counts = ['numUsed', 'numPendingAcquires', 'numPendingValidations', 'numPendingCreates'];
  return counts.some((name) => (pool[name] as () => number)() > 0);
}

/**
 * `tarn`'s `Pool`, in which knex keeps the connections it opens, whichever database they are to:
 * served one per request (`database-pools.ts`, which says why).
 */
export function scopedTarnPool(RealPool: InstanceClass): InstanceClass {
  return class Pool extends servedClass(RealPool, TARN_POOL) {
    constructor(...args: unknown[]) {
      super(...args);
      serve(
        this,
        perRequest<Instance>(
          this,
          () => {
            const pool = new RealPool(...args);
            pool['emitter'] = listenersOf(this);
            return pool;
          },
          isInUse,
        ),
      );
    }
  };
}
