import { describe, expect, it } from 'vitest';

import { parseCreateRequest } from '../src/args.ts';

describe('parseCreateRequest', () => {
  it('reports telemetry unless the run says not to', () => {
    expect(parseCreateRequest(['app']).telemetry).toBe(true);
    expect(parseCreateRequest(['app', '--no-telemetry']).telemetry).toBe(false);
  });
});
