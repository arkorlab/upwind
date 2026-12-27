import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  agentClient,
  agentTakesKey,
  FAILED_WAIT_MS,
  KEY_POLL_MS,
  KEY_WAIT_MS,
} from '../../src/deploy/agent-client.ts';
import { AGAIN_MS, GONE_MS, UndeliveredError } from '../../src/deploy/deploy-fetch.ts';
import { AGENT_CALL_HEADER, AGENT_HEADER, AGENT_PATHS } from '../../src/deploy/workers/protocol.ts';

/**
 * What the deploy agent's client makes of a 401: a place the run's upload has not reached yet,
 * where the account says the agent's deployment is still the run's, and another run's key where it
 * says otherwise.
 */

const AGENT_URL = new URL('https://shop-agent.example.workers.dev/');
const KEY = 'k'.repeat(43);

interface Agent {
  readonly fetch: typeof fetch;
  readonly asked: () => number;
}

/** A clock that moves only as a call waits, or as a request it makes takes `latencyMs`. */
interface Clock {
  ms: number;
}

/** A status the agent answers with itself, marked as its own. */
interface Own {
  readonly own: number;
}

/**
 * What answers each request with the next of `statuses`, and the last one after, each after
 * `latencyMs` of the clock: Cloudflare in the agent's place, or the agent where a status is its own.
 */
function answering(statuses: readonly (number | Own)[], clock?: Clock, latencyMs = 0): Agent {
  let count = 0;
  return {
    fetch: () => {
      const next = statuses[Math.min(count, statuses.length - 1)] ?? 204;
      count += 1;
      if (clock !== undefined) {
        clock.ms += latencyMs;
      }
      return Promise.resolve(
        new Response(
          null,
          typeof next === 'number'
            ? { status: next }
            : { status: next.own, headers: { [AGENT_HEADER]: '1' } },
        ),
      );
    },
    asked: () => count,
  };
}

/** An agent that fails the first requests itself, saying why, and takes those after. */
function failing(times: number): Agent & { readonly calls: Set<string | null> } {
  const calls = new Set<string | null>();
  let count = 0;
  return {
    calls,
    asked: () => count,
    fetch: (input, init) => {
      count += 1;
      calls.add(new Request(input, init).headers.get(AGENT_CALL_HEADER));
      return Promise.resolve(
        count > times
          ? new Response(null, { status: 204 })
          : new Response('the bucket is not there', {
              status: 500,
              headers: { [AGENT_HEADER]: '1' },
            }),
      );
    },
  };
}

function clientOf(
  agent: Agent,
  waits: number[],
  replaced?: () => Promise<boolean>,
  given?: Clock,
): ReturnType<typeof agentClient> {
  const clock = given ?? { ms: 0 };
  return agentClient({
    url: AGENT_URL,
    key: KEY,
    fetch: agent.fetch,
    sleep: (ms) => {
      waits.push(ms);
      clock.ms += ms;
      return Promise.resolve();
    },
    now: () => clock.ms,
    replaced,
  });
}

