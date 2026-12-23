import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import test from 'node:test';

// Next installs this global at server startup.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const { NextRequest } = await import('next/server.js');
const { POST } = await import('../app/language/[locale]/route.ts');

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
