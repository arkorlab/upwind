import { describe, expect, it } from 'vitest';

import { KEY_POLL_MS } from '../../src/deploy/agent-client.ts';
import { oncePerPoll } from '../../src/deploy/agent-session.ts';

/**
 * How the refusals of a run's key are confirmed of the account: by one read at a time, shared by
 * every refusal that comes while it is being answered or within a poll of its start.
 */

interface Reads {
  readonly read: () => Promise<boolean>;
  readonly count: () => number;
  /** Answer the oldest read not answered yet, or fail it. */
  readonly answer: (moved: boolean | Error) => void;
}

function reads(): Reads {
  const waiting: { resolve: (moved: boolean) => void; reject: (error: Error) => void }[] = [];
  let count = 0;
  return {
    read: () => {
      count += 1;
      return new Promise<boolean>((resolve, reject) => {
        waiting.push({ resolve, reject });
      });
    },
    count: () => count,
    answer: (moved) => {
      const next = waiting.shift();
      if (moved instanceof Error) {
        next?.reject(moved);
      } else {
        next?.resolve(moved);
      }
    },
  };
}

describe('the reads that confirm a refusal of the agent', () => {
  it('are shared while one is still being answered, however long it takes', async () => {
    const clock = { ms: 0 };
    const account = reads();
    const shared = oncePerPoll(account.read, () => clock.ms);

    const first = shared();
    // Cloudflare asked the read to wait, for longer than a poll.
    clock.ms += 5 * KEY_POLL_MS;
    const second = shared();

    expect(account.count()).toBe(1);

    account.answer(false);

    await expect(Promise.all([first, second])).resolves.toStrictEqual([false, false]);
  });

  it('are made again once one is answered and a poll has passed since it began', async () => {
    const clock = { ms: 0 };
    const account = reads();
    const shared = oncePerPoll(account.read, () => clock.ms);

    const first = shared();
    account.answer(false);
    await first;
    clock.ms += KEY_POLL_MS - 1;
    const within = shared();

    expect(account.count()).toBe(1);
    await expect(within).resolves.toBe(false);

    clock.ms += 1;
    const after = shared();

    expect(account.count()).toBe(2);

    account.answer(true);

    await expect(after).resolves.toBe(true);
  });

  it('are made again at once after one that threw before it could be answered', async () => {
    const clock = { ms: 0 };
    let count = 0;
    const shared = oncePerPoll(
      () => {
        count += 1;
        if (count === 1) {
          throw new Error('the read could not be made');
        }
        return Promise.resolve(false);
      },
      () => clock.ms,
    );

    await expect(shared()).rejects.toThrow('the read could not be made');
    await expect(shared()).resolves.toBe(false);
    expect(count).toBe(2);
  });

  it('are made again at once after one that failed', async () => {
    const clock = { ms: 0 };
    const account = reads();
    const shared = oncePerPoll(account.read, () => clock.ms);

    const failed = shared();
    account.answer(new Error('the account could not be read'));

    await expect(failed).rejects.toThrow('the account could not be read');

    const next = shared();

    expect(account.count()).toBe(2);

    account.answer(false);

    await expect(next).resolves.toBe(false);
  });
});
