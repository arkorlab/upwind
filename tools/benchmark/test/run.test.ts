import { beforeEach, describe, expect, it, vi } from 'vitest';

import { measureRun } from '../src/run.ts';
import { SAMPLE } from './helpers.ts';

const mocked = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock(import('../src/measure.ts'), async (original) => {
  return {
    ...(await original()),
    timeRequest: (url: string) => {
      mocked.asked.push(url);
      return Promise.resolve(SAMPLE);
    },
  };
});

describe('measurement execution context', () => {
  const clock = { now: () => 0, sleep: () => Promise.resolve() };

  beforeEach(() => {
    mocked.asked.length = 0;
  });

  it('labels local repetitions as local and requires an explicit GitHub vantage', async () => {
    const local = await measureRun(undefined, clock);
    const github = await measureRun('github', clock);

    expect(local.vantage).toBe('local');
    expect(github.vantage).toBe('github');
    expect(local.scenarios).toStrictEqual(github.scenarios);
  });

  // The addresses are written out here, and not read from `TARGETS`: a request is never followed
  // through a redirect, so a target left at an address that has moved would time the redirect, and
  // a test that compared the constant with itself would not notice.
  it('asks each deployment at the address it answers itself, and records both as its targets', async () => {
    const vercel = 'https://stayingupwind.vercel.app/';
    const arkor = 'https://upwind.surf/';
    const run = await measureRun('github', clock);

    // Twenty warm-up requests and thirty measured ones a side, in each of the two scenarios.
    expect(mocked.asked.filter((url) => url === vercel)).toHaveLength(100);
    expect(mocked.asked.filter((url) => url === arkor)).toHaveLength(100);
    expect(mocked.asked).toHaveLength(200);
    expect(mocked.asked.slice(0, 2)).toStrictEqual([vercel, arkor]);
    expect(run.targets).toStrictEqual({ vercel, arkor });
  });
});
