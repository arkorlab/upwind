import { describe, expect, it } from 'vitest';

import { inOrder } from '../src/in-order.ts';

/** A promise resolved by hand, for each item of a run. */
function gates(count: number) {
  return Array.from({ length: count }, () => Promise.withResolvers<undefined>());
}

/** Every reaction already due, run. */
async function settled(): Promise<void> {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** What a run is told, where a test reads none of it. */
function ignore(): void {
  // Nothing is read of it.
}

describe('inOrder', () => {
  it('hands results on in the order of the items, however they finish', async () => {
    const waits = gates(3);
    const told: number[] = [];
    const run = inOrder(
      [0, 1, 2],
      3,
      async (item) => {
        await waits[item]?.promise;
        return item;
      },
      (item) => {
        told.push(item);
      },
    );
    waits[2]?.resolve(undefined);
    waits[1]?.resolve(undefined);
    await settled();

    expect(told).toStrictEqual([]);

    waits[0]?.resolve(undefined);
    await run;

    expect(told).toStrictEqual([0, 1, 2]);
  });

  it('works on no more at once than it is allowed', async () => {
    let running = 0;
    let most = 0;
    const told: number[] = [];
    await inOrder(
      [1, 2, 3, 4, 5, 6, 7],
      3,
      async (item) => {
        running += 1;
        most = Math.max(most, running);
        await settled();
        running -= 1;
        return item;
      },
      (item) => {
        told.push(item);
      },
    );

    expect(most).toBe(3);
    expect(told).toStrictEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('rejects with the first error, and begins nothing after it', async () => {
    const begun: number[] = [];
    const run = inOrder(
      [0, 1, 2, 3],
      1,
      async (item) => {
        begun.push(item);
        await settled();
        if (item === 1) {
          throw new Error('stopped here');
        }
        return item;
      },
      ignore,
    );

    await expect(run).rejects.toThrow('stopped here');
    expect(begun).toStrictEqual([0, 1]);
  });

  it('does nothing of no items', async () => {
    await expect(
      inOrder([], 4, () => Promise.reject(new Error('asked')), ignore),
    ).resolves.toBeUndefined();
  });
});
