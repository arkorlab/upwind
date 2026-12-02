import assert from 'node:assert/strict';
import test from 'node:test';

import { preferredLocale } from '../lib/locale.ts';

test('an explicit choice overrides the browser preference', () => {
  assert.equal(preferredLocale('en', 'ja-JP'), 'en');
  assert.equal(preferredLocale('ja', 'en'), 'ja');
  assert.equal(preferredLocale('fr', 'ja'), 'ja');
});

test('negotiation considers base languages and quality, preserving order for ties', () => {
  for (const [header, locale] of [
    ['fr, ja-JP;q=0.8, en;q=0.5', 'ja'],
    ['ja;q=0.2, en-US;q=0.9', 'en'],
    ['JA-jp, en', 'ja'],
    ['en, ja', 'en'],
    ['ja;q=0, fr', 'en'],
    ['ja;q=invalid, en', 'en'],
    ['*', 'en'],
    [null, 'en'],
  ]) {
    assert.equal(preferredLocale(undefined, header), locale);
  }
});
