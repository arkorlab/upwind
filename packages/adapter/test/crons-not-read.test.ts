import { afterEach, describe, expect, it, vi } from 'vitest';

import { warnOfCronsNotRead } from '../src/crons-not-read.ts';

/** What a build says of the cron jobs a vercel.json declares beside a file of ours. */

describe('cron jobs no file read declares', () => {
  afterEach(() => vi.restoreAllMocks());

  it('are to be copied for Workers, and called by a scheduler for a native build', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    const config = { file: 'upwind.json', crons: [], cronsNotRead: 2 };

    warnOfCronsNotRead({ file: 'upwind.json', crons: [] }, 'workers');

    expect(warn).not.toHaveBeenCalled();

    warnOfCronsNotRead(config, 'workers');
    warnOfCronsNotRead(config, 'node');

    expect(warn.mock.calls).toStrictEqual([
      [expect.stringMatching(/declares 2 cron jobs,.* Copy them into upwind\.json/u)],
      [expect.stringMatching(/declares 2 cron jobs,.* from a scheduler of yours\.$/u)],
    ]);
  });
});
