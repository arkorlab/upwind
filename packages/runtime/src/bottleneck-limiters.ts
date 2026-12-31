import { asMade, eachRequest, lasting, perRequest } from './per-request.ts';
import {
  type Instance,
  type InstanceClass,
  serve,
  serveField,
  servedClass,
} from './served-classes.ts';

/**
 * Bottleneck, which starts an application's jobs a few at a time and some time apart, served one
 * per request, as `p-queue` is (`job-queues.ts`, which says why).
 *
 * GitHub's client sends what it asks through it, and HubSpot's where it is given `limiterOptions`.
 * Each client of `octokit` does so through the same limiters, however many are made: two visitors who
 * wrote to GitHub at the same moment had one of them wait for good, and every later one.
 */

/** What an application asks of a limiter, but its listeners and `wrap`, which has it `schedule`. */
const LIMITER = [
  'chain',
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

/** What is read of a limiter: a group asks its store, and others can count over its connection. */
const LIMITER_FIELDS = ['_store', 'connection', 'datastore'];

type Method = (...args: unknown[]) => unknown;

/** What an instance tells its listeners with, and keeps them in. */
interface Events {
  readonly _events: Record<string, { readonly cb: Method }[] | undefined>;
  trigger: (name: string, ...args: unknown[]) => Promise<unknown>;
}

/** Has what `made` tells its listeners told to those the application gave `own`. */
export function tellListeners(own: Instance, made: Instance): void {
  const events = made['Events'] as Events;
  const given = own['Events'] as Events;
  // The connection a limiter or a group has made tells the listeners of that one.
  if (events === given) return;
  events.trigger = (name, ...args) => {
    // It listens to itself as it stops, for the jobs that are being run.
    const itsOwn = events._events[name];
    if (itsOwn !== undefined) for (const { cb } of itsOwn) cb(...args);
    return given.trigger(name, ...args);
  };
}

/** Whether a limiter has jobs that are yet to be done. */
function hasJobs(limiter: Instance): boolean {
  const counts = (limiter['counts'] as () => Record<string, number>)();
  return Object.entries(counts).some(([state, count]) => state !== 'DONE' && count > 0);
}

function scopedLimiter(RealLimiter: InstanceClass): InstanceClass {
  return class Bottleneck extends servedClass(RealLimiter, LIMITER) {
    constructor(...args: unknown[]) {
      const [options, ...invalid] = args as [Instance?, ...unknown[]];
      // It runs no job, and needs no connection of its own.
      super({ id: options?.['id'] }, ...invalid);
      for (const name of LIMITER_FIELDS) serveField(this, name);
      const make = (settings: Instance): Instance => {
        const limiter = new RealLimiter(settings);
        tellListeners(this, limiter);
        const update = limiter['updateSettings'] as Method;
        limiter['updateSettings'] = async (changed?: Instance) => {
          Object.assign(settings, changed);
          await Reflect.apply(update, limiter, [changed]);
          return this;
        };
        return limiter;
      };
      // As they are now: a group gives each of its limiters the same options, changed for each.
      const given = { ...options };
      const first = make(given);
      // With the limiter its jobs go through as well (`chain`).
      const setUp = asMade(() => ({ settings: { ...given }, chained: first['_limiter'] }));
      const create = (): Instance => {
        const { chained, settings } = setUp();
        // What Redis has of it is cleared once, where the application says so, not for each request.
        const limiter = make({ ...settings, clearDatastore: false });
        limiter['_limiter'] = chained;
        return limiter;
      };
      serve(this, perRequest<Instance>(first, create, hasJobs));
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
      const make = (): Instance => {
        const batcher = new RealBatcher(...args);
        tellListeners(this, batcher);
        return lastingBatches(batcher);
      };
      serve(
        this,
        perRequest<Instance>(make(), make, ({ _arr }) => (_arr as unknown[]).length > 0),
      );
    }
  };
}

/**
 * A class that makes a limiter for each key it is asked for: of `Limiter`. One that nobody has asked
 * for in its `timeout` is forgotten, as in Node.js: by a timer there, which on workerd ends with the
 * request the group is made in. GitHub's client has a key for each installation of an app.
 */
function groupOf(RealGroup: InstanceClass, Limiter: InstanceClass): InstanceClass {
  return class Group extends RealGroup {
    /** When each key was last asked for, the one it is longest ago for first. */
    readonly #asked = new Map<string, number>();
    /** Each request's by their keys, forgotten or not: its next job may still have one to wait for. */
    readonly #given = eachRequest(new Map<string, unknown>(), () => new Map<string, unknown>());

    constructor(...args: unknown[]) {
      super(...args);
      this['Bottleneck'] = Limiter;
    }

    key(name = ''): unknown {
      const instances = this['instances'] as Instance;
      const given = this.#given();
      if (given.has(name)) instances[name] = given.get(name);
      const now = Date.now();
      this.#asked.delete(name);
      this.#asked.set(name, now);
      for (const [idle, asked] of this.#asked) {
        if (now - asked <= (this['timeout'] as number)) break;
        this.#asked.delete(idle);
        Reflect.deleteProperty(instances, idle);
      }
      const limiter: unknown = Reflect.apply(super['key'] as Method, this, [name]);
      given.set(name, limiter);
      return limiter;
    }

    async deleteKey(name = ''): Promise<unknown> {
      const isDeleted: unknown = await Reflect.apply(super['deleteKey'] as Method, this, [name]);
      this.#given().delete(name);
      return isDeleted;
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
