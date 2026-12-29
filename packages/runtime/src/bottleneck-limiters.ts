import { lasting, perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/**
 * Bottleneck, which starts an application's jobs a few at a time and some time apart, served one
 * per request, as `p-queue` is (`job-queues.ts`, which says why).
 *
 * GitHub's client and HubSpot's send what they ask through it. Each client of `octokit` does so
 * through the same limiters, however many are made: two visitors who wrote to GitHub at the same
 * moment had one of them wait for good, and every later one.
 */

/** What an application asks of a limiter, but its listeners, `chain` and `wrap`. */
const LIMITER = [
  'check',
  'clients',
  'clusterQueued',
  'counts',
  'currentReservoir',
  'disconnect',
  'done',
  'empty',
  'incrementReservoir',
  'jobStatus',
  'jobs',
  'publish',
  'queued',
  'ready',
  'running',
  'schedule',
  'stop',
  'submit',
  'updateSettings',
];

/** What an instance tells its listeners with, and keeps them in. */
interface Events {
  _events: unknown;
  trigger: (...event: unknown[]) => Promise<unknown>;
}

/** Has what `made` tells its listeners told to those the application gave `own`. */
export function shareListeners(own: Instance, made: Instance): void {
  (made['Events'] as Events)._events = (own['Events'] as Events)._events;
}

/** Whether a limiter has jobs that are yet to be done. */
function hasJobs(limiter: Instance): boolean {
  const counts = (limiter['counts'] as () => Record<string, number>)();
  return Object.entries(counts).some(([state, count]) => state !== 'DONE' && count > 0);
}

function scopedLimiter(RealLimiter: InstanceClass): InstanceClass {
  return class Bottleneck extends servedClass(RealLimiter, LIMITER) {
    constructor(...args: unknown[]) {
      super(...args);
      // As they are now: a group gives each of its limiters the same options, changed for each.
      const given = args.map((options) => ({ ...(options as Instance) }));
      const create = (): Instance => {
        const limiter = new RealLimiter(...given);
        shareListeners(this, limiter);
        // The limiter its jobs go through as well (`chain`).
        limiter['_limiter'] = this['_limiter'];
        return limiter;
      };
      serve(this, perRequest<Instance>(this, create, hasJobs));
    }
  };
}

/** Has a request last until what is told of a batch, which nothing waits for, is done with it. */
function lastingBatches(batcher: Instance): Instance {
  const events = batcher['Events'] as Events;
  const { trigger } = events;
  events.trigger = (...event) => lasting(Reflect.apply(trigger, events, event));
  return batcher;
}

/** What gathers what an application gives it, to hand it on a batch at a time. */
function scopedBatcher(RealBatcher: InstanceClass): InstanceClass {
  return class Batcher extends servedClass(RealBatcher, ['add']) {
    constructor(...args: unknown[]) {
      super(...args);
      lastingBatches(this);
      const create = (): Instance => {
        const batcher = lastingBatches(new RealBatcher(...args));
        shareListeners(this, batcher);
        return batcher;
      };
      serve(
        this,
        perRequest<Instance>(this, create, ({ _arr }) => (_arr as unknown[]).length > 0),
      );
    }
  };
}

/** A class that makes a limiter for each key it is asked for: of `Limiter`. */
function groupOf(RealGroup: InstanceClass, Limiter: InstanceClass): InstanceClass {
  return class Group extends RealGroup {
    constructor(...args: unknown[]) {
      super(...args);
      this['Bottleneck'] = Limiter;
    }
  };
}

/** `Bottleneck`, as the application requires it, with the other classes on it. */
type BottleneckClass = InstanceClass & {
  readonly Batcher?: InstanceClass;
  readonly Group: InstanceClass;
};

export function scopedBottleneck(Real: BottleneckClass): InstanceClass {
  // Before release 2.12, which brought it, a limiter is another one: it is left as it is.
  if (Real.Batcher === undefined) return Real;
  const Limiter = scopedLimiter(Real);
  return Object.assign(Limiter, {
    Batcher: scopedBatcher(Real.Batcher),
    Group: groupOf(Real.Group, Limiter),
    default: Limiter,
  });
}
