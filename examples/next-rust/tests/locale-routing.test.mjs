import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import test from 'node:test';

// Next installs this global at server startup.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const { NextRequest } = await import('next/server.js');
const { unstable_doesMiddlewareMatch } = await import('next/experimental/testing/server.js');
const { config, proxy } = await import('../proxy.ts');
const { POST } = await import('../app/language/[locale]/route.ts');

const origin = 'https://palette.example';
const query = '?color=%23F76A41&label=red%2Borange';

test('only the language entry points run the Proxy', () => {
  for (const url of ['/', '/en']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url }), true, url);
  }
  for (const url of ['/ja', '/language/en', '/api/palette', '/_next/static/chunks/app.js']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url }), false, url);
  }
});

test('home gives the cookie precedence and negotiates weighted browser language lists', () => {
  for (const [cookie, acceptLanguage, status] of [
    ['locale=en', 'ja-JP, en;q=0.5', 200],
    ['locale=ja', 'en', 307],
    ['locale=de', 'fr, ja-JP;q=0.7, en;q=0.5', 307],
    ['', 'ja;q=0.5, en-US;q=0.9', 200],
    ['', 'JA-jp, en', 307],
    ['', 'ja;q=0, fr', 200],
    ['', 'en, ja', 200],
  ]) {
    const response = proxy(
      new NextRequest(origin + '/' + query, {
        headers: { cookie, 'accept-language': acceptLanguage },
      }),
    );
    assert.equal(response.status, status);
    assert.equal(response.headers.has('set-cookie'), false);
    if (status === 307) {
      assert.equal(response.headers.get('location'), origin + '/ja' + query);
      assert.equal(response.headers.get('vary'), 'Cookie, Accept-Language');
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
    } else {
      assert.equal(response.headers.get('x-middleware-next'), '1');
      assert.equal(response.headers.get('cache-control'), 'no-cache');
    }
  }
});

test('the English shortcut saves a choice only on a document navigation', () => {
  for (const [method, headers, saved] of [
    ['GET', { accept: 'text/html' }, true],
    ['HEAD', { accept: 'text/html' }, false],
    ['GET', { accept: 'text/x-component' }, false],
    ['GET', { accept: 'text/html', 'sec-purpose': 'prefetch;prerender' }, false],
  ]) {
    const response = proxy(new NextRequest(origin + '/en' + query, { method, headers }));
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), origin + '/' + query);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.has('set-cookie'), saved);
  }
});

function choose(locale, search, headers) {
  return POST(
    new NextRequest(origin + '/language/' + locale + search, { method: 'POST', headers }),
    {
      params: Promise.resolve({ locale }),
    },
  );
}

test('switching language preserves the shared color with or without client JavaScript', async () => {
  for (const [locale, search, referer, location] of [
    ['en', query, origin + '/ja?color=f00', '/' + query],
    ['ja', '', origin + '/' + query, '/ja' + query],
    ['ja', '', 'https://other.example/?color=f00', '/ja'],
  ]) {
    const response = await choose(locale, search, { origin, referer });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), location);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const cookie = response.headers.get('set-cookie');
    assert.ok(cookie?.startsWith(`locale=${locale};`));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=lax/i);
  }
});

test('unsupported locales and cross-origin form submissions do not set a cookie', async () => {
  for (const [locale, headers, status] of [
    ['fr', { origin }, 404],
    ['en', {}, 403],
    ['ja', { origin: 'https://other.example' }, 403],
    ['ja', { origin, 'sec-fetch-site': 'cross-site' }, 403],
  ]) {
    const response = await choose(locale, '', headers);
    assert.equal(response.status, status);
    assert.equal(response.headers.has('set-cookie'), false);
    assert.equal(response.headers.has('location'), false);
  }
});

test('the language choice follows the public scheme behind a reverse proxy', async () => {
  const request = new NextRequest('http://localhost:3000/language/ja', {
    method: 'POST',
    headers: { origin, 'sec-fetch-site': 'same-origin' },
  });
  const response = await POST(request, { params: Promise.resolve({ locale: 'ja' }) });
  assert.equal(response.status, 303);
  assert.match(response.headers.get('set-cookie'), /Secure/i);
});
