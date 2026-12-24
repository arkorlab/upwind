import type { Readiness } from './adapter.ts';

/**
 * Whether an application's hostname is answered by it, wherever the suite may ask.
 *
 * A route and a new Worker reach a location machine by machine, over seconds. Until a machine has
 * the route it asks the address behind the zone's wildcard record, which is nobody's, and answers
 * with a 522 after some twenty seconds. A connection stays with the machine it was made to, so
 * asking again over the same one says nothing of the others: each request here makes its own, many
 * at once, and all of them have to be answered for several rounds together.
 */

/** How many connections a round makes, and how many rounds in a row must have every one answered. */
export const CONNECTIONS = 20;
export const ROUNDS = 10;
const POLL_MS = 1000;
/** Less than a machine without the route takes to say so. */
const ASK_MS = 10_000;

export interface ServedOptions {
  readonly url: URL;
  readonly ready: Readiness;
  /** When to stop waiting, on the clock of `now`. */
  readonly until: number;
  readonly fetch: typeof fetch;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly now: () => number;
}

/** Whether one request, on a connection of its own, is answered as the application answers it. */
async function answered({ fetch: ask, ready, url }: ServedOptions): Promise<boolean> {
  try {
    const response = await ask(url, {
      headers: { 'cache-control': 'no-cache', connection: 'close' },
      redirect: 'manual',
      signal: AbortSignal.timeout(ASK_MS),
    });
    const text = await response.text();
    return response.ok && text.includes(ready.holds);
  } catch {
    return false;
  }
}

/** Wait until the application is served, or throw where it is not in time. */
export async function served(options: ServedOptions): Promise<void> {
  let inRow = 0;
  while (inRow < ROUNDS) {
    if (options.now() >= options.until) {
      throw new Error('the application was deployed, and its hostname does not answer as it');
    }
    const answers = await Promise.all(
      Array.from({ length: CONNECTIONS }, async () => answered(options)),
    );
    inRow = answers.every(Boolean) ? inRow + 1 : 0;
    await options.wait(POLL_MS);
  }
}
