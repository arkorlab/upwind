import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { startStack } from '../../../packages/local/src/index.ts';
import { read } from '../../../packages/local/src/reading.ts';

test('the built Worker serves the Rust palette and prerendered localized pages', async () => {
  const stack = await startStack({
    bundleDir: fileURLToPath(new URL('../.arkor/', import.meta.url)),
  });
  const documentHeaders = {
    accept: 'text/html',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };
  // Node's fetch replaces navigation metadata. Send the same headers as a browser.
  const request = (path, headers = {}) =>
    read(new URL(path, stack.url), {
      headers,
      deadlineMs: 30_000,
      headBytes: 4096,
    });
  try {
    const svgResponse = await request('/api/palette?color=%23abc');
    assert.equal(svgResponse.status, 200);
    assert.match(svgResponse.headers['content-type'], /^image\/svg\+xml\b/i);
    assert.equal(svgResponse.headers['x-rust-arch'], 'wasm32');
    const svg = svgResponse.head.toString();
    assert.match(svg, /<svg\b/);
    const labels = [...svg.matchAll(/<text\b[^>]*>(#[\dA-F]{6})<\/text>/g)].map((m) => m[1]);
    assert.equal(labels.length, 5);
    assert.equal(labels[2], '#AABBCC');
    const longColor = await request('/api/palette?color=%23aabbcc');
    assert.equal(longColor.status, 200);
    assert.equal(longColor.sha256, svgResponse.sha256);
    for (const path of ['/api/palette', '/api/palette?color=xyz']) {
      const response = await request(path);
      assert.equal(response.status, 400, path);
    }

    const query = '?color=abc';
    for (const [path, language] of [
      ['/', 'en'],
      ['/ja', 'ja'],
    ]) {
      assert.ok(
        stack.bundle.prerenders.some((entry) => entry.pathname === path),
        path,
      );
      const page = await request(path, { ...documentHeaders, 'accept-language': 'en' });
      assert.equal(page.status, 200, path);
      assert.match(page.head.toString(), new RegExp(`<html\\b[^>]*\\blang="${language}"`));
    }

    const japanese = { ...documentHeaders, 'accept-language': 'ja-JP,ja;q=0.9,en;q=0.8' };
    const redirect = await request('/' + query, japanese);
    assert.equal(redirect.status, 307);
    assert.equal(
      new URL(redirect.headers.location, stack.url).href,
      new URL('/ja' + query, stack.url).href,
    );
    const english = await request('/en' + query, japanese);
    assert.equal(english.status, 308);
    assert.equal(
      new URL(english.headers.location, stack.url).href,
      new URL('/' + query, stack.url).href,
    );
    const cookie = english.headers['set-cookie']?.find((value) => value.startsWith('locale=en;'));
    assert.ok(cookie);
    const chosen = await request('/' + query, { ...japanese, cookie: cookie.split(';')[0] });
    assert.equal(chosen.status, 200);
    assert.match(chosen.head.toString(), /<html\b[^>]*\blang="en"/);
  } finally {
    await stack.dispose();
  }
});
