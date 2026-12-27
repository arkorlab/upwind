import { describe, expect, it } from 'vitest';

import { compare, csvOf, describeComparison, type Results } from '../src/comparison.ts';

const SUITE = 'test/e2e/a.test.ts';

function results(statuses: Readonly<Record<string, string>>): Results {
  const cases = Object.entries(statuses).map(([fullName, status]) => {
    return {
      ancestorTitles: [],
      title: fullName,
      fullName,
      status,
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
      standings: { comparable: 1, 'beyond-nextjs': 1, unsteady: 0 },
    });
    // What this adapter passes and Next.js does not is no point for it, and what it fails and Next.js
    // passes is one against it, whatever the reason.
    expect(comparison.targets).toEqual({
      cloudflare: { comparable: { passed: 0, failed: 1 }, raw: { passed: 1, failed: 1 } },
      opennext: { comparable: { passed: 1, failed: 0 }, raw: { passed: 1, failed: 1 } },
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
    expect(describeComparison(comparison)).toContain('| vinext | 0 | 1 | 0.0% | 0 | 1 |');
  });
});
