/** The time, as something a test can hold still. */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** Time that passes only when `advance` is called, so that hours of a session run in milliseconds. */
export class VirtualClock implements Clock {
  #now: number;
  #timers: { at: number; run: () => void }[] = [];

  constructor(start: number) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.after(ms, resolve);
    });
  }

  after(ms: number, run: () => void): void {
    this.#timers.push({ at: this.#now + Math.max(0, Math.ceil(ms)), run });
  }

  async advance(ms: number): Promise<void> {
    const until = this.#now + Math.ceil(ms);
    await settled();
    for (;;) {
      const next = this.#timers.reduce<{ at: number; run: () => void } | undefined>(
        (first, timer) => (first === undefined || timer.at < first.at ? timer : first),
        undefined,
      );
      if (next === undefined || next.at > until) {
        break;
      }
      this.#timers.splice(this.#timers.indexOf(next), 1);
      this.#now = next.at;
      next.run();
      await settled();
    }
    this.#now = until;
  }
}

/** The same time read from a machine whose clock is wrong. */
export function skewed(clock: Clock, offsetMs: number): Clock {
  return { now: () => clock.now() + offsetMs, sleep: (ms) => clock.sleep(ms) };
}

/** Lets every promise that can go on without a timer do so. */
function settled(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}
