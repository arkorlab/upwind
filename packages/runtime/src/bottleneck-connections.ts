import { shareListeners } from './bottleneck-limiters.ts';
import { perRequest } from './per-request.ts';
import {
  type Instance,
  type InstanceClass,
  serve,
  serveField,
  servedClass,
} from './served-classes.ts';

/**
 * The connection to Redis that Bottleneck's limiters and groups share, served one per request as
 * they are (`bottleneck-limiters.ts`). With their counts there, a limit is one for every visitor,
 * and for every process.
 */

/** What limiters and groups ask of it, but its `ready`, which is a field. */
const CONNECTION = [
  '__addLimiter__',
  '__removeLimiter__',
  '__runCommand__',
  '__scriptArgs__',
  '__scriptFn__',
  'disconnect',
];

/** What it is made with: a client of `ioredis` or `redis`, or how to make one. */
interface ConnectionOptions {
  readonly client?: { readonly duplicate?: () => unknown } | null;
}

export function scopedBottleneckConnection(RealConnection: InstanceClass): InstanceClass {
  return class Connection extends servedClass(RealConnection, CONNECTION) {
    constructor(...args: unknown[]) {
      super(...args);
      serveField(this, 'ready');
      const [options] = args as [ConnectionOptions?];
      const create = (): Instance => {
        // A client of its own: the application's would keep the listeners of every request.
        const client = options?.client?.duplicate?.() ?? options?.client;
        const connection = new RealConnection({ ...options, client });
        shareListeners(this, connection);
        return connection;
      };
      serve(this, perRequest<Instance>(this, create));
    }
  };
}
