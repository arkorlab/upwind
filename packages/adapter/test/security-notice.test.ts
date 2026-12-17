import { describe, expect, it } from 'vitest';

import { securityNotice } from '../src/security-notice.ts';

const RELEASE_NOTES = 'https://nextjs.org/blog/december-2026-security-release';

describe('what a build says of a Next.js without the newest security fixes', () => {
  it.each(['16.5.1', '16.5.0', '16.4.6'])('names the release %s is older than', (version) => {
    const notice = securityNotice(version, false);

    expect(notice).toContain(`Next.js ${version} is older than 16.5.2, the first release`);
    expect(notice).toContain('travel into the Function');
    expect(notice).toContain(RELEASE_NOTES);
  });

  it('names the first canary with the fixes to a canary numbered past the release', () => {
    expect(securityNotice('16.6.0-canary.20', false)).toContain(
      'is older than 16.6.0-canary.21, the first canary',
    );
  });

  it('tells a static export of the client it carries, and of no Function', () => {
    const notice = securityNotice('16.5.1', true);

    expect(notice).toContain('the client code in this export');
    expect(notice).not.toContain('Function');
    expect(notice).toContain(RELEASE_NOTES);
  });

  it.each(['16.5.2', '16.6.0-canary.21'])('says nothing of %s', (version) => {
    expect(securityNotice(version, false)).toBeUndefined();
    expect(securityNotice(version, true)).toBeUndefined();
  });
});
