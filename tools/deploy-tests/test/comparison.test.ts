import { describe, expect, it } from 'vitest';

import {
  compare,
  csvOf,
  describeComparison,
  listingOf,
  type Results,
  stoppedCounts,
} from '../src/comparison.ts';

const SUITE = 'test/e2e/a.test.ts';

/** For `results`: a case upstream expects to fail, whose body completed. */
const REFUSED = 'refused';

function results(statuses: Readonly<Record<string, string>>): Results {
  const cases = Object.entries(statuses).map(([fullName, status]) => {
    return {
      ancestorTitles: [],
      title: fullName,
      fullName,
      ...(status === REFUSED
        ? { status: 'failed', failure: 'failing-test-passed' as const }
        : { status }),
    };
  });
  return new Map([
    [SUITE, { path: SUITE, status: 'passed', interrupted: false, runtimeError: false, cases }],
  ]);
}

const REFERENCE = results({ works: 'passed', vercel: 'failed', skipped: 'pending' });

describe('a comparison of adapters', () => {
  it('counts a case for every adapter or for none, by what Next.js does alone', () => {
    const { comparison } = compare(
      [REFERENCE],
      new Map([
        ['cloudflare', results({ works: 'failed', vercel: 'passed', skipped: 'pending' })],
        ['opennext', results({ works: 'passed', vercel: 'failed', skipped: 'pending' })],
      ]),
    );

    expect(comparison.cases).toEqual({
      registered: 3,
      skipped: 1,
      ran: 2,
      standings: { comparable: 1, gated: 0, 'beyond-nextjs': 1, unsteady: 0 },
    });
    const none = { passed: 0, failed: 0 };
    // What this adapter passes and Next.js does not is no point for it, and what it fails and Next.js
    // passes is one against it, whatever the reason.
    expect(comparison.targets).toEqual({
      cloudflare: {
        comparable: { passed: 0, failed: 1 },
        gated: none,
        raw: { passed: 1, failed: 1 },
      },
      opennext: {
        comparable: { passed: 1, failed: 0 },
        gated: none,
        raw: { passed: 1, failed: 1 },
      },
    });
  });

  it('counts no case Next.js passes in some runs only', () => {
    const { comparison, cases } = compare(
      [results({ works: 'passed' }), results({ works: 'failed' })],
      new Map([['vinext', results({ works: 'failed' })]]),
    );

    expect(cases[0]).toMatchObject({ standing: 'unsteady', referencePassed: 1 });
    expect(comparison.targets['vinext']?.comparable).toEqual({ passed: 0, failed: 0 });
  });

  it('refuses runs that did not run the same cases', () => {
    const missing = new Map([['vinext', results({ works: 'passed', vercel: 'failed' })]]);
    const skipped = new Map([
      ['vinext', results({ works: 'pending', vercel: 'failed', skipped: 'pending' })],
    ]);

    expect(() => compare([REFERENCE], missing)).toThrow('vinext did not run the cases');
    expect(() => compare([REFERENCE], skipped)).toThrow('1 differ, as test/e2e/a.test.ts › works');
    expect(() => compare([], missing)).toThrow('needs a run of the reference');
  });

  it('tells two cases of one name apart', () => {
    const kept = REFERENCE.get(SUITE);
    const twice: Results = new Map(
      kept === undefined
        ? []
        : [[SUITE, { ...kept, cases: [...kept.cases, ...kept.cases.slice(0, 1)] }]],
    );
    const { cases } = compare([twice], new Map([['vinext', twice]]));

    expect(cases.map(({ fullName, nth }) => [fullName, nth])).toEqual([
      ['vercel', 1],
      ['works', 1],
      ['works', 2],
    ]);
    expect(new Set(cases.map(({ id }) => id)).size).toBe(3);
  });

  it('is written a case a line, and in the summary a target a line', () => {
    const { comparison, cases } = compare(
      [results({ 'a, "b"': 'passed' })],
      new Map([['vinext', results({ 'a, "b"': 'failed' })]]),
    );

    expect(csvOf(cases).split('\n')).toEqual([
      'id,suite,case,nth,standing,reference_passed,vinext',
      expect.stringMatching(
        /^[\da-f]{12},test\/e2e\/a\.test\.ts,"a, ""b""",1,comparable,1,failed$/u,
      ),
      '',
    ]);
    expect(describeComparison(comparison)).toContain('| vinext | 0 | 1 | 0.0% | 0 of 0 | 0 | 1 |');
  });

  it('reads a case upstream expects to fail by its body, apart from the others', () => {
    const { cases, comparison } = compare(
      [results({ error: REFUSED, header: 'passed' })],
      new Map([
        // `/_error` as it should not be: Jest passes the case, since its body failed.
        ['cloudflare', results({ error: 'passed', header: 'passed' })],
        ['vinext', results({ error: REFUSED, header: REFUSED })],
      ]),
    );

    expect(cases.map(({ fullName, standing }) => [fullName, standing])).toStrictEqual([
      ['error', 'gated'],
      // Next.js's own server does not do what this one asks, and Jest's pass there is none.
      ['header', 'beyond-nextjs'],
    ]);
    expect(comparison.targets['cloudflare']).toStrictEqual({
      comparable: { passed: 0, failed: 0 },
      gated: { passed: 0, failed: 1 },
      raw: { passed: 2, failed: 0 },
    });
    expect(comparison.targets['vinext']).toStrictEqual({
      comparable: { passed: 0, failed: 0 },
      gated: { passed: 1, failed: 0 },
      raw: { passed: 0, failed: 2 },
    });
  });

  it('tells cases that met no application from cases that failed', () => {
    const { cases } = compare(
      [REFERENCE],
      new Map([
        ['opennext', results({ works: 'failed', vercel: 'failed', skipped: 'pending' })],
        ['vinext', results({ works: 'passed', vercel: 'failed', skipped: 'pending' })],
      ]),
    );
    const none = { suites: [], cases: 0 };

    // `vercel` failed there too, and is counted for nobody.
    expect(stoppedCounts(cases, 'opennext', { [SUITE]: 'build' })).toStrictEqual({
      build: { suites: [SUITE], cases: 1 },
      deploy: none,
    });
    expect(stoppedCounts(cases, 'opennext', {})).toStrictEqual({ build: none, deploy: none });
    // A suite may expect a build to fail, and pass.
    expect(stoppedCounts(cases, 'vinext', { [SUITE]: 'build' }).build).toStrictEqual(none);
  });

  it('lists what anybody failed, for the log', () => {
    const { cases } = compare(
      [results({ fine: 'passed', works: 'passed', 'two\nlines': 'failed' })],
      new Map([
        ['opennext', results({ fine: 'passed', works: 'failed', 'two\nlines': 'passed' })],
        ['vinext', results({ fine: 'passed', works: 'failed', 'two\nlines': 'passed' })],
      ]),
    );

    expect(listingOf(cases).split('\n')).toStrictEqual([
      expect.stringMatching(
        /^case [\da-f]{12} beyond-nextjs 0 - test\/e2e\/a\.test\.ts › two lines$/u,
      ),
      expect.stringMatching(
        /^case [\da-f]{12} comparable 1 opennext,vinext test\/e2e\/a\.test\.ts › works$/u,
      ),
    ]);
  });
});
