import { describe, expect, it } from 'vitest';

import { eachBlob } from '../src/each-blob.ts';
import { DeployRefusalError } from '../src/refusal.ts';

const MIB = 1_048_576;

/** Blobs of so many bytes each, told apart by their place. */
function blobsOf(sizes: readonly number[]) {
  return sizes.map((byteLength, at) => ({ at, byteLength }));
}

/** A promise settled by hand, for each blob of a run. */
function gates(count: number) {
  return Array.from({ length: count }, () => Promise.withResolvers<undefined>());
}

/** Every reaction already due, run. */
async function settled(): Promise<void> {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe('eachBlob', () => {
  it('has eight blobs in hand at once, begun in their order', async () => {
    const begun: number[] = [];
    let inHand = 0;
    let most = 0;
    await eachBlob(blobsOf(Array.from({ length: 20 }, () => 1)), async ({ at }) => {
      begun.push(at);
      inHand += 1;
      most = Math.max(most, inHand);
      await settled();
      inHand -= 1;
    });

    expect(most).toBe(8);
    expect(begun).toStrictEqual(Array.from({ length: 20 }, (_, at) => at));
  });

  it('holds no more bytes at once than one artifact may be, and a larger blob alone', async () => {
    const inHand = new Set<number>();
    const held: number[][] = [];
    const sizes = [10 * MIB, 10 * MIB, 10 * MIB, 40 * MIB, 5 * MIB, 5 * MIB];
    await eachBlob(blobsOf(sizes), async ({ at }) => {
      inHand.add(at);
      held.push([...inHand]);
      await settled();
      inHand.delete(at);
    });

    // The third would make 30 MiB of the first two's 20: it waits for one of them to end.
    expect(held).toStrictEqual([[0], [0, 1], [1, 2], [3], [4], [4, 5]]);
  });

  it('rejects with the failure that came first, once every blob begun has ended', async () => {
    const waits = gates(3);
    let rejected: unknown;
    const run = (async () => {
      try {
        await eachBlob(blobsOf([1, 1, 1]), async ({ at }) => {
          await waits[at]?.promise;
        });
      } catch (error) {
        rejected = error;
      }
    })();
    waits[1]?.reject(new Error('came first'));
    await settled();
    waits[0]?.reject(new Error('came of it'));
    await settled();

    expect(rejected).toBeUndefined();

    waits[2]?.resolve(undefined);
    await run;

    expect(rejected).toStrictEqual(new Error('came first'));
  });

  it("rejects with a refusal, though a store's failure was answered before it", async () => {
    const waits = gates(2);
    const run = eachBlob(blobsOf([1, 1]), async ({ at }) => {
      await waits[at]?.promise;
    });
    waits[1]?.reject(new Error('the store failed'));
    await settled();
    waits[0]?.reject(new DeployRefusalError('the blob is lost', { code: 'bundle_invalid' }));

    await expect(run).rejects.toThrow(DeployRefusalError);
  });

  it('begins nothing once a blob has failed', async () => {
    const begun: number[] = [];
    const run = eachBlob(blobsOf(Array.from({ length: 20 }, () => 1)), async ({ at }) => {
      begun.push(at);
      await settled();
      if (at === 0) {
        throw new Error('stopped here');
      }
    });

    await expect(run).rejects.toThrow('stopped here');
    expect(begun).toStrictEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
