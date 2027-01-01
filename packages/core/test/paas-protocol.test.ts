import { describe, expect, it } from 'vitest';

import {
  CACHE_ROUTE_ESCAPED_HEADER,
  CACHE_ROUTE_HEADER,
  INVALIDATED_REVISION_HEADER,
  INVALIDATED_TAGS_HEADER,
  invalidatedTagsMatcher,
  invalidatedTagsValue,
  parsePublishedRoutes,
  pathFromHeader,
  pathFromHeaders,
  pathHeaders,
  pathHeaderValue,
  PLATFORM_REQUEST_HEADERS,
  PUBLISHED_ROUTES_HEADER,
  publishedRoutesValue,
  RESUME_PRERENDER_ESCAPED_HEADER,
  RESUME_PRERENDER_HEADER,
  WINDOWED_REVISION_HEADER,
  WINDOWED_TAGS_HEADER,
} from '../src/paas/protocol.ts';
import { PLATFORM_HEADER_PREFIX } from '../src/request/constants.ts';
import { createId } from '../src/util/id.ts';

/**
 * Next.js names a prerender by the characters its path reads as, and a header value is bytes: a
 * Japanese slug named in `x-arkor-prerender` as it is threw in `Headers` before the request left.
 */
describe('a path-like name in a header', () => {
  it.each(['/en/[orgSlug]', '/docs/_next/data/b/gssp.json'])(
    'goes as it is when it is plain visible ASCII: %s',
    (name) => {
      expect(pathHeaderValue(name)).toBe(name);
    },
  );

  it.each(['/記事', '/sticks & stones', '/100%25', '/%E8%A8', '/😀/x', ' /padded '])(
    'comes back whole, and fits in a header: %s',
    (name) => {
      const headers = new Headers();

      headers.set('x-name', pathHeaderValue(name));

      expect(pathFromHeader(headers.get('x-name'))).toBe(name);
    },
  );

  it('reads no header as no name, and an escape that is not one as it came', () => {
    expect(pathFromHeader(null)).toBeUndefined();
    expect(pathFromHeader('/%E8%A8')).toBe('/%E8%A8');
  });
});

/**
 * The edge and an application's Worker are deployed apart, and a Worker built before the escape
 * reads the plain header as it comes. A name a header can carry as it is still goes there so, the
 * escaped one beside it for a Worker that reads that; one no header can carry as it is goes
 * escaped alone, as nothing reached an older Worker for it before.
 */
describe('the two headers that name a path', () => {
  const PLAIN = 'x-name';
  const ESCAPED = 'x-name-escaped';

  function sent(name: string): Headers {
    return new Headers(pathHeaders(PLAIN, ESCAPED, name));
  }

  it.each(['/en/[orgSlug]', '/sticks & stones', '/café', '/100%25'])(
    'carry a name a header can hold as it is in the plain one too: %s',
    (name) => {
      const headers = sent(name);

      expect(headers.get(PLAIN)).toBe(name);
      expect(pathFromHeaders(headers, PLAIN, ESCAPED)).toBe(name);
    },
  );

  it.each(['/記事', '/😀/x'])('carry one no header can hold as it is escaped alone: %s', (name) => {
    const headers = sent(name);

    expect(headers.has(PLAIN)).toBe(false);
    expect(pathFromHeaders(headers, PLAIN, ESCAPED)).toBe(name);
  });

  it('read the plain header as it came from an edge that sends no escaped one', () => {
    const fromBefore = new Headers({ [PLAIN]: '/sticks & stones' });

    expect(pathFromHeaders(fromBefore, PLAIN, ESCAPED)).toBe('/sticks & stones');
    expect(pathFromHeaders(new Headers(), PLAIN, ESCAPED)).toBeUndefined();
  });

  it.each([
    [RESUME_PRERENDER_HEADER, RESUME_PRERENDER_ESCAPED_HEADER],
    [CACHE_ROUTE_HEADER, CACHE_ROUTE_ESCAPED_HEADER],
  ])('leave nothing of %s for the application to read', (plain, escaped) => {
    const headers = new Headers(pathHeaders(plain, escaped, '/café'));

    for (const name of PLATFORM_REQUEST_HEADERS) {
      headers.delete(name);
    }

    expect([...headers.keys()]).toStrictEqual([]);
  });
});

