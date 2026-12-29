/**
 * Calls of the World's objects made at once for one of the SDK's: a few, since each holds what it
 * carries, and what it is answered with, in the memory of the one Worker.
 */
export const AT_ONCE = 6;

/** What `work` answers for each of `items`, in their order, a few of them at a time. */
export async function inBatches<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let at = 0; at < items.length; at += AT_ONCE) {
    results.push(...(await Promise.all(items.slice(at, at + AT_ONCE).map((item) => work(item)))));
  }
  return results;
}
