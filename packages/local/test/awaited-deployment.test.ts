import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AwaitedDeployment,
  pointerWritten,
  type WaitClock,
} from '../src/workers/awaited-deployment.ts';

/** A clock that moves only by what is waited on it, and says how often it was. */
function steppedClock(): WaitClock & { readonly waits: number[] } {
  const waits: number[] = [];
  let at = 0;
  return {
    waits,
    now: () => at,
    wait: (ms) => {
      waits.push(ms);
      at += ms;
      return Promise.resolve();
    },
  };
}

describe('the deployment a stack’s edge waits for', () => {
  it('is in place at once where the pointer is written, and is never asked about again', async () => {
    const clock = steppedClock();
    const deployment = new AwaitedDeployment(clock);
    const written = vi.fn().mockResolvedValue(true);

    await expect(deployment.inPlace(written)).resolves.toBe(true);
    await expect(deployment.inPlace(written)).resolves.toBe(true);

    expect(written).toHaveBeenCalledTimes(1);
    expect(clock.waits).toStrictEqual([]);
  });

  it('holds a request that comes before the pointer until the pointer is written', async () => {
    const clock = steppedClock();
    const deployment = new AwaitedDeployment(clock);
    const written = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);

    await expect(deployment.inPlace(written)).resolves.toBe(true);

    expect(written).toHaveBeenCalledTimes(4);
    expect(clock.waits).toStrictEqual([50, 50, 50]);
  });

  it('gives a request up after thirty seconds, and holds the next one afresh', async () => {
    const clock = steppedClock();
    const deployment = new AwaitedDeployment(clock);
    const writtenAt = 30_100;
    const written = (): Promise<boolean> => Promise.resolve(clock.now() >= writtenAt);

    await expect(deployment.inPlace(written)).resolves.toBe(false);

    expect(clock.now()).toBe(30_000);

    await expect(deployment.inPlace(written)).resolves.toBe(true);

    expect(clock.now()).toBe(writtenAt);
  });

  it('answers a held request as soon as another’s read has found the pointer', async () => {
    const clock = steppedClock();
    const deployment = new AwaitedDeployment(clock);
    const held = deployment.inPlace(() => Promise.resolve(false));

    await expect(deployment.inPlace(() => Promise.resolve(true))).resolves.toBe(true);
    await expect(held).resolves.toBe(true);

    expect(clock.now()).toBeLessThanOrEqual(50);
  });
});

/** Every request here is given a store, and answered by the isolate's own wait. */
async function answered(
  get: (key: string) => Promise<string | null>,
): Promise<Response | undefined> {
  vi.resetModules();
  const { answeredBeforeDeployed } = await import('../src/workers/awaited-deployment.ts');
  const answer = answeredBeforeDeployed({ POINTER_KEY: 'pointer', EDGE_STATE: { get } });
  await vi.advanceTimersByTimeAsync(60_000);
  return await answer;
}

describe('a store that does not answer while a deployment is waited for', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockReturnValue();
    vi.spyOn(console, 'log').mockReturnValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is asked again after a read that failed, and the edge is not asked in its place', async () => {
    const get = vi
      .fn()
      .mockRejectedValueOnce(new Error('the store is not there'))
      .mockResolvedValueOnce(null)
      .mockResolvedValue('{}');

    const response = await answered(get);

    // Handed on only once the pointer was read: before that, the edge would have found none.
    expect(response).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('gives up on a store that keeps failing with an answer that says to ask again', async () => {
    const response = await answered(() => Promise.reject(new Error('the store is not there')));

    expect(response?.status).toBe(503);
    expect(response?.headers.get('retry-after')).toBe('1');
  });

  it('gives up on a read that never comes back, close to when it would have anyway', async () => {
    const held: number[] = [];
    const from = Date.now();
    const response = await answered(() => {
      held.push(Date.now() - from);
      return new Promise<string | null>(() => {
        // Never settled.
      });
    });

    expect(response?.status).toBe(503);
    // Asked for again every two seconds or so, and no longer than one read past the thirty.
    expect(held.length).toBeGreaterThan(10);
    expect(held.at(-1)).toBeLessThanOrEqual(30_000);
  });
});

/** A namespace that keeps `value` under the key a stack's edge reads its pointer at. */
function kept(value: string | null): { get: (key: string) => Promise<string | null> } {
  return { get: (key) => Promise.resolve(key === 'pointer' ? value : null) };
}

describe('whether the pointer an edge reads is written', () => {
  it('is what the key holds, where the edge reads a key', async () => {
    await expect(pointerWritten({ POINTER_KEY: 'pointer', EDGE_STATE: kept(null) })).resolves.toBe(
      false,
    );
    await expect(pointerWritten({ POINTER_KEY: 'pointer', EDGE_STATE: kept('{}') })).resolves.toBe(
      true,
    );
  });

  it('is nothing to wait for where the edge is given its pointer pinned, or given none', async () => {
    const read = vi.fn().mockResolvedValue(null);

    await expect(pointerWritten({ POINTER: '{}', EDGE_STATE: { get: read } })).resolves.toBe(true);
    await expect(pointerWritten({ EDGE_STATE: { get: read } })).resolves.toBe(true);

    expect(read).not.toHaveBeenCalled();
  });
});