/**
 * A response says what its request invalidated under two pairs of headers, one for each thing an
 * edge does about it: what was invalidated at once is expired, and rendered again before it is
 * served; what was invalidated with a window is stale, and served while it is regenerated. An edge
 * that read the second under the first's name would render in the foreground what Next.js serves
 * stale — and one from before the second pair knows neither of its names, and takes them off the
 * answer with everything else under the platform's prefix.
 */
describe('the headers a response says its invalidations under', () => {
  const AT_ONCE = [INVALIDATED_TAGS_HEADER, INVALIDATED_REVISION_HEADER];
  const WINDOWED = [WINDOWED_TAGS_HEADER, WINDOWED_REVISION_HEADER];

  it('are a pair for each kind, all under the prefix an edge takes off every answer', () => {
    const names = [...AT_ONCE, ...WINDOWED, PUBLISHED_ROUTES_HEADER];

    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => !name.startsWith(PLATFORM_HEADER_PREFIX))).toStrictEqual([]);
    // Said on an answer, never asked on a request: the application is handed none to begin with.
    expect(names.filter((name) => PLATFORM_REQUEST_HEADERS.includes(name))).toStrictEqual([]);
  });

  it('write a window’s tags as an at-once invalidation’s, and read them back the same way', () => {
    const headers = new Headers({
      [WINDOWED_TAGS_HEADER]: invalidatedTagsValue(['a,b', 'c*', '記事']),
      [WINDOWED_REVISION_HEADER]: '12',
    });
    const touched = invalidatedTagsMatcher(
      headers.get(WINDOWED_TAGS_HEADER) ?? '',
      headers.get(WINDOWED_REVISION_HEADER),
    );

    expect(headers.get(WINDOWED_TAGS_HEADER)).toBe('a%2Cb,c%2A,%E8%A8%98%E4%BA%8B');
    expect(touched(['記事'], 11)).toBe(true);
    expect(touched(['記事'], 12)).toBe(false);
    expect(touched(['a', 'b'], 3)).toBe(false);
  });

  it('name every tag in place of a list longer than a header carries', () => {
    const LONGEST = 8192;
    const tags = Array.from(
      { length: 1024 },
      (_, index) => `tag-${String(index).padStart(4, '0')}`,
    );
    const fits = tags.slice(0, 910);

    expect(invalidatedTagsValue(fits).length).toBeLessThanOrEqual(LONGEST);
    expect(invalidatedTagsValue(fits).split(',')).toHaveLength(fits.length);
    expect(invalidatedTagsValue(tags)).toBe('*');
  });
});

describe('published Route Handlers', () => {
  const feed = 'ent_111111111111111111111';
  const news = 'ent_111111111111111111112';

  it('keeps each revision with its entry even for a repeated publication', () => {
    const routes = new Map([
      [feed, 7],
      [news, 9],
    ]);
    const value = publishedRoutesValue(routes);
    expect(parsePublishedRoutes(value)).toStrictEqual(routes);
    expect(parsePublishedRoutes(`${value},5:${feed}`)).toStrictEqual(routes);
  });

  it.each(['7:', 'a,b', `7:${feed},9:%`, `7:${feed},9007199254740992:${news}`])(
    'uses no partial bounds for an unreadable receipt %s',
    (value) => {
      expect(parsePublishedRoutes(value)).toBeUndefined();
    },
  );

  it('carries every bound the edge can retain, even at the largest revision', () => {
    const routes = new Map(
      Array.from(
        { length: 1024 },
        (_, index) => [createId('ent'), Number.MAX_SAFE_INTEGER - index] as const,
      ),
    );
    const value = publishedRoutesValue(routes);
    expect(value.length).toBeLessThan(43 * 1024);
    expect(parsePublishedRoutes(value)).toStrictEqual(routes);
    expect(parsePublishedRoutes(`${value},1:${feed}`)).toBeUndefined();
    expect(parsePublishedRoutes('*')).toBeUndefined();
  });
});
