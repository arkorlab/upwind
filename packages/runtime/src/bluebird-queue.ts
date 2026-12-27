import { eachRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/** What the rest of Bluebird asks of the queue. */
const BLUEBIRD_QUEUE = [
  'haveItemsQueued',
  'invoke',
  'invokeFirst',
  'invokeLater',
  'settlePromises',
];

/**
 * The class of the queue in which Bluebird keeps the callbacks of all its promises, served one per
 * request.
 *
 * It makes one queue for the process and has a timer empty it, and on workerd a timer belongs to the
 * request that set it. The callbacks of other requests ran in that one, where what they ask of the
 * network fails with "Cannot perform I/O on behalf of a different request". And where the request
 * ended before its timer, the queue went on waiting for it: no callback of any later request ran.
 */
export function scopedBluebirdQueue(RealQueue: InstanceClass): InstanceClass {
  return class Async extends servedClass(RealQueue, BLUEBIRD_QUEUE) {
    constructor(...args: unknown[]) {
      super(...args);
      const create = (): Instance => {
        /** Has `drain` empty the queue once the code that is running has run. */
        type Schedule = (drain: () => void) => void;
        const queue = new RealQueue(...args);
        // The application's, which `Promise.setScheduler` may change at any time.
        const schedule: Schedule = (drain) => {
          (this['_schedule'] as Schedule)(drain);
        };
        queue['_schedule'] = schedule;
        return queue;
      };
      serve(this, eachRequest<Instance>(this, create));
    }
  };
}
