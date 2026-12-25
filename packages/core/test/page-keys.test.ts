import { describe, expect, it } from 'vitest';

import { builtNameOf } from '../src/manifest/built-names.ts';
import { routeRequestPathOf, staticFileKey } from '../src/manifest/manifest.ts';
import {
  isExactPathname,
  isOwnPage,
  matchedAlike,
  pageKeyOf,
  servedPageKey,
} from '../src/manifest/page-keys.ts';
import type { ProjectManifest } from '../src/manifest/schema.ts';

/**
 * The path a request asks for a route by (`routeRequestPathOf`), as the edge finds the route: a
 * member by its built name, a page of its own by its name as it is, and none where no request
 * reaches it.
 */

/** A manifest whose routes are `keys`, under a catch-all at `/docs`, with `own` its own pages. */
function manifestOf(keys: readonly string[], own: readonly string[] = []) {
  return {
    routes: Object.fromEntries(keys.map((key) => [key, true])),
    dynamicRoutes: [{ sourceRegex: '^/docs/(.+?)(?:/)?$' }],
    filesystemPages: Object.fromEntries(own.map((page) => [page, true as const])),
  };
}

/** A file the build shipped. */
const FILE = { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'text/plain', immutable: false };

/** The path a URL holds once `path`, a path a request asks by, is written into it. */
function asked(path: string | undefined): string {
  if (path === undefined) {
    throw new Error('no path a request asks by');
  }
  return new URL(path, 'https://app.test').pathname;
}

