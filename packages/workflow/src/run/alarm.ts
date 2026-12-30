import { MINUTE_MS } from '../time.ts';

/** How long the object is left alone after an alarm that failed. */
const REST_MS = MINUTE_MS;

/** When an object is to be woken next. */
export interface Wake {
  readonly at: number;
  /** Whether that moves on with every call, as the next look at a message that is out does. */
  readonly moves: boolean;
}

/**
 * The alarm of a run's object, which has one, as every Durable Object does. Each time it is set is
 * paid for as a row written, and each time it goes off as a request.
 */
export class ObjectAlarm {
  readonly #storage: DurableObjectStorage;
  /** When it is set to go off, once that was looked up. */
  #at: number | 'unset' | undefined;
  /** Until when it does not go off again, after what it went off for failed. */
  #restsUntil = 0;

  constructor(storage: DurableObjectStorage) {
    this.#storage = storage;
  }

  /**
   * Whether the alarm that is set is left as it is for one wanted at `next`. One set for sooner is,
   * while the moment moves on: it finds nothing to do, and sets the next. Once the moment stays where
   * it is, the alarm is set for it, and a run that is over, or asleep for days, is not woken in
   * between. One that is about to go off is let go off, whatever it finds.
   */
  #isLeft(next: number, moves: boolean, now: number): boolean {
    const at = this.#at;
    if (at === undefined || at === 'unset' || at > next) {
      return false;
    }
    return moves || at === next || at <= now;
  }

  /** Have it go off when `wake` says, which is asked once it is known what is set. */
  async set(wake: (now: number) => Wake | undefined): Promise<void> {
    this.#at ??= (await this.#storage.getAlarm()) ?? 'unset';
    const now = Date.now();
    const wanted = wake(now);
    if (wanted === undefined) {
      return;
    }
    const next = Math.max(now, this.#restsUntil, wanted.at);
    if (this.#isLeft(next, wanted.moves, now)) {
      return;
    }
    this.#at = next;
    try {
      await this.#storage.setAlarm(next);
    } catch (error) {
      this.#at = undefined;
      throw error;
    }
  }

  /** It went off, and none is set. */
  wentOff(): void {
    this.#at = 'unset';
  }

  /** What it went off for failed. */
  failed(): void {
    this.#restsUntil = Date.now() + REST_MS;
  }

  async clear(): Promise<void> {
    await this.#storage.deleteAlarm();
    this.#at = 'unset';
  }
}
