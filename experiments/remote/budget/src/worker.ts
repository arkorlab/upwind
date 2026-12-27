import type { Clock } from './clock.ts';
import type { Decision } from './ledger.ts';
import { SECOND } from './money.ts';

/** What a worker says to the developer's terminal. */
export type Notice =
  | { kind: 'ending soon'; why: string; leftMs: number }
  | { kind: 'stopping'; why: string; checkpoint: string | null };

export interface WorkerOptions {
  clock: Clock;
  /** Counted from when the worker starts, until its first renewal answers. */
  firstLeaseMs: number;
  /** Taken from the end of the lease, to save what the machine holds and to stop it. */
  drainMs: number;
  renewEveryMs: number;
  requestTimeoutMs: number;
  renew: (idleMs: number) => Promise<Decision>;
  idleMs: () => number;
  /** Saves what a session is resumed from, and answers its name. */
  checkpoint: () => Promise<string>;
  /** Turns off the machine this runs on, which needs no credential of the provider's. */
  powerOff: () => Promise<void>;
  notify: (notice: Notice) => void;
}

/**
 * Runs beside the development server, on the remote machine, and turns that machine off when its
 * lease runs out. Silence is a no: a controller that cannot be reached has not agreed to more.
 *
 * This is the ordinary way a session ends, and not what the cap depends on, since the machine's user
 * can kill it. The supervisor and the provider's own deadline are behind it.
 */
export async function runWorker(options: WorkerOptions): Promise<void> {
  const { clock, drainMs, renewEveryMs, requestTimeoutMs, notify } = options;
  let drainAt = clock.now() + options.firstLeaseMs - drainMs;
  let why = 'the controller could not be reached';

  while (clock.now() < drainAt) {
    // Counted from before the question was sent, so that a slow answer can only shorten the lease.
    const askedAt = clock.now();
    const answer = await answered(
      options.renew(options.idleMs()),
      clock.sleep(Math.min(requestTimeoutMs, drainAt - askedAt)),
    );
    if (answer !== undefined) {
      // A refusal says what is left as well, and the first answer may be of less than was assumed.
      drainAt = askedAt + answer.leaseMs - drainMs;
    }
    if (answer?.granted === true) {
      if (answer.limitedBy !== undefined) {
        why = answer.limitedBy;
        notify({ kind: 'ending soon', why, leftMs: drainAt - clock.now() });
      }
    } else if (answer !== undefined) {
      why = answer.limitedBy ?? answer.reason;
      if (answer.reason !== 'budget' && answer.reason !== 'maximum duration') {
        break;
      }
      // Paid for until the lease ends. It keeps asking, since the owner may add to the budget.
      notify({ kind: 'ending soon', why, leftMs: drainAt - clock.now() });
    }
    const wait = answer === undefined ? 2 * SECOND : renewEveryMs;
    await clock.sleep(Math.min(wait, Math.max(0, drainAt - clock.now())));
  }

  // Half of the time is for saving, and a save that hangs does not keep the machine on.
  const saved = await answered(options.checkpoint(), clock.sleep(drainMs / 2));
  notify({ kind: 'stopping', why, checkpoint: saved ?? null });
  await options.powerOff();
}

/** What the promise answers, or nothing if it fails or the time is up first. */
async function answered<T>(promise: Promise<T>, timeout: Promise<void>): Promise<T | undefined> {
  return Promise.race([promise.catch(() => undefined), timeout.then(() => undefined)]);
}