describe('the path a request asks for a route by', () => {
  it('asks for a member by its built name, its escaped slash kept', () => {
    const manifest = manifestOf(['/docs/space here/with%2Fslash/100%']);
    const path = routeRequestPathOf(manifest, '/docs/space here/with%2Fslash/100%');

    expect(asked(path)).toBe('/docs/space%20here/with%2Fslash/100%25');
    expect(builtNameOf(asked(path))).toBe('/docs/space here/with%2Fslash/100%');
  });

  /**
   * A page of its own is named by its path as it is: a `%2F` in it is a `%` and a `2F`, which a
   * request asks by escaped whole, where read as a member's escaped `/` it asks for another page.
   */
  it('asks for a page of its own by its name as it is, an escape in it escaped', () => {
    const manifest = manifestOf(['/a%2F?'], ['/a%2F?']);

    expect(asked(routeRequestPathOf(manifest, '/a%2F?'))).toBe('/a%252F%3F');
  });

  /**
   * A page of its own is found ahead of a member for every path that names the member, and where the
   * manifest tells the spellings of a page apart, the edge leaves such a path to the Function.
   */
  it('names no path for a member a page of its own shadows', () => {
    const manifest = manifestOf(['/docs/a/b', '/docs/a%2Fb'], ['/docs/a/b']);

    expect(routeRequestPathOf(manifest, '/docs/a%2Fb')).toBeUndefined();
    expect(asked(routeRequestPathOf(manifest, '/docs/a/b'))).toBe('/docs/a/b');
  });

  it('names no path for a route no request reaches', () => {
    const manifest = manifestOf(['/docs/..', '//other.example']);

    expect(routeRequestPathOf(manifest, '/docs/..')).toBeUndefined();
    expect(routeRequestPathOf(manifest, '//other.example')).toBeUndefined();
  });

  /**
   * The edge finds a route as spelled before it decodes one: where another is named as a request
   * would spell this one, it is asked by a spelling no name holds as it is.
   */
  it('asks for a route another is named as the spelling of, by a spelling none is named as', () => {
    const percent = manifestOf(['/docs/100%', '/docs/100%25']);
    const manifests = [
      percent,
      manifestOf(['/?', '/%3F'], ['/?', '/%3F']),
      manifestOf(['/docs/é', '/docs/%C3%A9', '/docs/%c3%a9']),
      manifestOf([
        '/docs/a b',
        '/docs/a%20b',
        '/%64%6F%63%73/%61%20%62',
        '/%64%6f%63%73/%61%20%62',
      ]),
    ];

    for (const manifest of manifests) {
      for (const key of Object.keys(manifest.routes)) {
        const path = asked(routeRequestPathOf(manifest, key));

        expect(pageKeyOf(manifest.routes, path, manifest)).toBe(key);
      }
    }

    expect(asked(routeRequestPathOf(percent, '/docs/100%25'))).toBe('/docs/100%2525');
  });

  /** Each spelling of a name another is named as reaches that other, and there is none left. */
  it('names no path for a route every spelling of which another is named as', () => {
    const manifest = manifestOf(['/?', '/%3F', '/%3f'], ['/?', '/%3F', '/%3f']);

    expect(routeRequestPathOf(manifest, '/?')).toBeUndefined();
  });

  /**
   * An escaped escape in a member's name (`%252F`) was built from the escape (`%2F`), or from itself:
   * where a page of its own is named as the one value decodes, the other reaches the member.
   */
  it('asks for a member by another value its name was built from, where the first is shadowed', () => {
    const manifest = manifestOf(['/docs/a%2Fb%252F', '/docs/a/b%2F'], ['/docs/a/b%2F']);
    const path = asked(routeRequestPathOf(manifest, '/docs/a%2Fb%252F'));

    expect(pageKeyOf(manifest.routes, path, manifest)).toBe('/docs/a%2Fb%252F');
  });

  /** The edge serves a file the build shipped ahead of every route (`classifyStaticFile`). */
  it('asks for a route a file is named as the spelling of by a spelling no file is found at', () => {
    const manifest = { ...manifestOf(['/docs/a b']), staticFiles: { '/docs/a%20b': FILE } };
    const path = asked(routeRequestPathOf(manifest, '/docs/a b'));

    expect(staticFileKey(manifest, path)).toBeUndefined();
    expect(pageKeyOf(manifest.routes, path, manifest)).toBe('/docs/a b');
  });

  it('names no path for a route a file is found ahead of at every spelling', () => {
    const manifest = { ...manifestOf(['/docs/a%2Fb']), staticFiles: { '/docs/a/b': FILE } };

    expect(routeRequestPathOf(manifest, '/docs/a%2Fb')).toBeUndefined();
  });

  /**
   * Behind a default locale, a file is served for the route's name (`withoutDefaultLocale`) at
   * every spelling that keeps the locale as it is. One that escapes the locale (`/%65n/a%20b`) names
   * no page either: Next.js's router finds a locale in the path as spelled (`normalizeLocalePath`),
   * and puts the default one in front of a path that names none, `/en/%65n/a%20b`.
   */
  it('names no path for a route behind a default locale that a file is found ahead of', () => {
    const manifest = {
      ...manifestOf(['/en/a b']),
      staticFiles: { '/a b': FILE },
      staticFileLocales: { basePath: '', locales: ['en'] },
    };

    expect(routeRequestPathOf(manifest, '/en/a b')).toBeUndefined();
  });

  /** A build kept from the deployment before that answers only its own `dpl` is no file of this one. */
  it('asks for a route at a kept file’s name where that file answers only its own deployment', () => {
    const kept = { ...FILE, deploymentId: 'dpl_before', dplOnly: true as const };
    const manifest = { ...manifestOf(['/docs/a b']), staticFiles: { '/docs/a%20b': kept } };

    expect(asked(routeRequestPathOf(manifest, '/docs/a b'))).toBe('/docs/a%20b');
  });

  /** The router redirects a path with an empty segment to the one without it. */
  it('names no path for a member with an empty segment', () => {
    expect(routeRequestPathOf(manifestOf(['/docs/a//b']), '/docs/a//b')).toBeUndefined();
  });

  it('asks for a member by a spelling that names no file of `public/`, as written or escaped', () => {
    const manifest = { ...manifestOf(['/docs/foo+']), staticFiles: { '/docs/foo%2B': FILE } };

    expect(staticFileKey(manifest, '/docs/foo+')).toBe('/docs/foo%2B');
    expect(staticFileKey(manifest, '/docs/foo%2B')).toBe('/docs/foo%2B');

    const path = asked(routeRequestPathOf(manifest, '/docs/foo+'));

    expect(path).toBe('/docs/foo%2b');
    expect(staticFileKey(manifest, path)).toBeUndefined();
  });
});

