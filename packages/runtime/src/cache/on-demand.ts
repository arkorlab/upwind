import type { AttemptOutcome } from './host.ts';
import {
  type PublishOutcome,
  regenerate,
  type RegenerationInput,
  type RegenerationOutcome,
} from './regenerate.ts';

/**
 * The regeneration a `revalidate()` call asks for, where it is not alone. A host leases an entry to
 * one attempt at a time, so of two webhooks that name a page at once, or of one that names it while
 * a visitor has it rendered, one is told that another holds it. Next.js turns neither away. So a
 * call waits for its turn — and is as well served by a render another call began meanwhile, though
 * not by the one under way when it came, which may have read what the call is about before it
 * changed. A page named a hundred times at once is rendered twice, not a hundred times.
 */

/** A little longer than a lease stands that nobody renews, its holder gone (a minute). */
const TURN_MS = 65_000;
/** How long before the host is asked again: twice as long each time, up to the longest. */
const FIRST_WAIT_MS = 100;
const LONGEST_WAIT_MS = 5000;
/**
 * How many renders a call makes at the most: one the host refuses, for an invalidation made
 * meanwhile of what it read or for a lease it outlived, is followed by another, which knows better.
 */
const MOST_RENDERS = 3;

type Busy = Extract<AttemptOutcome, { readonly kind: 'busy' }>;

/** What a call has learned of the entry while it waits. */
interface Seen {
  /** The attempt that held the lease when the call came. */
  readonly holder: string | undefined;
  /** The first generation, by its number, that was surely begun since (`madeSince`). */
  readonly since: number;
}

/**
 * What the host's answer adds. The attempt found at first may publish the next generation, and the
 * one after that is begun once it is over. Another attempt found in its place has begun since the
 * call: the next generation is its own, or a later one's.
 */
function learned(seen: Seen | undefined, { attemptId, current }: Busy): Seen | undefined {
  if (current === undefined) {
    return seen;
  }
  const next = (current?.seq ?? 0) + 1;
  if (seen === undefined) {
    return { holder: attemptId, since: next + 1 };
  }
  return attemptId === seen.holder ? seen : { ...seen, since: Math.min(seen.since, next) };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Regenerate the entry, once the host lets this call or another one that came since the lease was
 * taken do so: what came of the publish, `superseded` where it was the other's, or why there is
 * none — `busy` where the call waited for its turn in vain.
 */
export async function regenerateInTurn(
  input: RegenerationInput,
): Promise<Exclude<RegenerationOutcome, { readonly kind: 'accepted' }> | PublishOutcome> {
  const began = performance.now();
  let pause = FIRST_WAIT_MS;
  let renders = 1;
  let seen: Seen | undefined;
  for (;;) {
    const target = { ...input.target, since: seen?.since };
    const outcome = await regenerate({ ...input, target });
    if (outcome.kind === 'accepted') {
      const published = await outcome.published;
      if (renders === MOST_RENDERS || published.kind !== 'refused') {
        return published;
      }
      renders += 1;
    } else if (outcome.kind === 'busy' && performance.now() - began + pause < TURN_MS) {
      seen = outcome.lease === undefined ? seen : learned(seen, outcome.lease);
      await wait(pause);
      pause = Math.min(pause * 2, LONGEST_WAIT_MS);
    } else {
      return outcome;
    }
  }
}
