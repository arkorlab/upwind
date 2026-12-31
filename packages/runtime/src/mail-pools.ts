import { begin, lasting, perRequest } from './per-request.ts';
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

type Callback = (...answer: unknown[]) => unknown;

/** What an application calls of a transport of `nodemailer`. */
interface Mailer {
  sendMail(data: unknown, callback?: Callback | null): unknown;
}

type MailerClass = new (...args: unknown[]) => Mailer;

/**
 * nodemailer's transport, whatever it sends by: a request lasts until a message it is sending is
 * sent, as Node.js goes on sending it, where the application has answered without waiting for that.
 */
export function lastingMailer(RealMailer: MailerClass): MailerClass {
  return class Mail extends RealMailer {
    override sendMail(data: unknown, callback?: Callback | null): unknown {
      if (typeof callback !== 'function') return lasting(super.sendMail(data) as Promise<unknown>);
      const end = begin();
      return super.sendMail(data, (...answer) => {
        end();
        return callback(...answer);
      });
    }
  };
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
