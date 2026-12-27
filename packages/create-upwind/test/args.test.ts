import { describe, expect, it } from 'vitest';

import { flagsOf, parseCreateRequest } from '../src/args.ts';

describe('parseCreateRequest', () => {
  it('reports telemetry unless the run says not to', () => {
    expect(parseCreateRequest(['app']).telemetry).toBe(true);
    expect(parseCreateRequest(['app', '--no-telemetry']).telemetry).toBe(false);
  });

  it('reports a cluster of short flags as each of them, and counts what it does not define', () => {
    expect(flagsOf(['-hv', 'app', '--no-git'])).toStrictEqual({
      known: ['--no-git', '-h', '-v'],
      unknown: 0,
    });
    expect(flagsOf(['-vx', '--acme-token=secret', '--', '--help'])).toStrictEqual({
      known: ['-v'],
      unknown: 2,
    });
  });
});
