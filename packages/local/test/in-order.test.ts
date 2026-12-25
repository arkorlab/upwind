import { describe, expect, it } from 'vitest';

import { type CheckedStack, failed, skipped, type Verdict } from '../src/answers.ts';
import { askEach, inOrder } from '../src/in-order.ts';
import { unjudged } from '../src/unjudged.ts';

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

/** What the check's tally is told of `asks`, asked several at once. */
async function tallied(
  asks: Parameters<typeof askEach>[2],
): Promise<(readonly [string, Verdict])[]> {
  const added: (readonly [string, Verdict])[] = [];
  const tally = {
    add: (at: string, verdict: Verdict) => {
      added.push([at, verdict]);
    },
  };
  await askEach({ oneVisitor: true } as CheckedStack, tally, asks);
  return added;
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

describe('askEach', () => {
  it('tells what an ask found no request for under its own path, beside its verdict', async () => {
    const waits = gates(1);
    const added = await tallied([
      async () => {
        unjudged('no value', 'its payload');
        await waits[0]?.promise;
        // Met again by another request of the same page's.
        unjudged('no value', 'its props');
        unjudged('too many cookies');
        return ['/slow', failed(undefined)];
      },
      async () => {
        await settled();
        unjudged('no value', 'its tree');
        waits[0]?.resolve(undefined);
        return ['/quick', failed('answered 500')];
      },
      () => Promise.resolve(['/plain', failed(undefined)]),
    ]);

    expect(added).toStrictEqual([
      ['/slow', failed(undefined)],
      ['/slow', skipped('its payload, no value')],
      ['/slow', skipped('too many cookies')],
      ['/quick', failed('answered 500')],
      ['/quick', skipped('its tree, no value')],
      ['/plain', failed(undefined)],
    ]);
  });

  it('says once why neither a page nor its parts are judged', async () => {
    const added = await tallied([
      () => {
        unjudged('no value', 'its payload');
        return Promise.resolve(['/', skipped('no value')]);
      },
    ]);

    expect(added).toStrictEqual([['/', skipped('no value')]]);
  });
});
