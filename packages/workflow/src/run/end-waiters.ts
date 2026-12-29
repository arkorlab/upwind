import { SECOND_MS } from '../time.ts';

/** The longest one `waitForRun` holds its caller. */
const LONGEST_SECONDS = 30;
const LONGEST_MS = LONGEST_SECONDS * SECOND_MS;

/**
 * Callers waiting for a run to end (`waitForRun`): woken as it does, or as it is deleted, and let go
 * when their wait runs out first. That is an answer, not a failure: the SDK asks again.
 */
export class EndWaiters {
  readonly #waiting = new Set<() => void>();

  /** Wait for the run's end, or for `timeoutMs` to run out, whichever comes first. */
  async wait(timeoutMs = LONGEST_MS): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const wake = (): void => {
      resolve(undefined);
    };
    const timer = setTimeout(wake, Math.max(0, Math.min(timeoutMs, LONGEST_MS)));
    this.#waiting.add(wake);
    await promise;
    clearTimeout(timer);
    // Out of the set either way, so that a long run asked about again and again holds no waiter for
    // each time it was.
    this.#waiting.delete(wake);
  }

  wake(): void {
    for (const wake of this.#waiting) {
      wake();
    }
  }
}
