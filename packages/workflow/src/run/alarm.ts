import { MINUTE_MS, SECOND_MS } from '../time.ts';

/** How long the object is left alone after an alarm that failed. */
const REST_MS = MINUTE_MS;

/** How late an alarm is when it is set again. */
const LATE_MS = SECOND_MS;
/**
 * How soon one is due for the object to wait for it, which keeps it in memory and is paid for: the
 * next try of a step is, and a short sleep. A run that sleeps for longer costs nothing meanwhile.
 */
const SOON_SECONDS = 5;
const SOON_MS = SOON_SECONDS * SECOND_MS;
/** The longest it waits for one it has set again: twice as long each time, and then no more. */
const LONGEST_WAIT_SECONDS = 32;
const LONGEST_WAIT_MS = LONGEST_WAIT_SECONDS * SECOND_MS;

/** When an object is to be woken next. */
export interface Wake {
  readonly at: number;
  /** Whether that moves on with every call, as the next look at a message that is out does. */
  readonly moves: boolean;
}

/**
 * The alarm of a run's object, which has one, as every Durable Object does. Each time it is set is
 * paid for as a row written, and each time it goes off as a request.
 *
 * That it is set does not say that it goes off, and nothing else wakes a run between two steps.
 *
 * - One set for the moment of the alarm that is running never goes off. The storage finds nothing to
 *   change and tells the scheduler nothing, and answers with it ever after (cloudflare/workerd#6866).
 *   So the next one is always for a later moment.
 * - Cloudflare may run one up to a minute late, as its documentation has it. One in some two hundred
 *   of those moved to an earlier moment was measured to be, and to run within a second once it was
 *   set again (https://github.com/iterate/do-alarm-held-repro). So one that is late is set again: by
 *   the object itself where it was due soon, and else by the next call of the object (`isInDoubt`).
 */
export class ObjectAlarm {
  readonly #storage: DurableObjectStorage;
  readonly #isLate: (lateMs: number) => void;
  /** When it is set to go off, once that was looked up. */
  #at: number | 'unset' | undefined;
  /** The soonest it is set for: past the moment it last went off for, and past a rest. */
  #notBefore = 0;
  /** What sets it again, unless it goes off first. */
  #waiting: ReturnType<typeof setTimeout> | undefined;

  constructor(storage: DurableObjectStorage, isLate: (lateMs: number) => void) {
    this.#storage = storage;
    this.#isLate = isLate;
  }

  /**
   * Whether the alarm that is set is left as it is for one wanted at `next`. One set for sooner is,
   * while the moment moves on: it finds nothing to do, and sets the next. Once the moment stays where
   * it is, the alarm is set for it, and a run that is over, or asleep for days, is not woken in
   * between. One that is about to go off is let go off, whatever it finds.
   */
  #isLeft(next: number, moves: boolean, now: number): boolean {
    const at = this.#at;
    if (at === undefined || at === 'unset' || at > next || this.isInDoubt(now)) {
      return false;
    }
    return moves || at === next || at <= now;
  }

  async #setFor(at: number): Promise<void> {
    this.#stopWaiting();
    this.#at = at;
    try {
      await this.#storage.setAlarm(at);
    } catch (error) {
      this.#at = undefined;
      throw error;
    }
  }

  #stopWaiting(): void {
    clearTimeout(this.#waiting);
    this.#waiting = undefined;
  }

  /** Wait for the alarm, where it is due soon, until it is late by `wait`. */
  #waitForIt(wait: number = LATE_MS): void {
    const at = this.#at;
    if (typeof at !== 'number' || this.#waiting !== undefined) {
      return;
    }
    const left = Math.max(0, at - Date.now());
    if (left <= SOON_MS) {
      this.#waiting = setTimeout(() => {
        void this.#setAgain(at, wait).catch(() => {
          // It is in doubt now, so that the next call of the object sets it.
        });
      }, left + wait);
    }
  }

  async #setAgain(at: number, waited: number): Promise<void> {
    const now = Math.max(at, Date.now());
    this.#isLate(now - at);
    await this.#setFor(now + 1);
    if (waited < LONGEST_WAIT_MS) {
      this.#waitForIt(waited + waited);
    }
  }

  /** Whether it may be lost, for all the object knows: it is late, or was not looked up yet. */
  isInDoubt(now: number): boolean {
    const at = this.#at;
    if (at === undefined || at === 'unset') {
      return at === undefined;
    }
    return at < now - LATE_MS && this.#waiting === undefined;
  }

  /** Have it go off when `wake` says, which is asked once it is known what is set. */
  async set(wake: (now: number) => Wake | undefined): Promise<void> {
    if (this.#at === undefined) {
      const at = (await this.#storage.getAlarm()) ?? 'unset';
      // Not over what a call beside this one has set since.
      this.#at ??= at;
    }
    const now = Date.now();
    const wanted = wake(now);
    if (wanted === undefined) {
      return;
    }
    const next = Math.max(now + 1, this.#notBefore, wanted.at);
    if (!this.#isLeft(next, wanted.moves, now)) {
      await this.#setFor(next);
    }
    this.#waitForIt();
  }

  /** It went off, for `scheduledTime`, and none is set. */
  wentOff(scheduledTime: number): void {
    this.#stopWaiting();
    this.#at = 'unset';
    this.#notBefore = Math.max(this.#notBefore, scheduledTime + 1);
  }

  /** What it went off for failed. */
  failed(): void {
    this.#notBefore = Date.now() + REST_MS;
  }

  async clear(): Promise<void> {
    this.#stopWaiting();
    await this.#storage.deleteAlarm();
    this.#at = 'unset';
  }
}
