import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { recordOf } from '../src/comparison-record.ts';
import { compare, listingOf, type Results } from '../src/comparison.ts';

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

/** The log of a report job, as GitHub gives it. */
function logged(): string {
  const { comparison, cases } = compare(
    [results({ works: 'passed', 'is  spaced': 'passed', vercel: 'failed' })],
    new Map([
      ['cloudflare', results({ works: 'passed', 'is  spaced': 'failed', vercel: 'passed' })],
      ['vinext', results({ works: 'passed', 'is  spaced': 'failed', vercel: 'failed' })],
    ]),
  );
  const listing = listingOf(cases);
  const listingSha256 = createHash('sha256').update(listing).digest('hex');
  return [
    '## Deploy tests',
    `comparison.json ${JSON.stringify({ ...comparison, listingSha256 })}`,
    ...listing.split('\n'),
    'case closed: not a line of the listing',
  ]
    .map((line) => `2026-12-29T10:39:35.1234567Z ${line}`)
    .join('\r\n');
}

describe('a record made from a log', () => {
  it('has the counts and every case some target failed', () => {
    const { comparison, listing } = recordOf(logged());

    expect(comparison.targets['cloudflare']?.comparable).toStrictEqual({ passed: 1, failed: 1 });
    expect(listing.split('\n')).toStrictEqual([
      expect.stringMatching(/^case [\da-f]{12} comparable 1 cloudflare,vinext .* › is spaced$/u),
      expect.stringMatching(/^case [\da-f]{12} beyond-nextjs 0 vinext .* › vercel$/u),
    ]);
  });

  it.each([
    ['lost a line', (log: string) => log.split('\r\n').toSpliced(2, 1).join('\r\n')],
    ['names another case', (log: string) => log.replace('is spaced', 'is changed')],
    ['counts otherwise', (log: string) => log.replace('"failed":1', '"failed":0')],
  ])('refuses a log that %s', (_, change) => {
    const log = logged();

    expect(change(log)).not.toBe(log);
    expect(() => recordOf(change(log))).toThrow('the log does not agree with itself');
  });

  it('refuses a log of something else', () => {
    expect(() => recordOf('2026-12-29T10:39:35.1Z nothing\n')).toThrow('has no comparison');
  });
});
