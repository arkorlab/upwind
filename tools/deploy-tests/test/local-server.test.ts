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

  it.each(['vinext', 'next'] as const)('says to %s that no Next.js adapter is in use', (target) => {
    // Or four fixtures name a stub of one in the configuration it reads.
    vi.stubEnv('NEXT_ENABLE_ADAPTER', '1');

    expect(serverEnvironment(target, {})).toMatchObject({ NEXT_ENABLE_ADAPTER: '0' });
  });

  it.each(['vinext', 'next'] as const)(
    'gives %s, which reads the configuration again, the VERCEL its build had',
    (target) => {
      expect(serverEnvironment(target, {})).not.toHaveProperty('VERCEL');

      // Or `next start` reads the cache handler that keeps nothing in `non-ascii-cache-item-name`.
      vi.stubEnv('VERCEL', '1');

      expect(serverEnvironment(target, {})).toMatchObject({ VERCEL: '1' });
    },
  );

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
