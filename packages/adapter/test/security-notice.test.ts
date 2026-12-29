import { describe, expect, it } from 'vitest';

import { securityNotice } from '../src/security-notice.ts';

const RELEASE_NOTES = 'https://nextjs.org/blog/december-2026-security-release';

describe('what a build says of a Next.js without the newest security fixes', () => {
  it.each(['16.5.1', '16.5.0', '16.4.6'])('names the release %s is older than', (version) => {
    const notice = securityNotice(version, false, 'cloudflare');

    expect(notice).toContain(`Next.js ${version} is older than 16.5.2, the first release`);
    expect(notice).toContain('travel into the Function');
    expect(notice).toContain(RELEASE_NOTES);
  });

  it('names the first canary with the fixes to a canary numbered past the release', () => {
    expect(securityNotice('16.6.0-canary.20', false, 'cloudflare')).toContain(
      'is older than 16.6.0-canary.21, the first canary',
    );
  });

  it('names where a Node build put the code, and no Function', () => {
    const notice = securityNotice('16.5.1', false, 'node');

    expect(notice).toContain('travel into .arkor/node');
    expect(notice).not.toContain('Function');
    expect(notice).toContain(RELEASE_NOTES);
  });

  it.each(['cloudflare', 'node'] as const)(
    'tells a static export for %s of the client it carries, and of no server',
    (target) => {
      const notice = securityNotice('16.5.1', true, target);

      expect(notice).toContain('the client code in this export');
      expect(notice).not.toMatch(/Function|\.arkor/u);
      expect(notice).toContain(RELEASE_NOTES);
    },
  );

  it.each(['16.5.2', '16.6.0-canary.21'])('says nothing of %s', (version) => {
    expect(securityNotice(version, false, 'cloudflare')).toBeUndefined();
    expect(securityNotice(version, true, 'cloudflare')).toBeUndefined();
  });
});
