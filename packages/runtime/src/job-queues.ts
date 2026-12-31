import { asMade, perRequest } from './per-request.ts';
import {
  type Instance,
  type InstanceClass,
  memberOf,
  serve,
  serveField,
  servedClass,
} from './served-classes.ts';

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
 *
 * The queue an application makes runs no job itself, not even one of the request it is made in: it
 * has the application's listeners, which are told of every request's jobs, and a queue listens to
 * itself as well (`onIdle`). The request it is made in was told that it was done as another was.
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

/** Whether a queue runs a job, or keeps one: a queue that is paused may be about to go on. */
function isInUse({ pending, size }: Instance): boolean {
  return (pending as number) > 0 || (size as number) > 0;
}

type Method = (...args: unknown[]) => unknown;

/** `queue`, which tells the listeners the application gave `own` what it tells its own. */
function tellingAlso(own: Instance, queue: Instance): Instance {
  // An `EventTarget` since release 10, an event emitter before.
  const name = 'emit' in queue ? 'emit' : 'dispatchEvent';
  const tell = queue[name] as Method;
  queue[name] = (...event: unknown[]): unknown => {
    Reflect.apply(tell, queue, event);
    return Reflect.apply(own[name] as Method, own, event);
  };
  return queue;
}

export function scopedPQueue(RealQueue: InstanceClass): InstanceClass {
  return class PQueue extends servedClass(RealQueue, P_QUEUE) {
    /** Whether anybody has started it: one that is paused until it can be run is not paused again. */
    #isStarted = false;

    constructor(...args: unknown[]) {
      super(...args);
      // Releases 7.4 to 9 keep it in a field.
      if (memberOf(RealQueue, 'timeout') === undefined) serveField(this, 'timeout');
      const first = tellingAlso(this, new RealQueue(...args));
      const setUp = asMade(() => {
        const { concurrency, isPaused, timeout } = first;
        return { isPaused, settings: { concurrency, timeout } };
      });
      const create = (): Instance => {
        const { isPaused, settings } = setUp();
        const queue = Object.assign(new RealQueue(...args), settings);
        const isWaiting = isPaused === true && !this.#isStarted;
        Reflect.apply(queue[isWaiting ? 'pause' : 'start'] as Method, queue, []);
        // Not before. As it is set up it says that it is idle, and a listener that asked it for its
        // size then would have the request make another.
        return tellingAlso(this, queue);
      };
      serve(this, perRequest<Instance>(first, create, isInUse));
    }

    start(): unknown {
      this.#isStarted = true;
      return Reflect.apply(super['start'] as Method, this, []);
    }
  };
}
