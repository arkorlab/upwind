import { describe, expect, it } from 'vitest';

import { agentClient, KEY_POLL_MS, KEY_WAIT_MS } from '../../src/deploy/agent-client.ts';
import { AGENT_PATHS } from '../../src/deploy/workers/protocol.ts';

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

/**
 * An agent that answers each request with the next of `statuses`, and the last one after, each
 * after `latencyMs` of the clock.
 */
function answering(statuses: readonly number[], clock?: Clock, latencyMs = 0): Agent {
  let count = 0;
  return {
    fetch: () => {
      const status = statuses[Math.min(count, statuses.length - 1)] ?? 204;
      count += 1;
      if (clock !== undefined) {
        clock.ms += latencyMs;
      }
      return Promise.resolve(new Response(null, { status }));
    },
    asked: () => count,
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

  it('is nothing there to a read, asked once', async () => {
    const agent = answering([404]);

    await expect(clientOf(agent, []).call('GET', AGENT_PATHS.blob)).resolves.toBeUndefined();
    expect(agent.asked()).toBe(1);
  });
});
