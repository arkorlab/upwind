import assert from 'node:assert/strict';
import test from 'node:test';

import { shortCount } from '../src/lib/github-stars.ts';

test('a count is cut to what a header has room for, and never rounded up', () => {
  const cases = [
    [0, '0'],
    [189, '189'],
    [999, '999'],
    [1000, '1K'],
    [1249, '1.2K'],
    [1999, '1.9K'],
    [30_000, '30K'],
    [99_999, '99.9K'],
    [100_500, '100K'],
    [999_999, '999K'],
    [1_500_000, '1.5M'],
  ];
  for (const [count, said] of cases) {
    assert.equal(shortCount(count), said);
  }
});
