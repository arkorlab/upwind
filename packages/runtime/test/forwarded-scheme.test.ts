import { ORIGINAL_URL_HEADER } from '@stayingupwind/core/paas';
import { sanitizePassthroughHeaders } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import { initUrlOf } from '../src/incoming.ts';
import { publicUrl } from '../src/request-context.ts';

/**
 * The URL an application builds its own from — an absolute link, a redirect, what a library reads
 * off the request's context — is under the scheme the visitor came over, as the edge says it
 * (`x-forwarded-proto`): under HTTPS, a visitor on plain HTTP was told to be where they were not,
 * and a check that sends them on to HTTPS never held.
 */

const HOST = 'app.test';

function forwarded(clientScheme: 'http' | 'https', headers: Record<string, string> = {}): Request {
  const sent = sanitizePassthroughHeaders(new Headers(), {
    previewDomain: 'test',
    previewHost: HOST,
    clientIp: undefined,
    clientScheme,
  });
  for (const [name, value] of Object.entries(headers)) {
    sent.set(name, value);
  }
  return new Request(`${clientScheme}://${HOST}/shop?page=2`, { headers: sent });
}

describe('the URL a request is told to have come under', () => {
  it.each(['http', 'https'] as const)('is under the scheme the visitor used: %s', (scheme) => {
    const request = forwarded(scheme);
    const url = `${scheme}://${HOST}/shop?page=2`;

    expect(publicUrl(request)).toBe(url);
    expect(initUrlOf(request)).toBe(url);
  });

  it.each(['http', 'https'] as const)(
    'is so where a middleware rewrote the request at the edge: %s',
    (scheme) => {
      const asked = `${scheme}://${HOST}/asked`;

      expect(initUrlOf(forwarded(scheme, { [ORIGINAL_URL_HEADER]: asked }))).toBe(asked);
    },
  );
});
