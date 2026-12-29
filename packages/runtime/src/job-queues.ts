import { perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/**
 * `p-queue`, which starts an application's jobs a few at a time, served one per request
 * (`database-pools.ts`, which says why); and so is Bottleneck (`bottleneck-limiters.ts`).
 *
 * One kept at module scope takes the jobs of every request, and whichever job ends starts the next.
 * On workerd that one was started in a request that was not its own, and cut off as that request
 * ended: its own was never answered, and the queue, which went on counting it as running, started
 * none of those that came after it.
 *
 * So what a queue limits is what one request does at once, as a pool of connections does. No
 * request waits for the jobs of another, nor for one that was cut off.
 */

/** What an application asks of a queue, in one release or another. */
const P_QUEUE = [
  'add',
  'addAll',
  'clear',
  'concurrency',
  'isPaused',
  'isRateLimited',
  'isSaturated',
  'onEmpty',
  'onError',
  'onIdle',
  'onPendingZero',
  'onRateLimit',
  'onRateLimitCleared',
  'onSizeLessThan',
  'pause',
  'pending',
  'runningTasks',
  'setPriority',
  'size',
  'sizeBy',
  'start',
  'timeout',
];

/** What an application may have set on its queue since it made it. */
const SETTINGS = ['concurrency', 'timeout'];

/** Whether a queue runs a job, or is going to. */
function isInUse({ isPaused, pending, size }: Instance): boolean {
  return (pending as number) > 0 || (isPaused !== true && (size as number) > 0);
}

type Method = (...args: unknown[]) => unknown;

/** Has what `queue` tells its listeners told to those the application gave `own` as well. */
function tellAlso(own: Instance, queue: Instance): void {
  // An `EventTarget` since release 10, an event emitter before.
  const name = 'emit' in queue ? 'emit' : 'dispatchEvent';
  const tell = queue[name] as Method;
  queue[name] = (...event: unknown[]): unknown => {
    Reflect.apply(tell, queue, event);
    return Reflect.apply(own[name] as Method, own, event);
  };
}

export function scopedPQueue(RealQueue: InstanceClass): InstanceClass {
  const real = Reflect.get(RealQueue, 'prototype') as Instance;
  return class PQueue extends servedClass(RealQueue, P_QUEUE) {
    constructor(...args: unknown[]) {
      super(...args);
      // Of the application's own queue: `this[name]` would ask for the very one that is being made.
      const own = (name: string): unknown =>
        Reflect.has(real, name) ? Reflect.get(real, name, this) : this[name];
      const create = (): Instance => {
        const queue = new RealQueue(...args);
        for (const name of SETTINGS) queue[name] = own(name);
        // One that is made to wait for it, by `autoStart: false`, may have been started since.
        if (own('isPaused') === false) Reflect.apply(queue['start'] as Method, queue, []);
        tellAlso(this, queue);
        return queue;
      };
      serve(this, perRequest<Instance>(this, create, isInUse));
    }
  };
}
