import { afterEach, expect, test, vi } from 'vitest';

import { serverEnvironment } from '../src/local-server.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

test("vinext's preview starts with what the application's build had", () => {
  vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_a');
  expect(serverEnvironment('vinext', { SUITE: 'suite' })).toMatchObject({
    SUITE: 'suite',
    NEXT_DEPLOYMENT_ID: 'dpl_a',
    NODE_ENV: 'production',
  });
});

test('a server that takes its variables another way is not given them as its own', () => {
  vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_a');
  for (const target of ['opennext', 'cloudflare'] as const) {
    const environment = serverEnvironment(target, { SUITE: 'suite' });
    expect(environment).not.toHaveProperty('SUITE');
    expect(environment).not.toHaveProperty('NEXT_DEPLOYMENT_ID');
  }
});
