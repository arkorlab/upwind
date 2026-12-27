import { perRequest } from './per-request.ts';
import { type Instance, type InstanceClass, serve, servedClass } from './served-classes.ts';

/**
 * A pool of the request's own that stands for `own`: with its mailer, which has what an OAuth
 * sign-in needs, its way to a socket through a proxy, and its listeners.
 */
function mailPool(RealPool: InstanceClass, own: Instance, args: readonly unknown[]): Instance {
  const pool = new RealPool(...args);
  pool['mailer'] = own['mailer'];
  for (const name of ['emit', 'getSocket']) {
    type Method = (...args: unknown[]) => unknown;
    pool[name] = (...given: unknown[]) => Reflect.apply(own[name] as Method, own, given);
  }
  return pool;
}

/**
 * nodemailer's `SMTPPool`, in which a transport made with `pool: true` keeps its connections to the
 * mail server: served one per request (`database-pools.ts`, which says why). As workerd has it, the
 * messages of a request waited for the connections of another, and the request with them.
 */
export function scopedMailPool(RealPool: InstanceClass): InstanceClass {
  return class SMTPPool extends servedClass(RealPool, ['close', 'isIdle', 'send', 'verify']) {
    constructor(...args: unknown[]) {
      super(...args);
      serve(
        this,
        perRequest<Instance>(this, () => mailPool(RealPool, this, args)),
      );
    }
  };
}
