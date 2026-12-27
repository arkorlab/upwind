import { describe, expect, it } from 'vitest';

import { keepsSpelledLocales } from '../src/next/index.ts';

/** Which Next.js versions look an App Router route up with the locale a request spells in its path. */
describe('a locale a request spells in the path of an App Router route', () => {
  it.each(['16.2.0', '16.3.8', '16.4.0', '16.4.6'])('is not kept by %s', (version) => {
    expect(keepsSpelledLocales(version)).toBe(false);
  });

  it.each(['16.5.0-canary.36', '16.5.0', '16.5.3', '17.0.0'])('is kept by %s', (version) => {
    expect(keepsSpelledLocales(version)).toBe(true);
  });

  it.each(['', 'latest', '16.4', '16.4.0nonsense'])('is kept by the unreadable %j', (version) => {
    expect(keepsSpelledLocales(version)).toBe(true);
  });
});
