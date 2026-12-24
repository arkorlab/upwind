import { setTimeout as sleep } from 'node:timers/promises';

/**
 * How many requests to Cloudflare's API a job makes, and when.
 *
 * Cloudflare takes 1,200 requests in five minutes from one token and then refuses every one for the
 * next five; R2's share of that is the account's, whichever token asks. So a run keeps to a part of
 * it, cut evenly between the jobs that run at once, and a request past a job's part waits here until
 * it fits. Every attempt counts, one that was refused and is made again included.
 *
 * Waiting in the middle of a deployment is worth avoiding all the same: the CLIs have timeouts of
 * their own. So a deployment is let in (`admit`) only when what it is likely to need is free, and
 * that much is held for it as it goes.
 */

export interface BudgetOptions {
  /** How many requests the window takes. */
  readonly limit: number;
  readonly windowMs?: number;
  readonly now?: () => number;
  readonly wait?: (ms: number) => Promise<unknown>;
}

export const WINDOW_MS = 300_000;

export class Budget {
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #wait: (ms: number) => Promise<unknown>;
  /** When each request still in the window was made, the oldest first. */
  readonly #made: number[] = [];
  /** What is held for each deployment that was let in and has not used it yet. */
  readonly #held = new Map<string, number>();
  #pausedUntil = 0;
  /** One request at a time asks for its place, so they go in the order they came. */
  #line: Promise<unknown> = Promise.resolve();
  readonly limit: number;

  constructor(options: BudgetOptions) {
    if (!Number.isSafeInteger(options.limit) || options.limit < 1) {
      throw new Error('a budget is a positive whole number of requests');
    }
    this.limit = options.limit;
    this.#windowMs = options.windowMs ?? WINDOW_MS;
    this.#now = options.now ?? Date.now;
    this.#wait = options.wait ?? sleep;
  }

  async #next(app: string | undefined): Promise<void> {
    for (;;) {
      const now = this.#now();
      const full = this.used >= this.limit ? (this.#made[0] ?? now) + this.#windowMs - now : 0;
      const ms = Math.max(this.#pausedUntil - now, full);
      if (ms <= 0) {
        break;
      }
      await this.#wait(ms);
    }
    this.#made.push(this.#now());
    const held = app === undefined ? undefined : this.#held.get(app);
    if (app !== undefined && held !== undefined && held > 0) {
      this.#held.set(app, held - 1);
    }
  }

  /** How many requests the window holds now. */
  get used(): number {
    const from = this.#now() - this.#windowMs;
    while (this.#made[0] !== undefined && this.#made[0] <= from) {
      this.#made.shift();
    }
    return this.#made.length;
  }

  /**
   * Whether a deployment likely to make `cost` requests may start now, and that much held for it
   * where it may. One that needs more than the whole budget starts when the budget is untouched.
   */
  admit(app: string, cost: number): boolean {
    if (this.#held.has(app)) {
      return true;
    }
    let held = 0;
    for (const other of this.#held.values()) {
      held += other;
    }
    const needed = Math.min(cost, this.limit);
    if (this.#now() < this.#pausedUntil || this.used + held + needed > this.limit) {
      return false;
    }
    this.#held.set(app, needed);
    return true;
  }

  /** Give back what a deployment was let in with and did not use. */
  settle(app: string): void {
    this.#held.delete(app);
  }

  /** Every request waits this long, since Cloudflare said so. */
  pause(ms: number): void {
    this.#pausedUntil = Math.max(this.#pausedUntil, this.#now() + ms);
  }

  /** Wait for a request's place, and take it. */
  async take(app?: string): Promise<void> {
    const before = this.#line;
    const { promise, resolve } = Promise.withResolvers<undefined>();
    this.#line = promise;
    try {
      await before;
      await this.#next(app);
    } finally {
      resolve(undefined);
    }
  }
}
