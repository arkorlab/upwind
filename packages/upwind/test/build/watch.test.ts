import { describe, expect, it, vi } from 'vitest';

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
});
