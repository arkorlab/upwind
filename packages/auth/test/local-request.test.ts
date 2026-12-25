import { UPWIND_AUTH_LOCAL_HOST_ENV } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isLocalRequest } from '../src/local-request.ts';

function claiming(host: string, forwarded?: string): Headers {
  return new Headers({ host, ...(forwarded !== undefined && { 'x-forwarded-host': forwarded }) });
}

describe('the names a request may claim', () => {
  beforeEach(() => {
    vi.stubEnv(UPWIND_AUTH_LOCAL_HOST_ENV, undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    'localhost',
    'localhost:3000',
    'LocalHost.:3000',
    'shop.localhost:3000',
    '127.0.0.1:3000',
    '127.12.3.4',
    '[::1]:3000',
    '[0:0:0:0:0:0:0:1]:3000',
    '[::ffff:127.0.0.1]:3000',
  ])('are this machine’s own: %s', (host) => {
    expect(isLocalRequest(claiming(host))).toBe(true);
    expect(isLocalRequest(claiming('localhost:3000', host))).toBe(true);
  });

  it.each([
    'evil.test:3000',
    'localhost.evil.test',
    'notlocalhost',
    '127.0.0.1.evil.test',
    '192.168.1.5:3000',
    '0.0.0.0:3000',
    '[::]:3000',
    '[fe80::1]:3000',
    '[::ffff:192.168.1.5]',
    'evil.test/localhost',
    'not a host',
    '',
  ])('are not where another could point them here: %j', (host) => {
    expect(isLocalRequest(claiming(host))).toBe(false);
  });

  it('are each this machine’s own, whatever a proxy put beside the others', () => {
    expect(isLocalRequest(claiming('localhost:3000', 'localhost:3000, evil.test'))).toBe(false);
    expect(isLocalRequest(claiming('localhost:3000', 'evil.test, localhost:3000'))).toBe(false);
    expect(isLocalRequest(claiming('evil.test', 'localhost:3000'))).toBe(false);
    expect(isLocalRequest(claiming('localhost:3000', 'localhost:3000, 127.0.0.1'))).toBe(true);
    // A header a proxy left empty claims nothing.
    expect(isLocalRequest(claiming('localhost:3000', ' , '))).toBe(true);
  });

  it('include the one the listener was asked for, as a browser writes it', () => {
    vi.stubEnv(UPWIND_AUTH_LOCAL_HOST_ENV, 'Bücher.Example.');

    expect(isLocalRequest(claiming('xn--bcher-kva.example:3000'))).toBe(true);
    expect(isLocalRequest(claiming('example:3000'))).toBe(false);
    expect(isLocalRequest(new Headers())).toBe(false);
  });

  it('do not include one that is no name', () => {
    vi.stubEnv(UPWIND_AUTH_LOCAL_HOST_ENV, 'not a host');

    expect(isLocalRequest(claiming('not a host'))).toBe(false);
  });
});