describe('a refusal of the deploy agent', () => {
  it('stops the call at once where nothing says whose deployment the agent runs', async () => {
    const agent = answering([401, 204]);
    const waits: number[] = [];

    await expect(clientOf(agent, waits).call('GET', AGENT_PATHS.health)).rejects.toThrow(
      /another deploy of the project has started/u,
    );
    expect(agent.asked()).toBe(1);
    expect(waits).toStrictEqual([]);
  });

  it('stops the call at once where the account says the deployment moved on', async () => {
    const agent = answering([401, 204]);
    const waits: number[] = [];
    let read = 0;
    const replaced = (): Promise<boolean> => {
      read += 1;
      return Promise.resolve(true);
    };

    await expect(clientOf(agent, waits, replaced).call('GET', AGENT_PATHS.health)).rejects.toThrow(
      /another deploy of the project has started/u,
    );
    expect(agent.asked()).toBe(1);
    expect(read).toBe(1);
    expect(waits).toStrictEqual([]);
  });

  it("is asked again where the deployment is still the run's, without spending a failure's attempts", async () => {
    // Refused twice by a place the upload has not reached, then three 503s and an answer: as many
    // failures as a call is ever made for.
    const agent = answering([401, 401, 503, 503, 503, 204]);
    const waits: number[] = [];

    const answer = await clientOf(agent, waits, () => Promise.resolve(false)).call(
      'GET',
      AGENT_PATHS.health,
    );

    expect(answer?.status).toBe(204);
    expect(agent.asked()).toBe(6);
    expect(waits).toStrictEqual([KEY_POLL_MS, KEY_POLL_MS, 500, 1000, 2000]);
  });

  it('is given up for no more than a new key may take to reach every place', async () => {
    const agent = answering([401]);
    const waits: number[] = [];

    await expect(
      clientOf(agent, waits, () => Promise.resolve(false)).call('GET', AGENT_PATHS.health),
    ).rejects.toThrow(
      /still refused this run's key for GET \/v1\/health after 120 s, though its live deployment is this run's upload/u,
    );
    expect(waits.reduce((total, ms) => total + ms, 0)).toBe(KEY_WAIT_MS);
  });

  it('is given up as long after the first refusal as a new key may take, the time spent asking counted', async () => {
    const clock = { ms: 0 };
    // Each request takes a second: a poll is three seconds, not two.
    const agent = answering([401], clock, 1000);
    const waits: number[] = [];

    await expect(
      clientOf(agent, waits, () => Promise.resolve(false), clock).call('GET', AGENT_PATHS.health),
    ).rejects.toThrow(/after 120 s/u);
    expect(agent.asked()).toBe(KEY_WAIT_MS / 3000 + 1);
    expect(clock.ms - 1000).toBe(KEY_WAIT_MS);
  });

  it('stops the call where the account could not be asked', async () => {
    const agent = answering([401, 204]);
    const waits: number[] = [];
    const call = clientOf(agent, waits, () =>
      Promise.reject(new Error('GET /deployments did not reach Cloudflare')),
    ).call('GET', AGENT_PATHS.health);

    await expect(call).rejects.toThrow(
      /whether another deploy of the project has started since could not be read: GET \/deployments did not reach Cloudflare/u,
    );
    expect(agent.asked()).toBe(1);
  });
});

describe('a 404 where the deploy agent should be', () => {
  it('has a write made again until the agent takes it', async () => {
    const agent = answering([404, 404, 204]);
    const waits: number[] = [];
    const answer = await clientOf(agent, waits).call('PUT', AGENT_PATHS.blob, { body: 'hi' });

    expect(answer?.status).toBe(204);
    expect(agent.asked()).toBe(3);
    expect(waits).toStrictEqual([KEY_POLL_MS, KEY_POLL_MS]);
  });

  it('fails a write that nothing ever takes, rather than passing it for one made', async () => {
    const waits: number[] = [];

    await expect(
      clientOf(answering([404]), waits).call('PUT', AGENT_PATHS.blob, { body: 'hi' }),
    ).rejects.toThrow(/the deploy agent answered 404 to PUT/u);
    expect(waits).toHaveLength(KEY_WAIT_MS / KEY_POLL_MS);
  });

  it('has a read made again until the agent says itself that nothing is there', async () => {
    const agent = answering([404, 404, { own: 404 }]);
    const waits: number[] = [];

    await expect(clientOf(agent, waits).call('GET', AGENT_PATHS.blob)).resolves.toBeUndefined();
    expect(waits).toStrictEqual([KEY_POLL_MS, KEY_POLL_MS]);
  });

  it("is nothing there to a read where it is the agent's, asked once", async () => {
    const agent = answering([{ own: 404 }]);

    await expect(clientOf(agent, []).call('GET', AGENT_PATHS.blob)).resolves.toBeUndefined();
    expect(agent.asked()).toBe(1);
  });
});

