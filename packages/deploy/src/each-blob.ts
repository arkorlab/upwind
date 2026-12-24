import { DeployRefusalError } from './refusal.ts';

/** How many blobs are in hand at once: as many as `upwind deploy` uploads together. */
const MAX_AT_ONCE = 8;
/**
 * The most bytes of them in hand at once, unless one alone is larger: 25 MiB, the largest value
 * Workers KV holds. Taken together they are then no more than a single artifact may be, both to
 * this process and to the Worker that reads each value whole before it writes it.
 */
const MAX_BYTES_AT_ONCE = 26_214_400;

/**
 * `work` done of each of `blobs`, begun in their order, several of them at once. The work of one is
 * a few calls to a store, each waiting for the one before it, and a site of many pages has
 * thousands of blobs: one after another, those waits are most of what a deployment takes.
 *
 * Each digest is named once: two writes of one key at once are more than Workers KV takes of it.
 *
 * Where one fails, no other is begun, and this rejects once those begun already have ended, so that
 * nothing is still being written when its caller learns of the failure. A refusal among the failures
 * is what it rejects with, whichever call was answered first: it is the deployment's own, for which a
 * rollback goes on to the deployment before, where a store's failure stops it. Otherwise it is the
 * failure that came first: what fails after it may be no more than its consequence, as every further
 * write is once one of a project's has an unknown outcome.
 */
export async function eachBlob<Item extends { readonly byteLength: number }>(
  blobs: Iterable<Item>,
  work: (blob: Item) => Promise<void>,
): Promise<void> {
  const failures: unknown[] = [];
  const run = async (blob: Item): Promise<Item> => {
    try {
      await work(blob);
    } catch (error) {
      failures.push(error);
    }
    return blob;
  };
  const inHand = new Map<Item, Promise<Item>>();
  let bytes = 0;
  for (const blob of blobs) {
    while (
      inHand.size >= MAX_AT_ONCE ||
      (inHand.size > 0 && bytes + blob.byteLength > MAX_BYTES_AT_ONCE)
    ) {
      const ended = await Promise.race(inHand.values());
      inHand.delete(ended);
      bytes -= ended.byteLength;
    }
    if (failures.length > 0) {
      break;
    }
    inHand.set(blob, run(blob));
    bytes += blob.byteLength;
  }
  await Promise.all(inHand.values());
  if (failures.length > 0) {
    throw failures.find((failure) => failure instanceof DeployRefusalError) ?? failures[0];
  }
}
