import { describe, expect, it, vi } from 'vitest';

import { limitsOf, refuseCpuLimit, reportCpuLimit } from '../src/cpu-limit.ts';

describe('a project’s CPU limit', () => {
  it('goes into the bundle as limits.cpuMs where the configuration names one', () => {
    expect(limitsOf({ file: 'upwind.json', crons: [], cpuMs: 300_000 })).toStrictEqual({
      limits: { cpuMs: 300_000 },
    });
  });

  it('leaves the bundle without limits where the configuration names none', () => {
    expect(limitsOf({ file: 'upwind.json', crons: [] })).toStrictEqual({});
    expect(limitsOf({ file: undefined, crons: [] })).toStrictEqual({});
  });

  it('is said once the bundle is written, with the file it came from', () => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    try {
      reportCpuLimit({ limits: { cpuMs: 120_000 } }, 'upwind.config.ts');
      reportCpuLimit({});

      expect(log.mock.calls).toStrictEqual([
        [
          '@stayingupwind/adapter: upwind.config.ts functions.cpuMs: each invocation of the app Functions may use up to 120000 ms of CPU time',
        ],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it('fails a build for the Node.js target, which has no such limit', () => {
    expect(() => {
      refuseCpuLimit({ file: 'upwind.json', cpuMs: 300_000 });
    }).toThrow(
      '@stayingupwind/adapter: upwind.json functions.cpuMs sets a Cloudflare CPU limit, which a native Node deployment has none of',
    );
    expect(() => {
      refuseCpuLimit({ file: 'upwind.json' });
    }).not.toThrow();
  });
});
