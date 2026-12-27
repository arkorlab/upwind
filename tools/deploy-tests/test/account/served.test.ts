import { describe, expect, it } from 'vitest';

import { CONNECTIONS, ROUNDS, served } from '../../src/account/served.ts';

const NAME = 'dt-1-abc';

/** A location whose machines answer in turn: one in `every` of them without the route until `at`. */
function location(options: { readonly every: number; readonly at: number }) {
  const clock = { ms: 0 };
  const connections = new Set<string | null>();
  let asked = 0;
  const run = (until: number): Promise<void> => {
    return served({
      url: new URL('https://dt-1-abc.example.com/marker'),
      ready: { path: '/marker', holds: NAME },
      until,
      fetch: (_input, init) => {
        asked += 1;
        connections.add(new Headers(init?.headers).get('connection'));
        return Promise.resolve(
          asked % options.every === 0 && clock.ms < options.at
            ? new Response('error code: 522', { status: 522 })
            : new Response(NAME),
        );
      },
      wait: (ms) => {
        clock.ms += ms;
        return Promise.resolve();
      },
      now: () => clock.ms,
    });
  };
  return { clock, connections, run, asked: () => asked };
}

describe('an application is served', () => {
  it('once every connection of several rounds in a row is answered by it', async () => {
    const everywhere = location({ every: 1, at: 0 });

    await everywhere.run(60_000);

    expect(everywhere.asked()).toBe(ROUNDS * CONNECTIONS);
  });

  it('no sooner than the last machine has the route', async () => {
    const late = location({ every: CONNECTIONS * 3, at: 30_000 });

    await late.run(300_000);

    expect(late.clock.ms).toBeGreaterThan(30_000);
  });

  it('asked over a connection of its own each time, which a machine is found by', async () => {
    const everywhere = location({ every: 1, at: 0 });

    await everywhere.run(60_000);

    expect([...everywhere.connections]).toStrictEqual(['close']);
  });

  it('or is not, where a machine never has the route', async () => {
    const never = location({ every: CONNECTIONS, at: Infinity });

    await expect(never.run(60_000)).rejects.toThrow(/does not answer as it/u);
  });
});