describe('a 500 to a call of the deploy agent', () => {
  it.each(['GET', 'PUT'])(
    'has a %s made again where the agent is not there yet',
    async (method) => {
      const agent = answering([500, 404, 500, 204]);
      const waits: number[] = [];
      const answer = await clientOf(agent, waits).call(method, AGENT_PATHS.blob);

      expect(answer?.status).toBe(204);
      expect(waits).toStrictEqual([KEY_POLL_MS, KEY_POLL_MS, KEY_POLL_MS]);
    },
  );

  it('is given up for no longer than the agent may take to be everywhere', async () => {
    const waits: number[] = [];

    await expect(
      clientOf(answering([500, 404]), waits).call('PUT', AGENT_PATHS.blob, { body: 'hi' }),
    ).rejects.toThrow(/the deploy agent answered 404 to PUT/u);
    expect(waits).toHaveLength(KEY_WAIT_MS / KEY_POLL_MS);
  });

  it('has a call made again where the agent was failed itself, each time as the same call', async () => {
    const agent = failing(3);
    const waits: number[] = [];
    const client = clientOf(agent, waits);

    expect((await client.call('POST', AGENT_PATHS.seedScope, { body: '{}' }))?.status).toBe(204);
    expect(agent.asked()).toBe(4);
    expect(agent.calls.size).toBe(1);

    await client.call('POST', AGENT_PATHS.seedScope, { body: '{}' });

    expect(agent.calls.size).toBe(2);
  });

  it('ends a call that is told not to wait, for its caller to ask again', async () => {
    const waits: number[] = [];
    const agent = answering([500]);
    const client = agentClient({
      url: AGENT_URL,
      key: KEY,
      fetch: agent.fetch,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      waits: false,
    });

    await expect(client.call('GET', AGENT_PATHS.health)).rejects.toThrow(/answered 500 to GET/u);
    expect(waits).toStrictEqual([500, 1000, 2000]);
  });

  it('is waited out where a cache just made fails the agent for longer than half a minute', async () => {
    const waits: number[] = [];
    const agent = failing(30_000 / KEY_POLL_MS + 1);
    const answer = await clientOf(agent, waits).call('POST', AGENT_PATHS.seedScope, { body: '{}' });

    expect(answer?.status).toBe(204);
    expect(waits).toHaveLength(30_000 / KEY_POLL_MS + 1);
  });

  it('is given up where the agent keeps being failed, with what it said', async () => {
    const waits: number[] = [];

    await expect(
      clientOf(failing(Infinity), waits).call('PUT', AGENT_PATHS.blob, { body: 'hi' }),
    ).rejects.toThrow('the deploy agent answered 500 to PUT /v1/blob/: the bucket is not there');
    expect(waits).toHaveLength(FAILED_WAIT_MS / KEY_POLL_MS);
  });
});

describe('a call the deploy agent does not answer', () => {
  const gone = new UndeliveredError('shop-agent.example.workers.dev could not be reached');
  const lost = new Error('read ECONNRESET');

  /** The agent behind a connection that ends the first requests with these, and answers those after. */
  function cutOff(failures: readonly Error[]): Agent {
    let count = 0;
    return {
      fetch: () => {
        const failure = failures[count];
        count += 1;
        return failure === undefined
          ? Promise.resolve(new Response(null, { status: 204 }))
          : Promise.reject(failure);
      },
      asked: () => count,
    };
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // What is said on the way.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is made again until the network is back, without spending a failure's attempts", async () => {
    const agent = cutOff([gone, gone, gone, gone, gone, lost, lost, lost]);
    const waits: number[] = [];

    const answer = await clientOf(agent, waits).call('PUT', AGENT_PATHS.blob, { body: 'hi' });

    expect(answer?.status).toBe(204);
    expect(waits).toStrictEqual([...Array.from({ length: 5 }, () => AGAIN_MS), 500, 1000, 2000]);
    expect(vi.mocked(console.warn).mock.calls.flat()).toStrictEqual([
      `upwind: ${gone.message}; trying again`,
      ...Array.from(
        { length: 3 },
        () =>
          `upwind: the deploy agent did not answer PUT ${AGENT_PATHS.blob}: ${lost.message}; trying again`,
      ),
    ]);
  });

  it('fails with why, once the network has been gone for too long', async () => {
    const waits: number[] = [];
    const agent = cutOff(Array.from({ length: 1000 }, () => gone));

    await expect(
      clientOf(agent, waits).call('PUT', AGENT_PATHS.blob, { body: 'hi' }),
    ).rejects.toThrow(`the deploy agent did not answer PUT ${AGENT_PATHS.blob}: ${gone.message}`);
    expect(waits).toHaveLength(GONE_MS / AGAIN_MS);
  });

  it('ends at once where it is told not to wait, for its caller to ask again', async () => {
    const agent = cutOff([gone]);
    const client = agentClient({ url: AGENT_URL, key: KEY, fetch: agent.fetch, waits: false });

    await expect(agentTakesKey(client)).resolves.toBe(false);
    expect(agent.asked()).toBe(1);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