/**
 * Next.js matches a page's own name against the path as it is written, and decodes a parameter's
 * value alone: the edge answers a request with a page it holds where the path is a spelling of that
 * page's (`servedPageKey`), and leaves any other — and the class whose pattern takes it — to the
 * Function, by whichever page the path may be read as.
 */
describe('the page a path is answered with, and the one it may be read as', () => {
  /** The build's pages: two of their own, one of them past ASCII, and two members of a class. */
  const PAGES = ['/dashboard', '/café', '/docs/one', '/docs/a%2Fb'];
  const manifest = {
    ...manifestOf(PAGES, ['/docs/fixed']),
    spelledSegments: [],
  };
  const served = (path: string): string | undefined =>
    servedPageKey(manifest.routes, path, manifest);
  const read = (path: string): string | undefined => pageKeyOf(manifest.routes, path, manifest);

  it('answers a path a URL writes, and a value escaped as an encoder escapes one', () => {
    expect(served('/dashboard')).toBe('/dashboard');
    expect(served('/caf%C3%A9')).toBe('/café');
    expect(served('/docs/a%2fb')).toBe('/docs/a%2Fb');
  });

  it.each([
    ['/%64ashboard', '/dashboard'],
    ['/docs/%6Fne', '/docs/one'],
    ['/d%6Fcs/one', '/docs/one'],
    ['/docs%2Fone', undefined],
  ])('answers nothing at %s, and still says which page it may be read as', (path, page) => {
    expect(served(path)).toBeUndefined();
    expect(read(path)).toBe(page);
  });

  /** A build whose Functions read a path decoded is answered as it was. */
  it('answers a page by whatever a path decodes to, on a manifest from before', () => {
    const { spelledSegments, ...before } = manifest;

    expect(spelledSegments).toStrictEqual([]);
    expect(servedPageKey(before.routes, '/%64ashboard', before)).toBe('/dashboard');
  });

  /** A class's shell answers no path the Function may resume a page of the build's own at. */
  it('keeps a class from a path that may be read as a page the build made', () => {
    const [told, exact, before] = [
      manifest,
      { ...manifest, exactPathnames: { '/docs/fixed': true } },
      { ...manifest, spelledSegments: undefined },
    ] as unknown as [ProjectManifest, ProjectManifest, ProjectManifest];

    expect(isExactPathname(told, '/docs/%6Fne')).toBe(true);
    expect(isExactPathname(told, '/docs/tw%6F')).toBe(false);
    expect(isExactPathname(told, '/docs/one')).toBe(false);
    expect(isExactPathname(exact, '/docs/fixed')).toBe(true);
    expect(isExactPathname(exact, '/docs/%66ixed')).toBe(true);
    expect(isExactPathname(before, '/docs/%6Fne')).toBe(false);
  });

  it('tells a page of its own from a member, and one listed as such', () => {
    expect(isOwnPage(manifest, '/dashboard')).toBe(true);
    expect(isOwnPage(manifest, '/docs/one')).toBe(false);
    expect(isOwnPage(manifest, '/docs/fixed')).toBe(true);
  });

  it('finds the same dynamic routes take a path and a page where only a value is escaped', () => {
    const routes = [{ sourceRegex: '^/docs/([^/]+?)$' }, { sourceRegex: '^/(.+?)$' }];

    expect(matchedAlike(routes, '/docs/%6Fne', '/docs/one')).toBe(true);
    expect(matchedAlike(routes, '/DOCS/one', '/docs/one')).toBe(true);
    expect(matchedAlike(routes, '/d%6Fcs/one', '/docs/one')).toBe(false);
    expect(matchedAlike(undefined, '/d%6Fcs/one', '/docs/one')).toBe(true);
  });
});
