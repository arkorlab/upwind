import { type CheckedStack, skipped, type Verdict } from './answers.ts';
import { withUnjudged } from './unjudged.ts';

/** How many routes, or files, a check that asks as one visitor asks for at once. */
const ASKED_AT_ONCE = 8;

/**
 * `work` done of each of `items`, as many as `atOnce` of them together, each result handed to `done`
 * in the order of the items, as soon as it and every one before it is there: so that what a check
 * reports reads the same however its requests overlapped. The first that throws rejects, and no
 * further item is begun.
 */
export async function inOrder<Item, Result>(
  items: readonly Item[],
  atOnce: number,
  work: (item: Item) => Promise<Result>,
  done: (result: Result) => void,
): Promise<void> {
  const waiting = new Map<number, Result>();
  let next = 0;
  let told = 0;
  let stopped = false;
  const worker = async (): Promise<void> => {
    while (!stopped && next < items.length) {
      const at = next;
      next += 1;
      try {
        // `at` is under the length, so the item is there.
        waiting.set(at, await work(items[at] as Item));
      } catch (error) {
        stopped = true;
        throw error;
      }
      while (waiting.has(told)) {
        const result = waiting.get(told) as Result;
        waiting.delete(told);
        told += 1;
        done(result);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
}

/** A route or a file still to be asked for: what it is reported as, and its verdict. */
export type Ask = () => Promise<readonly [string, Verdict]>;

/** What needs no request to be judged, in its place among those that do. */
export function settled(at: string, verdict: Verdict): Ask {
  return () => Promise.resolve([at, verdict]);
}

/**
 * Each of `asks`, told to `tally` in their order: one asked at a time, or several where the check
 * asks as one visitor (`CheckOptions.visitors`) — its verdict, then each thing of it the check found
 * no request to judge by (`unjudged.ts`), as not judged.
 */
export async function askEach(
  stack: CheckedStack,
  tally: { add(asked: string, verdict: Verdict): void },
  asks: readonly Ask[],
): Promise<void> {
  const atOnce = stack.oneVisitor === true ? ASKED_AT_ONCE : 1;
  await inOrder(
    asks,
    atOnce,
    (ask) => withUnjudged(ask),
    ({ result, told }) => {
      const [at, verdict] = result;
      tally.add(at, verdict);
      for (const [reason, said] of told) {
        // What the whole of it is not judged for is not said again of its parts.
        if (verdict.kind !== 'skipped' || verdict.reason !== reason) {
          tally.add(at, skipped(said));
        }
      }
    },
  );
}
