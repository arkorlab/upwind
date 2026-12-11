import { describe, expect, it } from 'vitest';

import { rendersWholeForCrawlers } from '../src/next/index.ts';

/** Which Next.js versions render a partially prerendered page whole for every crawler they know. */
describe('a partially prerendered page rendered whole for every crawler', () => {
  it.each(['16.2.0', '16.2.12', '16.2.0-canary.40'])('is rendered so by %s', (version) => {
    expect(rendersWholeForCrawlers(version)).toBe(true);
  });

  it.each(['16.3.0-canary.1', '16.3.0', '16.3.6', '16.4.6', '16.5.0', '17.0.0'])(
    'is not by %s, which streams it to those no list names',
    (version) => {
      expect(rendersWholeForCrawlers(version)).toBe(false);
    },
  );

  it.each(['', 'latest', '16.2', '16.2.0nonsense'])('is not by the unreadable %j', (version) => {
    expect(rendersWholeForCrawlers(version)).toBe(false);
  });
});
