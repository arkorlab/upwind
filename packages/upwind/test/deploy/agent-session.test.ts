import { describe, expect, it } from 'vitest';

import { KEY_POLL_MS } from '../../src/deploy/agent-client.ts';
import { oncePerPoll, openAgent } from '../../src/deploy/agent-session.ts';
import { projectNames } from '../../src/deploy/names.ts';
import { sha256Of } from '../../src/deploy/shipped.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';
import { listingLate } from './late-listing.ts';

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

describe("the agent's upload", () => {
  it('is known for its own where the account does not list it at once', async () => {
    const names = projectNames('shop');
    const script = 'export default {}; // agent';
    const fake = fakeCloudflare();
    const late = listingLate(fake, names.agent, 3);
    const clock = { ms: 0 };
    // The agent takes the key as it is asked for its health, and then a place the upload has not
    // reached refuses it once.
    const statuses = [200, 401, 200];
    const session = await openAgent({
      scope: late.scope,
      names,
      stores: { bucket: names.artifactsBucket, edgeState: 'kv-edge' },
      script: { role: 'agent', script, sha256: sha256Of(script) },
      subdomain: 'example',
      mode: 'deploy',
      seeds: [],
      retires: [],
      existing: new Set(),
      withCache: false,
      withWorld: false,
      fetch: () => Promise.resolve(new Response('', { status: statuses.shift() ?? 500 })),
      now: () => clock.ms,
      sleep: (ms) => {
        clock.ms += ms;
        return Promise.resolve();
      },
    });
    const key = fake.scripts.get(names.agent)?.secrets.get('AGENT_KEY');

    await expect(session.client.call('PUT', '/v1/anything')).resolves.toMatchObject({
      status: 200,
    });
    expect(statuses).toStrictEqual([]);

    await session.close();

    // A key nobody holds, in the place of the run's.
    expect(key).toBeDefined();
    expect(fake.scripts.get(names.agent)?.secrets.get('AGENT_KEY')).not.toBe(key);
  });
});
