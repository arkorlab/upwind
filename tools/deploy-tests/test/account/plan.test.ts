import { MAX_APP_FUNCTIONS } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { upwindRequests } from '../../src/account/adapter.ts';
import { planOf } from '../../src/account/plan.ts';

const SMOKE = 'test/e2e/hello-world/hello-world.test.ts';
const auxiliary = { middleware: {}, goProxy: {}, workflow: {} };
const given = {
  REF: 'refs/heads/main',
  ADAPTER: 'all',
  NEXTJS_REF: 'v16.5.3',
  TESTS: SMOKE,
  SHARDS: '16',
  ONLY: '',
  PARALLEL: '4',
};

describe('the plan of a run', () => {
  it('is a job for each adapter where suites are named', () => {
    const plan = planOf(given);

    expect(plan.matrix.include).toStrictEqual([
      { adapter: 'upwind', shard: 1 },
      { adapter: 'opennext', shard: 1 },
      { adapter: 'vinext', shard: 1 },
    ]);
    expect(plan).toMatchObject({ total: 1, parallel: 3, budget: 600, jobBudget: 200 });
  });

  it('cuts the whole manifest for each adapter, a shard of all of them before the next', () => {
    const { matrix, total } = planOf({ ...given, TESTS: ' all ', SHARDS: '2' });

    expect(total).toBe(2);
    expect(matrix.include.map(({ adapter, shard }) => `${adapter} ${String(shard)}`)).toStrictEqual(
      ['upwind 1', 'opennext 1', 'vinext 1', 'upwind 2', 'opennext 2', 'vinext 2'],
    );
  });

  it('takes one slice again on its own', () => {
    const plan = planOf({ ...given, ADAPTER: 'vinext', TESTS: 'all', ONLY: '7' });

    expect(plan.matrix.include).toStrictEqual([{ adapter: 'vinext', shard: 7 }]);
    expect(plan).toMatchObject({ total: 16, parallel: 1, jobBudget: 600 });
  });

  it('never cuts the budget below one deployment, and never spends more than it', () => {
    for (let parallel = 1; parallel <= 8; parallel += 1) {
      const plan = planOf({ ...given, TESTS: 'all', PARALLEL: String(parallel) });

      expect(plan.jobBudget * plan.parallel).toBeLessThanOrEqual(600);
      expect(plan.jobBudget).toBeGreaterThanOrEqual(upwindRequests(auxiliary));
    }
  });

  it('reserves room for the Workers a build actually has', () => {
    expect(upwindRequests({})).toBe(70);
    expect(upwindRequests({ middleware: {} })).toBe(74);
    expect(upwindRequests({ middleware: {}, goProxy: {} })).toBe(78);
    expect(upwindRequests(auxiliary)).toBe(82);
  });

  it('fits the largest forced split and its auxiliary Workers in one window', () => {
    const input = { ...given, TESTS: 'all', FUNCTION_LIMIT: '3', PARALLEL: '8' };
    const plan = planOf(input);
    const split = Object.fromEntries(
      Array.from({ length: MAX_APP_FUNCTIONS - 1 }, (_, index) => [`app-${String(index + 2)}`, {}]),
    );
    const cost = upwindRequests({ ...auxiliary, split });

    expect(cost).toBe(206);
    expect(plan.parallel).toBe(2);
    expect(plan.jobBudget).toBeGreaterThanOrEqual(cost);
    expect(plan.jobBudget * plan.parallel).toBeLessThanOrEqual(600);
    expect(planOf({ ...input, ADAPTER: 'vinext' }).parallel).toBe(8);
    expect(planOf({ ...input, FUNCTION_LIMIT: '' }).parallel).toBe(7);
  });

  it('holds a Function to the MiB named, and to nothing of its own where none are', () => {
    expect(planOf(given).functionLimit).toBe('');
    expect(planOf({ ...given, FUNCTION_LIMIT: '' }).functionLimit).toBe('');
    expect(planOf({ ...given, FUNCTION_LIMIT: '4' }).functionLimit).toBe('4194304');
    expect(planOf({ ...given, FUNCTION_LIMIT: '64' }).functionLimit).toBe('67108864');
  });

  it.each([
    [{ REF: 'refs/heads/feature' }, 'on `main`'],
    [{ REF: 'refs/pull/1/merge' }, 'on `main`'],
    [{ ADAPTER: 'netlify' }, 'adapter must be'],
    [{ NEXTJS_REF: 'canary' }, 'release tag'],
    [{ NEXTJS_REF: 'v16.5.3\nbudget=9999' }, 'release tag'],
    [{ TESTS: '  ' }, 'no tests'],
    [{ TESTS: '--help' }, 'below `test/`'],
    [{ TESTS: 'test/../../secret.test.ts' }, 'below `test/`'],
    [{ TESTS: `all ${SMOKE}` }, 'below `test/`'],
    [{ TESTS: 'all', SHARDS: '65' }, 'shards must be'],
    [{ TESTS: 'all', ONLY: '17' }, 'only must be'],
    [{ PARALLEL: '9' }, 'parallel must be'],
    [{ PARALLEL: '' }, 'parallel must be'],
    [{ FUNCTION_LIMIT: '0' }, 'functionLimit must be'],
    [{ FUNCTION_LIMIT: '65' }, 'functionLimit must be'],
    [{ FUNCTION_LIMIT: '4 MiB' }, 'functionLimit must be'],
  ])('refuses %o', (changed, why) => {
    expect(() => planOf({ ...given, ...changed })).toThrow(why);
  });
});
