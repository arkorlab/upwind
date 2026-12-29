import { setTimeout as sleep } from 'node:timers/promises';

/**
 * How many requests to Cloudflare's API a job makes, and when.
 *
 * Cloudflare takes 1,200 requests in five minutes per user and then refuses every one for the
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
/** A hook polls every two seconds. Jest can end it without a final release. */
const POLL_LEASE_MS = 30_000;

export class Budget {
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #wait: (ms: number) => Promise<unknown>;
  /** When each request still in the window was made, the oldest first. */
  readonly #made: number[] = [];
  /** What is held for each deployment that was let in and has not used it yet. */
  readonly #held = new Map<string, { remaining: number; until: number; pending: number }>();
  /** The order hooks first asked in, even when a later hook polls more often. */
  readonly #waiting = new Map<string, number>();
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
    if (held !== undefined) {
      held.remaining = Math.max(0, held.remaining - 1);
      held.until = this.#now() + this.#windowMs;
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
    const now = this.#now();
    // A killed hook must not hold up the rest of the shard. Expiring an estimate never
    // forgets a real request: take() still counts every one over the full sliding window.
    for (const [name, until] of this.#waiting) {
      if (until <= now) this.#waiting.delete(name);
    }
    let held = 0;
    for (const [name, reservation] of this.#held) {
      if (reservation.pending === 0 && reservation.until <= now) this.#held.delete(name);
      else held += reservation.remaining;
    }
    if (this.#held.has(app)) {
      return true;
    }
    // Polling without a queue lets a later deployment take every opening from an
    // earlier one. In run 51728524661, 18 suites exhausted their hook timeout here.
    this.#waiting.set(app, now + POLL_LEASE_MS);
    const needed = Number.isSafeInteger(cost) && cost > 0 ? Math.min(cost, this.limit) : this.limit;
    if (
      this.#waiting.keys().next().value !== app ||
      now < this.#pausedUntil ||
      this.used + held + needed > this.limit
    ) {
      return false;
    }
    this.#waiting.delete(app);
    this.#held.set(app, { remaining: needed, until: now + this.#windowMs, pending: 0 });
    return true;
  }

  /** Give back what a deployment was let in with and did not use. */
  settle(app: string): void {
    this.#waiting.delete(app);
    this.#held.delete(app);
  }

  /** Every request waits this long, since Cloudflare said so. */
  pause(ms: number): void {
    const now = this.#now();
    const until = now + ms;
    if (until <= this.#pausedUntil) return;
    // Retry-After can last a full window. Only count time the deployment
    // could make requests as idle, even when several refusals overlap.
    const added = until - Math.max(now, this.#pausedUntil);
    for (const held of this.#held.values()) {
      if (held.until > now) held.until += added;
    }
    this.#pausedUntil = until;
  }

  /** Wait for a request's place, and take it. */
  async take(app?: string): Promise<void> {
    // A request can spend a whole window behind another one in line.
    const held = app === undefined ? undefined : this.#held.get(app);
    if (held !== undefined) held.pending += 1;
    const before = this.#line;
    const { promise, resolve } = Promise.withResolvers<undefined>();
    this.#line = promise;
    try {
      await before;
      await this.#next(app);
    } finally {
      if (held !== undefined) held.pending -= 1;
      resolve(undefined);
    }
  }
}
