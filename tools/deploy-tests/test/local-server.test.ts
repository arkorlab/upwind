import { afterEach, describe, expect, it, vi } from 'vitest';

import { previewPortCollision, serverEnvironment } from '../src/local-server.ts';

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

describe('local preview bind diagnostics', () => {
  const args = ['preview', '--port', '42065', '--inspector-port', '41001'];

  it('matches Wrangler or Vite only for this preview’s assigned ports', () => {
    expect(previewPortCollision('Address already in use (127.0.0.1:42065).', args)).toBe(true);
    expect(previewPortCollision('Address already in use (127.0.0.1:41001).', args)).toBe(true);
    expect(previewPortCollision('Port 42065 is already in use', args)).toBe(true);
    expect(previewPortCollision('Address already in use (127.0.0.1:4206).', args)).toBe(false);
    expect(previewPortCollision('Port 42066 is already in use', args)).toBe(false);
    expect(previewPortCollision('Unexpected error starting Worker', args)).toBe(false);
  });
});
