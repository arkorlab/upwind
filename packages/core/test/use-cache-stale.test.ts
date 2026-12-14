import { describe, expect, it } from 'vitest';

import { revalidatesStaleUseCacheBehind } from '../src/next/index.ts';

/** Which Next.js versions serve a stale `use cache` entry at once and revalidate it behind. */
describe('a stale use cache entry revalidated behind the response', () => {
  it.each(['16.4.0', '16.4.6', '16.5.0-canary.1', '16.5.0', '16.5.1', '17.0.0'])(
    'is by %s',
    (version) => {
      expect(revalidatesStaleUseCacheBehind(version)).toBe(true);
    },
  );

  it.each(['16.2.0', '16.2.12', '16.3.0', '16.3.6', '16.4.0-canary.40'])(
    'is not by %s, whose wrapper revalidates it in front or each read on its own',
    (version) => {
      expect(revalidatesStaleUseCacheBehind(version)).toBe(false);
    },
  );

  it.each(['', 'latest', '16.4', '16.4.0nonsense'])(
    'is taken to be by the unreadable %j, as a later version',
    (version) => {
      expect(revalidatesStaleUseCacheBehind(version)).toBe(true);
    },
  );
});
