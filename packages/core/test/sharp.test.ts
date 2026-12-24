import { describe, expect, it } from 'vitest';

import { sharpReadsAvif } from '../src/next/index.ts';

/** Which releases of `sharp` are handed an AVIF: those with the libheif of GHSA-rgj7-g3m4-5g8c's fix. */
describe('the sharp an AVIF is handed to', () => {
  it.each(['0.35.4', '0.35.4-rc.0', '0.35.6', '0.36.0', '1.0.0'])('is %s', (version) => {
    expect(sharpReadsAvif(version)).toBe(true);
  });

  /** 0.34.5 is what Next.js 16.2 installs, and 0.35.3 what 16.3.0 to 16.3.3 ask for at the least. */
  it.each(['0.35.3', '0.35.4nonsense', '0.34.5', '0.33.0', '', 'latest'])(
    'is not %j',
    (version) => {
      expect(sharpReadsAvif(version)).toBe(false);
    },
  );
});
