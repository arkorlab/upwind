import { describe, expect, it } from 'vitest';

import { type DocumentLoad, documentLoadOf } from '../src/request/document-load.ts';
import { NAVIGATION_REQUEST_HEADERS } from '../src/request/index.ts';

/**
 * What a request loads, as far as its headers say: a document a browser runs the scripts of, no
 * document at all, or nothing that tells them apart.
 */

const NAVIGATION = { accept: 'text/html', ...NAVIGATION_REQUEST_HEADERS };

const LOADS: readonly [string, Readonly<Record<string, string>>, DocumentLoad][] = [
  ['a navigation', NAVIGATION, 'document'],
  ['a page in a frame', { ...NAVIGATION, 'sec-fetch-dest': 'iframe' }, 'document'],
  ['a speculative load of a page', { ...NAVIGATION, 'sec-purpose': 'prefetch' }, 'document'],
  // Said by Firefox of a page a speculation rule prefetches, and adopted as the navigation.
  [
    'a prefetch that names itself a resource',
    { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'no-cors', 'sec-purpose': 'prefetch' },
    'document',
  ],
  ['a browser too old to say what it loads', { accept: 'text/html,*/*;q=0.8' }, 'document'],
  ['a client that takes anything', { accept: '*/*' }, 'either'],
  ['a client that says nothing of itself', {}, 'either'],
  ['a client that takes no HTML', { accept: 'application/json' }, 'none'],
  ['a payload of the router', { ...NAVIGATION, rsc: '1' }, 'none'],
  ['props of the Pages Router', { accept: 'text/html', 'x-nextjs-data': '1' }, 'none'],
  ['an action', { accept: 'text/html', 'next-action': 'a1' }, 'none'],
  ["a script's own request", { accept: '*/*', 'sec-fetch-dest': 'empty' }, 'none'],
  ['a script', { accept: '*/*', 'sec-fetch-dest': 'script' }, 'none'],
  ['an image', { accept: 'image/avif', 'sec-fetch-dest': 'image' }, 'none'],
];

describe('what a request loads', () => {
  it.each(LOADS)('is told of %s', (_what, headers, load) => {
    expect(documentLoadOf(new Headers(headers))).toBe(load);
  });
});
