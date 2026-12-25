import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What the check finds no request to judge by, of a route or a file it asks for: a header rule whose
 * condition it finds no value of, cookies a browser may keep in more ways than it follows. That says
 * nothing against the build, which would fail a deployment that answers as it should, and nothing for
 * it either: so it is told beside the verdict on the rest of the route, as not judged (`askEach`).
 *
 * Kept by the ask under way, of which one visitor has several at once, rather than handed back
 * through each function between it and what found it.
 */
const underWay = new AsyncLocalStorage<Map<string, string>>();

/**
 * Notes that no request proves something of what is being asked for, for `reason`, and `of` what, in
 * a verdict's words. A reason met again of the same route — from another page, in another browser —
 * is told once, as it was first met.
 */
export function unjudged(reason: string, of = ''): void {
  const told = underWay.getStore();
  if (told !== undefined && !told.has(reason)) {
    told.set(reason, of === '' ? reason : `${of}, ${reason}`);
  }
}

/**
 * What `ask` came to, and what it could not judge (`unjudged`): each reason, and how it was told, in
 * the order they were met.
 */
export async function withUnjudged<Result>(
  ask: () => Promise<Result>,
): Promise<{ readonly result: Result; readonly told: ReadonlyMap<string, string> }> {
  const told = new Map<string, string>();
  const result = await underWay.run(told, ask);
  return { result, told };
}
