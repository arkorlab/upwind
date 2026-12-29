import { describe, expect, it, vi } from 'vitest';

import { Budget, WINDOW_MS } from '../../src/account/budget.ts';

/** A budget on a clock that moves only as it waits. */
function budgetOf(limit: number) {
  const clock = { now: 0, waits: [] as number[] };
  const budget = new Budget({
    limit,
    now: () => clock.now,
    wait: vi.fn<(ms: number) => Promise<void>>().mockImplementation((ms) => {
      clock.waits.push(ms);
      clock.now += ms;
      return Promise.resolve();
    }),
  });
  return { budget, clock };
}

async function take(budget: Budget, times: number, app?: string): Promise<void> {
  for (let count = 0; count < times; count += 1) {
    await budget.take(app);
  }
}

describe('the budget', () => {
  it('holds a request past the limit until the oldest leaves the window', async () => {
    const { budget, clock } = budgetOf(3);
    await take(budget, 1);
    clock.now = 1000;
    await take(budget, 2);

    expect(clock.waits).toStrictEqual([]);

    await take(budget, 1);

    expect(clock.waits).toStrictEqual([WINDOW_MS - 1000]);
    expect(budget.used).toBe(3);
  });

  it('never makes more than the limit in any window', async () => {
    const { budget, clock } = budgetOf(5);
    const made: number[] = [];
    await Promise.all(
      Array.from({ length: 23 }, async () => {
        await budget.take();
        made.push(clock.now);
      }),
    );
    const most = Math.max(
      ...made.map((at) => made.filter((other) => other >= at && other < at + WINDOW_MS).length),
    );

    expect(most).toBe(5);
  });

  it('holds every request for as long as Cloudflare said', async () => {
    const { budget, clock } = budgetOf(10);
    budget.pause(42_000);

    expect(budget.admit('a', 1)).toBe(false);

    await take(budget, 2);

    expect(clock.waits).toStrictEqual([42_000]);
  });

  it('lets a deployment in only where what it needs is free', async () => {
    const { budget } = budgetOf(100);

    expect(budget.admit('a', 70)).toBe(true);
    expect(budget.admit('b', 70)).toBe(false);
    // Asked again, it is still in.
    expect(budget.admit('a', 70)).toBe(true);

    // What it uses comes out of what was held for it.
    await take(budget, 40, 'a');

    expect(budget.admit('b', 30)).toBe(true);

    budget.settle('a');
    budget.settle('b');

    expect(budget.admit('c', 61)).toBe(false);
    expect(budget.admit('c', 60)).toBe(true);
  });

  it('excludes overlapping Retry-After pauses from the idle time of a reservation', async () => {
    const { budget, clock } = budgetOf(100);

    expect(budget.admit('a', 70)).toBe(true);

    await budget.take('a');
    budget.pause(WINDOW_MS);
    clock.now += 1000;
    budget.pause(WINDOW_MS);
    clock.now += WINDOW_MS;

    expect(budget.used).toBe(0);
    expect(budget.admit('b', 70)).toBe(false);

    clock.now += WINDOW_MS;

    expect(budget.admit('b', 70)).toBe(true);
  });

  it('keeps a reservation while its request queues behind a full window', async () => {
    let now = 0;
    const waiting = Promise.withResolvers<undefined>();
    const resume = Promise.withResolvers<undefined>();
    const budget = new Budget({
      limit: 3,
      now: () => now,
      wait: () => {
        waiting.resolve(undefined);
        return resume.promise;
      },
    });

    expect(budget.admit('a', 3)).toBe(true);

    await take(budget, 3);
    const first = budget.take();
    const second = budget.take('a');
    await waiting.promise;
    now = WINDOW_MS;

    expect(budget.admit('b', 1)).toBe(false);

    resume.resolve(undefined);
    await Promise.all([first, second]);

    expect(budget.admit('b', 1)).toBe(false);

    budget.settle('a');

    expect(budget.admit('b', 1)).toBe(true);
  });

  it('lets one in that needs more than the whole, where the whole is free', async () => {
    const { budget } = budgetOf(10);

    expect(budget.admit('a', 70)).toBe(true);

    budget.settle('a');
    await take(budget, 1);

    expect(budget.admit('b', 70)).toBe(false);
  });

  it('gives the next opening to the oldest waiting deployment even if another polls first', async () => {
    const { budget, clock } = budgetOf(150);
    await take(budget, 90);
    clock.now = WINDOW_MS - 2000;

    expect(budget.admit('first', 70)).toBe(false);
    expect(budget.admit('second', 30)).toBe(false);

    clock.now = WINDOW_MS;

    expect(budget.admit('second', 30)).toBe(false);
    expect(budget.admit('first', 70)).toBe(true);
    expect(budget.admit('second', 30)).toBe(true);
  });

  it('removes a cancelled or abandoned waiter without forgiving real requests', async () => {
    const { budget, clock } = budgetOf(100);
    await take(budget, 40);

    expect(budget.admit('cancelled', 70)).toBe(false);

    budget.settle('cancelled');

    expect(budget.admit('small', 30)).toBe(true);
    expect(budget.admit('abandoned', 70)).toBe(false);

    clock.now += 31_000;

    expect(budget.admit('next', 30)).toBe(true);
    expect(budget.used).toBe(40);
  });

  it('reclaims a killed deployment after an idle window, counting its last real request', async () => {
    const { budget, clock } = budgetOf(100);

    expect(budget.admit('a', 70)).toBe(true);

    clock.now = WINDOW_MS - 1000;
    await budget.take('a');
    clock.now = WINDOW_MS;

    expect(budget.admit('b', 70)).toBe(false);

    clock.now += WINDOW_MS;

    expect(budget.admit('b', 70)).toBe(true);
  });

  it.each([0, -1, 1.5, NaN])('refuses a limit of %s', (limit) => {
    expect(() => new Budget({ limit })).toThrow('positive whole number');
  });
});
