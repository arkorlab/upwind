import { describe, expect, it } from 'vitest';

import { isBeforeSecurityFloor, securityFloorOf } from '../src/next/index.ts';

/**
 * Which Next.js versions a build and a development run warn of, by name. What
 * `packages/adapter/scripts/floor-judgements.ts` asks is phrased against the floors and moves with
 * them; this names the releases of 2026-12-15's fixes and those before them, and is what says a floor
 * was moved to the right ones.
 */
describe('the security floor', () => {
  const RELEASE = { version: '16.5.2', canary: false };
  const CANARY = { version: '16.6.0-canary.21', canary: true };

  it.each(['16.5.2', '16.5.3', '16.6.0-rc.0', '16.6.0-canary.21', '16.7.0-canary.0', '17.0.0'])(
    'says nothing of %s, which has the fixes',
    (version) => {
      expect(securityFloorOf(version)).toBeUndefined();
      expect(isBeforeSecurityFloor(version)).toBe(false);
    },
  );

  /** 16.4.5 was the floor before, and 16.5.0's later canaries were past the canary floor beside it. */
  it.each([
    '16.5.1',
    '16.5.0',
    '16.5.0-rc.6',
    '16.5.0-canary.77',
    '16.5.0-canary.39',
    '16.4.6',
    '16.4.5',
    '16.2.0',
  ])('holds %s to 16.5.2', (version) => {
    expect(securityFloorOf(version)).toStrictEqual(RELEASE);
    expect(isBeforeSecurityFloor(version)).toBe(true);
  });

  it.each(['16.6.0-canary.20', '16.6.0-canary.0'])(
    'holds %s, numbered past 16.5.2 and built before its fixes, to the first canary with them',
    (version) => {
      expect(securityFloorOf(version)).toStrictEqual(CANARY);
    },
  );

  /**
   * No 15 is inside the range the adapter builds, so it is judged by its number alone: 15.5.31 has
   * the same fixes, and is told of 16.5.2 as 15.5.29, which has not, is.
   */
  it.each(['15.5.31', '15.5.29', '15.0.0'])('judges %s by its number alone', (version) => {
    expect(securityFloorOf(version)).toStrictEqual(RELEASE);
  });

  it.each(['', 'latest', '16.5', '16.5.1nonsense'])(
    'is not asked of the unreadable %j',
    (version) => {
      expect(securityFloorOf(version)).toBeUndefined();
    },
  );
});
