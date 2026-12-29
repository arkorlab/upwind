import { MINUTE_MS } from './time.ts';

/**
 * What an object of the World writes only with another's leave: a run, which the project lets start,
 * and a hook, whose token its own object gives.
 *
 * The one that gives leave notes that it did, and what never comes of it is found out later, by asking
 * whoever it was given to: a run that is not there would keep its deployment, and a hook that is not
 * its token. So leave runs out, on both sides, and on the side that was given it well before the other
 * takes what it was for as never coming: written after that, a run would have no Function to run on,
 * and a token two hooks.
 */

/** How long what was given leave is taken to be on its way, by the object that gave it. */
export const COMING_MS = MINUTE_MS;
/** How long leave is acted on, counted from when it was asked for. */
const LEAVE_HOLDS_MS = COMING_MS / 2;

/** Refuse to act on leave that was asked for at `askedAt`, and was too long in coming. */
export function requireFreshLeave(askedAt: number): void {
  if (Date.now() - askedAt > LEAVE_HOLDS_MS) {
    throw new Error('another object of the World took too long to answer');
  }
}
