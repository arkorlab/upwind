import { existsSync } from 'node:fs';
import path from 'node:path';

import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';
import { describe, expect, it, vi } from 'vitest';

import { BuildUsage } from '../../src/build/usage.ts';
import { BuildWatch } from '../../src/build/watch.ts';

vi.mock(import('../../src/build/report.ts'), () => {
  return {
    reportOf: () => {
      throw new Error('EACCES: permission denied');
    },
  };
});

describe('the watch over a build', () => {
  it('has a build that went well end well, whatever cannot be said of it', () => {
    const ended = new BuildWatch().end({ exitCode: 0, signalCode: null });

    expect(ended).toStrictEqual({
      exitCode: 0,
      report: { durationMs: expect.any(Number) as number, phases: [] },
    });
  });

  it('leaves no notes behind, where what the build used cannot be read', () => {
    vi.spyOn(BuildUsage.prototype, 'stop').mockImplementation(() => {
      throw new Error('EMFILE: too many open files');
    });
    const watch = new BuildWatch();
    const directory = path.dirname(watch.env[UPWIND_BUILD_NOTES_ENV] ?? '');
    const there = existsSync(directory);
    watch.end({ exitCode: 0, signalCode: null });

    expect([there, existsSync(directory)]).toStrictEqual([true, false]);
  });
});
