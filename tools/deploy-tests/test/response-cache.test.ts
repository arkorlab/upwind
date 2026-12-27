import { describe, expect, it } from 'vitest';

import { immutablePrerender } from '../src/response-cache.ts';

describe('immutable response cache eligibility', () => {
  const sha = '975316f40fa35190800c810527eeeeba42f09310';
  const testPath = 'test/e2e/prerendered-http-status-codes/index.test.ts';

  it('requires the reviewed upstream revision and exact application', () => {
    expect(immutablePrerender(sha, `deploy:22/64:e2e:${testPath}`)).toBe(true);
    expect(immutablePrerender('another', testPath)).toBe(false);
    expect(immutablePrerender(sha, undefined)).toBe(false);
    expect(immutablePrerender(sha, `${testPath}.other`)).toBe(false);
    expect(immutablePrerender(sha, 'test/e2e/app-dir/use-cache/use-cache.test.ts')).toBe(false);
  });
});
