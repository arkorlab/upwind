import { mergeMiddlewareResponseHeaders, PROXIED_ANSWER_HEADER } from '@stayingupwind/core/paas';
import { type ForwardingContext, HOP_BY_HOP_HEADERS } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import { layConfiguredOver } from '../src/handlers/configured-headers.ts';
import {
  mergeScopedMiddlewareHeaders,
  scopedMiddlewareHeaders,
} from '../src/handlers/responses.ts';

const SCOPE: ForwardingContext = {
  previewDomain: 'example.test',
  previewHost: 'customer.example.test',
  clientIp: undefined,
};
const BASE_COOKIE = 'base=1; Path=/';

describe('middleware Connection options', () => {
  it.each(HOP_BY_HOP_HEADERS)(
    'drops fixed middleware transport field %s without Connection',
    (name) => {
      const target = new Headers({ 'x-visible': 'base', 'set-cookie': BASE_COOKIE });
      const added = new Headers({ [name]: 'middleware hop', 'x-visible': 'middleware' });
      added.append('set-cookie', 'one=1; Domain=.example.test; Path=/');
      const original = [...added];

      mergeScopedMiddlewareHeaders(target, added, SCOPE);

      expect(target.get(name)).toBeNull();
      expect(target.get('x-visible')).toBe('middleware');
      expect(target.getSetCookie()).toStrictEqual([BASE_COOKIE, 'one=1; Path=/']);
      expect([...added]).toStrictEqual(original);
    },
  );

  it('drop only nominated additions, preserving the base response and original headers', () => {
    const target = new Headers({ 'x-internal': 'base', 'set-cookie': BASE_COOKIE });
    const added = new Headers({
      connection: 'X-Internal, , not a name, close',
      'x-internal': 'middleware hop',
      'x-also': 'another hop',
      'x-visible': 'middleware',
    });
    added.append('connection', 'X-Also');
    added.append('set-cookie', 'one=1; Domain=.example.test; Path=/');
    added.append('set-cookie', 'two=2; Path=/other');
    const original = [...added];

    mergeScopedMiddlewareHeaders(target, added, SCOPE);

    expect({
      internal: target.get('x-internal'),
      also: target.get('x-also'),
      connection: target.get('connection'),
      visible: target.get('x-visible'),
      cookies: target.getSetCookie(),
    }).toStrictEqual({
      internal: 'base',
      also: null,
      connection: null,
      visible: 'middleware',
      cookies: [BASE_COOKIE, 'one=1; Path=/', 'two=2; Path=/other'],
    });
    expect([...added]).toStrictEqual(original);
  });

  it('drop nominated middleware cookies without deleting the base cookie', () => {
    const target = new Headers({ 'set-cookie': BASE_COOKIE });
    const added = new Headers({ connection: 'Set-Cookie', 'x-visible': 'allowed' });
    added.append('set-cookie', 'hop=1; Path=/');

    mergeScopedMiddlewareHeaders(target, added, SCOPE);

    expect(target.getSetCookie()).toStrictEqual([BASE_COOKIE]);
    expect(target.get('x-visible')).toBe('allowed');
    expect(target.has('connection')).toBe(false);
  });

  it('leave ordinary additions and cookie appends intact without Connection', () => {
    const target = new Headers({ 'x-internal': 'base', 'set-cookie': BASE_COOKIE });
    const added = new Headers({ 'x-internal': 'ordinary' });
    added.append('set-cookie', 'one=1; Domain=.example.test; Path=/');
    added.append('set-cookie', 'two=2; Path=/other');

    mergeScopedMiddlewareHeaders(target, added, SCOPE);

    expect(target.get('x-internal')).toBe('ordinary');
    expect(target.getSetCookie()).toStrictEqual([
      BASE_COOKIE,
      'one=1; Path=/',
      'two=2; Path=/other',
    ]);
  });
});

/**
 * Next.js's router sets the `Link` it collected — a middleware's, a `next.config` rule's — before
 * the page renders, and the page appends its own preloads after it (`router-server.ts`,
 * `app-page-runtime.ts`): both go out, routing's first (`proxy-link-header-cache-revalidation`).
 */
describe('a Link routing set, on an answer with preloads of its own', () => {
  const PRELOAD = '</_next/static/media/font.woff2>; rel=preload; as="font"; crossorigin=""';
  const ALTERNATE =
    '</ru>; rel="alternate"; hreflang="ru", </>; rel="alternate"; hreflang="x-default"';

  it('puts the middleware’s ahead of the answer’s, and its other fields over the answer’s', () => {
    const target = new Headers({ link: PRELOAD, 'x-visible': 'base' });

    mergeScopedMiddlewareHeaders(
      target,
      new Headers({ link: ALTERNATE, 'x-visible': 'middleware' }),
      SCOPE,
    );

    expect([target.get('link'), target.get('x-visible')]).toStrictEqual([
      `${ALTERNATE}, ${PRELOAD}`,
      'middleware',
    ]);
  });

  it('puts a rule the Function left to the edge ahead of the answer’s, as the runtime lays one', () => {
    const answer = new Response('<html></html>', {
      headers: { link: PRELOAD, 'x-visible': 'base' },
    });
    const headers = new Headers(answer.headers);

    layConfiguredOver(
      headers,
      { headers: { link: ALTERNATE, 'x-visible': 'configured' }, conditioned: false },
      answer,
      { forwarding: SCOPE, request: { method: 'GET' } },
    );

    expect([headers.get('link'), headers.get('x-visible')]).toStrictEqual([
      `${ALTERNATE}, ${PRELOAD}`,
      'configured',
    ]);
  });

  /**
   * Another origin's answer, proxied for an external rewrite (`PROXIED_ANSWER_HEADER`), has no
   * preloads of a page's own: a rule's `Link` is set over its own, as the runtime sets one.
   */
  it('sets a rule the Function left to the edge over a proxied answer’s, as every other field', () => {
    const answer = new Response('feed', {
      headers: { link: PRELOAD, 'x-visible': 'base', [PROXIED_ANSWER_HEADER]: '1' },
    });
    const headers = new Headers(answer.headers);

    layConfiguredOver(
      headers,
      { headers: { link: ALTERNATE, 'x-visible': 'configured' }, conditioned: false },
      answer,
      { forwarding: SCOPE, request: { method: 'GET' } },
    );

    expect([headers.get('link'), headers.get('x-visible')]).toStrictEqual([
      ALTERNATE,
      'configured',
    ]);
  });

  it('sets the middleware’s over the answer’s where it is told to', () => {
    const target = new Headers({ link: PRELOAD });

    mergeMiddlewareResponseHeaders(
      target,
      scopedMiddlewareHeaders(new Headers({ link: ALTERNATE }), SCOPE),
      'over',
    );

    expect(target.get('link')).toBe(ALTERNATE);
  });
});
