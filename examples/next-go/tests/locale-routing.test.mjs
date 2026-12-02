import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import test from 'node:test';

// Next installs this global at server startup.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const { NextRequest } = await import('next/server.js');
const { unstable_doesMiddlewareMatch } = await import('next/experimental/testing/server.js');
const { config, proxy } = await import('../proxy.ts');
const { POST } = await import('../app/language/[locale]/route.ts');

test('the compiled Next proxy matcher covers the locale entry URLs only', () => {
  const headers = { 'accept-language': 'ja-JP' };
  const cookies = { locale: 'ja' };
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/en' }), true);
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/' }), false);
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/', headers }), true);
  assert.equal(unstable_doesMiddlewareMatch({ config, url: '/', cookies }), true);
  for (const url of ['/ja', '/en/unknown', '/api/identicon', '/_next/static/chunks/app.js']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url, headers, cookies }), false, url);
  }
  assert.equal(
    unstable_doesMiddlewareMatch({ config, url: '/', headers, cookies: { locale: 'en' } }),
    false,
  );
});

test('only an English document navigation saves a choice on the /en redirect', () => {
  for (const [method, headers, saved] of [
    ['GET', { accept: 'text/html' }, true],
    ['HEAD', { accept: 'text/html' }, false],
    ['GET', { accept: 'text/x-component' }, false],
    ['GET', { accept: 'text/html', 'sec-purpose': 'PreFetch;prerender' }, false],
    ['GET', { accept: 'text/html', purpose: 'PREFETCH' }, false],
    ['GET', { accept: 'text/html', 'x-moz': 'Prefetch' }, false],
  ]) {
    const response = proxy(new NextRequest('https://demo.example/en', { method, headers }));
    assert.equal(response.status, 308);
    assert.equal(response.headers.has('set-cookie'), saved);
  }
});

function choose(url, headers) {
  return POST(new NextRequest(url, { method: 'POST', headers }), {
    params: Promise.resolve({ locale: 'ja' }),
  });
}

test('a same-origin form saves the locale on HTTPS, local HTTP and Arkor', async () => {
  for (const [url, origin, routing] of [
    ['https://demo.example', 'https://demo.example', {}],
    ['http://localhost:3000', 'http://127.0.0.1:3000', { host: '127.0.0.1:3000' }],
    ['http://localhost:3000', 'https://demo.example', { 'sec-fetch-site': 'same-origin' }],
  ]) {
    const response = await choose(url + '/language/ja', {
      ...routing,
      origin,
      referer: origin + '/?seed=one',
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/ja?seed=one');
    assert.match(response.headers.get('set-cookie'), /locale=ja/);
  }
});

test('an unverified language form cannot save a preference', async () => {
  for (const headers of [
    {},
    { origin: 'null' },
    { origin: 'https://other.example' },
    { origin: 'http://demo.example' },
    { origin: 'https://demo.example:8443' },
    { origin: 'null', 'sec-fetch-site': 'same-origin' },
    { origin: 'data:text/plain,test', 'sec-fetch-site': 'same-origin' },
    { origin: 'https://demo.example/abc', 'sec-fetch-site': 'same-origin' },
    { origin: 'https://demo.example', 'sec-fetch-site': 'cross-site' },
    { origin: 'https://demo.example', 'sec-fetch-site': 'same-site' },
    {
      origin: 'https://other.example',
      'x-forwarded-host': 'other.example',
      'x-forwarded-proto': 'https',
    },
  ]) {
    const response = await choose('https://demo.example/language/ja', headers);
    assert.equal(response.status, 403);
    assert.equal(response.headers.has('set-cookie'), false);
    assert.equal(response.headers.has('location'), false);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});
