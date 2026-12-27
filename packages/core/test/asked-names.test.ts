import { describe, expect, it } from 'vitest';

import { asksForName, escapesSpelledSegment } from '../src/manifest/asked-names.ts';
import { propsPageAt } from '../src/manifest/data-pages.ts';

/**
 * Whether a path asks for a page the build named (`asksForName`), as Next.js's router matches one:
 * what a route writes out itself against the path as it is written, and a parameter's value however
 * it is escaped. The edge answers a request with a page it holds only where the path does, so that no
 * page is had by a path that a rule of `next.config`, or a middleware that compares paths, takes for
 * another.
 */

/** What the routes of the build write out themselves that an encoder of a value would escape. */
const SPELLED = ['@team', "it's"];

describe('whether a path asks for a page', () => {
  it.each([
    ['a character a URL escapes', '/caf%C3%A9', '/café'],
    ['the same in small letters of hex', '/caf%c3%a9', '/café'],
    ['a space', '/a%20b', '/a b'],
    ['a value encodeURIComponent escaped', '/tags/c%2B%2B', '/tags/c++'],
    ['a value the strictest encoder escaped', '/tags/%28a%29', '/tags/(a)'],
    ['a value that holds a slash', '/docs/a%2fb', '/docs/a%2Fb'],
    ['a value behind a segment its route writes out', '/@team/a%40b', '/@team/a@b'],
    ['a page of its own whose name holds a delimiter', '/a%23b', '/a#b'],
  ])('is so by %s', (_, path, name) => {
    expect(asksForName(path, name, SPELLED)).toBe(true);
  });

  it.each([
    ['a letter escaped', '/%64ashboard', '/dashboard'],
    ['a digit escaped', '/docs/%31', '/docs/1'],
    ['a dot escaped', '/robots%2Etxt', '/robots.txt'],
    ['a mark no encoder escapes', '/a%2Db', '/a-b'],
    ['a slash of the page’s own escaped', '/docs%2Fa', '/docs/a'],
    ['a slash escaped at its end', '/docs%2F', '/docs/'],
    ['a segment its route writes out, escaped', '/%40team/one', '/@team/one'],
    ['the same, in hex an encoder writes', '/it%27s', "/it's"],
    ['a value that holds an escape of its own', '/docs/a%252Fb', '/docs/a%2Fb'],
  ])('is not by %s', (_, path, name) => {
    expect(asksForName(path, name, SPELLED)).toBe(false);
  });

  /**
   * A folder named `a%2Fb` has the name of a member whose value is `a/b`: which of the two a path
   * asks for is the Function's to say.
   */
  it('is not where a route writes out what a value that holds a slash is named', () => {
    expect(asksForName('/docs/a%2Fb', '/docs/a%2Fb', ['a%2Fb'])).toBe(true);
    expect(asksForName('/docs/a%2fb', '/docs/a%2Fb', ['a%2Fb'])).toBe(false);
    expect(asksForName('/docs/a%252Fb', '/docs/a%2Fb', ['a%2Fb'])).toBe(false);
  });

  /** A build that writes out nothing an encoder escapes tells no value from a name of its own. */
  it('takes an encoder’s escape for a value’s where the build says nothing of the segment', () => {
    expect(asksForName('/%40team/one', '/@team/one', [])).toBe(true);
    expect(escapesSpelledSegment([], '/%40team/one')).toBe(false);
  });

  it('finds a segment the routes write out that a path escapes, and no other', () => {
    expect(escapesSpelledSegment(SPELLED, '/%40team/one')).toBe(true);
    expect(escapesSpelledSegment(SPELLED, '/docs/%40TEAM')).toBe(false);
    expect(escapesSpelledSegment(SPELLED, '/docs/%40team')).toBe(true);
    expect(escapesSpelledSegment(SPELLED, '/@team/%E3%81%82')).toBe(false);
    expect(escapesSpelledSegment(SPELLED, '/@team/%E3')).toBe(false);
    expect(escapesSpelledSegment(undefined, '/%40team/one')).toBe(false);
  });
});

describe('the page whose props a path asks for', () => {
  const manifest = { pagesDataPrefix: '/_next/data/b', spelledSegments: SPELLED };

  it('is the page behind the build’s id, a value in it escaped or not', () => {
    expect(propsPageAt(manifest, '/_next/data/b/tags/c%2B%2B.json')).toBe('/tags/c++');
    expect(propsPageAt(manifest, '/_next/data/b/@team/one.json')).toBe('/@team/one');
    expect(propsPageAt(manifest, '/_next/data/b/docs/a%2Fb.json')).toBe('/docs/a%2Fb');
  });

  it('is none where the path escapes what the page’s route writes out', () => {
    expect(propsPageAt(manifest, '/_next/data/b/%40team/one.json')).toBeUndefined();
    expect(propsPageAt(manifest, '/_next/data/b/it%27s.json')).toBeUndefined();
  });

  it('is none of a build that has none, nor at any other path', () => {
    expect(propsPageAt({ spelledSegments: SPELLED }, '/_next/data/b/a.json')).toBeUndefined();
    expect(propsPageAt(manifest, '/_next/data/c/a.json')).toBeUndefined();
    expect(propsPageAt(manifest, '/a')).toBeUndefined();
  });
});
