import { describe, expect, it } from 'vitest';

import type { AdapterName } from '../../src/account/adapter.ts';
import { outcomeOf, type ShardResults, summarize } from '../../src/account/summary.ts';
import type { KeptSuite } from '../../src/results.ts';

const A = 'test/e2e/a/a.test.ts';
const B = 'test/e2e/b/b.test.ts';
const versions = { upwind: 'this checkout', opennext: '1.21.2', vinext: '1.4.9' };
const relay = {
  applications: 2,
  requests: 100,
  throttled: 0,
  forbidden: [],
  refused: [],
  left: [],
};

function kept(path: string, ...statuses: readonly string[]): KeptSuite {
  const cases = Array.from(statuses.entries(), ([index, status]) => {
    const title = String(index);
    return { ancestorTitles: [], title, fullName: title, status };
  });
  const status = statuses.includes('failed') ? 'failed' : 'passed';
  return { path, status, interrupted: false, runtimeError: false, cases };
}

function shard(
  adapter: AdapterName,
  suites: readonly KeptSuite[],
  more: Partial<ShardResults> = {},
): ShardResults {
  const none = { stopped: {}, split: {} };
  return { adapter, shard: 1, deployments: 2, ...none, relay, listed: [A, B], suites, ...more };
}

function expected(...adapters: readonly AdapterName[]) {
  return adapters.map((adapter) => ({ adapter, shard: 1 }));
}

describe('how a suite did', () => {
  it.each([
    [['passed', 'pending'], undefined, 'passed'],
    [['passed', 'failed'], undefined, 'failed'],
    [['pending', 'pending'], undefined, 'skipped'],
    [['failed'], 'build', 'not built'],
    [['failed'], 'deploy', 'not deployed'],
  ] as const)('reads %o, stopped at %s, as %s', (statuses, stopped, outcome) => {
    expect(outcomeOf(kept(A, ...statuses), stopped)).toBe(outcome);
  });

  it('says of a suite that could not run that it failed, and of none that it left none', () => {
    expect(outcomeOf({ ...kept(A), status: 'failed' }, undefined)).toBe('failed');
    expect(outcomeOf(undefined, undefined)).toBe('no result');
  });

  it.each(['interrupted', 'runtimeError'] as const)(
    'keeps a suite failure (%s) alongside an unmeasured case',
    (flag) => {
      const suite = kept(A, 'failed');
      const failed = {
        ...suite,
        [flag]: true,
        cases: suite.cases.map((entry) => ({ ...entry, failure: 'api-budget' as const })),
      };
      const results = shard('upwind', [failed], { listed: [A], stopped: { [A]: 'deploy' } });
      const { text, problems } = summarize([results], expected('upwind'), versions);

      expect(outcomeOf(failed, undefined)).toBe('failed');
      expect(text).toContain('| upwind | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 / 0 | 1 |');
      expect(problems).toStrictEqual([`upwind 1: \`${A}\` left 1 case(s) unmeasured (api-budget)`]);
    },
  );
});

describe('the summary of a run', () => {
  it('counts each adapter, and names what they did not do alike', () => {
    const shards = [
      shard('upwind', [kept(A, 'passed'), kept(B, 'failed')]),
      shard('opennext', [kept(A, 'failed'), kept(B, 'failed')], { stopped: { [A]: 'build' } }),
    ];
    const { text, problems } = summarize(shards, expected('upwind', 'opennext'), versions);

    expect(problems).toStrictEqual([]);
    expect(text).toContain('| upwind | 2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 1 / 1 | 0 | 2 | 100 | 0 |');
    expect(text).toContain(
      '| OpenNext | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 0 / 2 | 0 | 2 | 100 | 0 |',
    );
    expect(text).toContain(`| \`${A}\` | passed | not built |`);
    expect(text).toContain(`| \`${B}\` | failed | failed |`);
    expect(text).not.toContain('vinext');
  });

  it('flags unmeasured cases but counts the other failures and passes of the same suite', () => {
    const a = kept(A, 'failed');
    const b = kept(B, 'failed', 'failed', 'passed');
    const shards = [
      shard(
        'upwind',
        [
          { ...a, cases: a.cases.map((entry) => ({ ...entry, failure: 'api-budget' })) },
          {
            ...b,
            cases: b.cases.map((entry, i) =>
              i === 0 ? { ...entry, failure: 'api-timeout' } : entry,
            ),
          },
        ],
        { stopped: { [A]: 'deploy' } },
      ),
    ];
    const { text, problems } = summarize(shards, expected('upwind'), versions);

    expect(text).toContain('| upwind | 2 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 1 / 1 | 2 | 2 | 100 | 0 |');
    expect(text).toContain(`| \`${A}\` | API blocked |`);
    expect(problems).toStrictEqual([
      `upwind 1: \`${A}\` left 1 case(s) unmeasured (api-budget)`,
      `upwind 1: \`${B}\` left 1 case(s) unmeasured (api-timeout)`,
    ]);
  });

  it('names the suites whose application was split, and how each did', () => {
    const shards = [
      shard('upwind', [kept(A, 'passed'), kept(B, 'failed')], { split: { [B]: 8, [A]: 3 } }),
    ];
    const { text } = summarize(shards, expected('upwind'), versions);

    expect(text).toContain('Suites whose application was split across Functions: 2<');
    expect(text).toContain(`| \`${A}\` | 3 | passed |\n| \`${B}\` | 8 | failed |`);
  });

  it('says nothing of a split where no application was', () => {
    const shards = [shard('upwind', [kept(A, 'passed'), kept(B, 'passed')])];

    expect(summarize(shards, expected('upwind'), versions).text).not.toContain('split');
  });

  it('does not take a suite that fails for a run that did not work', () => {
    const shards = [shard('vinext', [kept(A, 'failed'), kept(B, 'failed')])];

    expect(summarize(shards, expected('vinext'), versions).problems).toStrictEqual([]);
  });

  it.each([
    ['a shard that left nothing', [], 'vinext 1: the shard left no results'],
    [
      'a suite that left nothing',
      [shard('vinext', [kept(A, 'passed')])],
      `vinext 1: \`${B}\` left no result`,
    ],
    [
      'a suite that left nothing after its application did not build',
      [shard('vinext', [kept(A, 'passed')], { stopped: { [B]: 'build' } })],
      `vinext 1: \`${B}\` left no result`,
    ],
    [
      'a relay that was cut off',
      [shard('vinext', [kept(A), kept(B)], { relay: undefined })],
      'vinext 1: the relay left no report',
    ],
    [
      'an operation the relay refused',
      [shard('vinext', [kept(A), kept(B)], { relay: { ...relay, refused: ['GET /x: no'] } })],
      'vinext 1: the relay does not let through `GET /x: no`',
    ],
    [
      'an operation the token may not do',
      [shard('vinext', [kept(A), kept(B)], { relay: { ...relay, forbidden: ['PUT /x'] } })],
      'vinext 1: the token may not do `PUT /x`',
    ],
    [
      'something left on the account',
      [shard('vinext', [kept(A), kept(B)], { relay: { ...relay, left: ['dt-1'] } })],
      'vinext 1: `dt-1` was still on the account as the shard ended',
    ],
  ])('says so of %s', (_, shards, problem) => {
    const summary = summarize(shards, expected('vinext'), versions);

    expect(summary.problems).toStrictEqual([problem]);
    expect(summary.text).toContain(problem);
  });
});
