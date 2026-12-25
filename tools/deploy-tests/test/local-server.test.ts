import { afterEach, describe, expect, it, vi } from 'vitest';

import { serverEnvironment } from '../src/local-server.ts';

describe('the environment a server on this machine starts with', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('has, for vinext’s preview, what the application’s build had', () => {
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_a');

    expect(serverEnvironment('vinext', { SUITE: 'suite' })).toMatchObject({
      SUITE: 'suite',
      NEXT_DEPLOYMENT_ID: 'dpl_a',
      NODE_ENV: 'production',
    });
  });

  it.each(['opennext', 'cloudflare'] as const)(
    'leaves them out for %s, which is given them another way',
    (target) => {
      vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_a');
      const environment = serverEnvironment(target, { SUITE: 'suite' });

      expect(environment).not.toHaveProperty('SUITE');
      expect(environment).not.toHaveProperty('NEXT_DEPLOYMENT_ID');
    },
  );
});
