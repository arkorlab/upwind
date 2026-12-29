import { describe, expect, it } from 'vitest';

import { builtNameOf } from '../src/manifest/built-names.ts';
import { routeRequestPathOf, staticFileKey } from '../src/manifest/manifest.ts';
import { isOwnPage, matchedAlike, pageKeyOf, servedPageKey } from '../src/manifest/page-keys.ts';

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

/**
 * A deployment whose Functions find a page by the path as it is written (`routesAsWritten`): pages of
 * its own, beside members of three dynamic routes.
 */
const OWN_PAGES = ['/about us', '/café', '/pricing', '/docs/a/b', '/a%2Fb'];
const MEMBERS = ['/blog/hello', '/blog/a b', '/blog/a%2Fb', '/日本/x y', '/docs/日本'];
const WRITTEN = {
  ...manifestOf([...OWN_PAGES, ...MEMBERS], OWN_PAGES),
  routesAsWritten: true as const,
  dynamicRoutes: ['/blog/([^/]+?)', '/日本/([^/]+?)', '/docs/(.+?)'].map((pattern) => {
    return {
      sourceRegex: `^${pattern}(?:/)?$`,
    };
  }),
};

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

  /** A page of its own is named by its path as a URL writes it: an escape in its name is its own. */
  it('asks for a page of its own by its name as it is', () => {
    const manifest = manifestOf(['/a%2Fb', '/a b?'], ['/a%2Fb', '/a b?']);

    expect(asked(routeRequestPathOf(manifest, '/a%2Fb'))).toBe('/a%2Fb');
    expect(asked(routeRequestPathOf(manifest, '/a b?'))).toBe('/a%20b%3F');
  });

  /** Next.js finds a page of its own ahead of a member, for every path that names the member. */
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

  it.each([...OWN_PAGES, ...MEMBERS])(
    'asks for %s, of a deployment that reads a path as written, by a path it is found at',
    (key) => {
      const path = asked(routeRequestPathOf(WRITTEN, key));

      expect(pageKeyOf(WRITTEN.routes, path, WRITTEN)).toBe(key);
    },
  );

  it('asks for a member by a spelling that names no file of `public/`, as written or escaped', () => {
    const manifest = { ...manifestOf(['/docs/foo+']), staticFiles: { '/docs/foo%2B': FILE } };

    expect(staticFileKey(manifest, '/docs/foo+')).toBe('/docs/foo%2B');
    expect(staticFileKey(manifest, '/docs/foo%2B')).toBe('/docs/foo%2B');

    const path = asked(routeRequestPathOf(manifest, '/docs/foo+'));

    expect(path).toBe('/docs/foo%2b');
    expect(staticFileKey(manifest, path)).toBeUndefined();
  });
});

/** The page `path` names of the deployment above, read as `manifest` says its Functions read one. */
function keyOf(
  path: string,
  manifest: Parameters<typeof pageKeyOf>[2] = WRITTEN,
): string | undefined {
  return pageKeyOf(WRITTEN.routes, path, manifest);
}

/**
 * A page of its own is found at the one path a URL writes its name as, which is what a Proxy and the
 * rules of `next.config` read: the edge serves what it stored of a page at that path alone, as the
 * deployment's Functions answer it.
 */
describe('the page a path names, of a deployment that reads it as written', () => {
  it.each([
    ['/pricing', '/pricing'],
    ['/about%20us', '/about us'],
    ['/caf%C3%A9', '/café'],
    // A URL keeps the hex of a link that was written with small letters.
    ['/caf%c3%a9', '/café'],
    ['/a%2Fb', '/a%2Fb'],
  ])('finds the page of its own at %s', (path, page) => {
    expect(keyOf(path)).toBe(page);
  });

  it.each([
    ['/%70ricing', 'a letter escaped'],
    ['/c%61f%C3%A9', 'a letter escaped beside one past ASCII'],
    ['/a%252Fb', 'its escape escaped again'],
    ['/docs/a%2Fb', 'its slash escaped: a member of the route that matches it, and none was built'],
    ['/about%20us%2F', 'a slash of its own'],
    ['/pricing%', 'an escape that is none'],
  ])('finds none at %s: %s', (path) => {
    expect(keyOf(path)).toBeUndefined();
  });

  it.each([
    ['/blog/hello', '/blog/hello'],
    ['/blog/h%65llo', '/blog/hello'],
    ['/blog/a%20b', '/blog/a b'],
    ['/blog/a%2fb', '/blog/a%2Fb'],
    ['/%E6%97%A5%E6%9C%AC/x%20%79', '/日本/x y'],
    ['/%e6%97%a5%e6%9c%ac/x%20y', '/日本/x y'],
    ['/docs/%e6%97%a5%e6%9c%ac', '/docs/日本'],
  ])('finds the member at %s, by what its parameter decodes to', (path, member) => {
    expect(keyOf(path)).toBe(member);
  });

  it.each([
    ['/%62log/hello', 'the route’s own segment is spelled otherwise'],
    ['/blog%2Fhello', 'the slash the route writes is escaped'],
  ])('finds no member at %s: %s', (path) => {
    expect(keyOf(path)).toBeUndefined();
  });

  /** Of a manifest that lists neither its routes nor its pages, a member is not told from a page. */
  it('finds no page by what a path decodes to where nothing says which is a member', () => {
    const { dynamicRoutes, filesystemPages, ...bare } = WRITTEN;

    expect(keyOf('/blog/h%65llo', { ...bare, dynamicRoutes })).toBeUndefined();
    expect(keyOf('/blog/h%65llo', { ...bare, filesystemPages })).toBeUndefined();
    expect(keyOf('/caf%C3%A9', bare)).toBe('/café');
  });

  it('reads the path as before of a deployment whose Functions decode it whole', () => {
    const { routesAsWritten, ...before } = WRITTEN;

    expect(routesAsWritten).toBe(true);
    expect(keyOf('/%70ricing', before)).toBe('/pricing');
    expect(keyOf('/docs/a%2Fb', before)).toBe('/docs/a/b');
    expect(keyOf('/%62log/hello', before)).toBe('/blog/hello');
  });
});

/**
 * The page the edge answers a path with itself (`servedPageKey`). The Functions of 0.9.0 find a page
 * of its own at every path that decodes to its name, those of 0.10.0 and 0.11.0 at the one a URL
 * writes it as, and a manifest says no more than that it is of one of them: served by the first
 * reading, a page of the second's went out at paths its own Functions answer 404, past a Proxy that
 * compares the path.
 */
describe('the page the edge answers a path with', () => {
  const { routesAsWritten, ...earlier } = WRITTEN;
  const servedAt = (path: string, manifest: Parameters<typeof pageKeyOf>[2]): string | undefined =>
    servedPageKey(WRITTEN.routes, path, manifest);

  it.each([
    ['/pricing', '/pricing'],
    ['/about%20us', '/about us'],
    ['/caf%c3%a9', '/café'],
    ['/a%2Fb', '/a%2Fb'],
    ['/blog/h%65llo', '/blog/hello'],
    ['/blog/a%2fb', '/blog/a%2Fb'],
    ['/%E6%97%A5%E6%9C%AC/x%20%79', '/日本/x y'],
  ])('at %s is the one its Functions answer with, of any adapter', (path, page) => {
    expect(servedAt(path, WRITTEN)).toBe(page);
    expect(servedAt(path, earlier)).toBe(page);
  });

  it.each([
    ['/%70ricing', '/pricing'],
    ['/docs/a%2Fb', '/docs/a/b'],
    ['/%62log/hello', '/blog/hello'],
    ['/a%252Fb', '/a%2Fb'],
  ])('at %s is none, where the Functions of only some find %s', (path, page) => {
    expect(routesAsWritten).toBe(true);
    expect(servedAt(path, earlier)).toBeUndefined();
    expect(servedAt(path, WRITTEN)).toBeUndefined();
    // Its gate and its Function are found by it all the same.
    expect(keyOf(path, earlier)).toBe(page);
  });
});

/**
 * Next.js takes one slash off whatever it looks for. What the build resolves by name is listed with
 * the slash as well where a request may ask for it so (`routerSpellings`), but for a name that reads
 * as a file's, which is found by it here: in an application that keeps its pages behind a slash, or
 * has no redirect take one off.
 */
describe('a path with a slash after a name with an extension', () => {
  const names = ['/notes/v1.2', '/café/v1.2', '/docs/next.js', '/notes', '/docs.v1/'];
  const slashed = {
    ...WRITTEN,
    routes: Object.fromEntries(names.map((name) => [name, true])),
    filesystemPages: { '/notes/v1.2': true as const, '/café/v1.2': true as const },
    staticFileTrailingSlash: true as const,
    staticFiles: { '/manual.txt': FILE, '/manual': FILE, '/日本.txt': FILE },
  };
  const pageAt = (path: string): string | undefined => pageKeyOf(slashed.routes, path, slashed);

  it.each([
    ['/notes/v1.2/', '/notes/v1.2'],
    ['/caf%C3%A9/v1.2/', '/café/v1.2'],
    ['/docs/n%65xt.js/', '/docs/next.js'],
  ])('finds the page %s names', (path, page) => {
    expect(pageAt(path)).toBe(page);
  });

  it.each([
    ['/notes/v1.2//', 'one slash is taken off, and no more'],
    ['/notes/v1%2E2/', 'a page of its own is found by its name as a URL writes it'],
    ['/notes/', 'a name with no extension is listed with its slash where it has one'],
    ['/docs.v1//', 'so is the base path’s own root'],
    ['/notes/v1.3/', 'nothing is named so'],
    ['/', 'the root has one name'],
  ])('finds none at %s: %s', (path) => {
    expect(pageAt(path)).toBeUndefined();
  });

  it('finds the file it names', () => {
    expect(staticFileKey(slashed, '/manual.txt/')).toBe('/manual.txt');
    expect(staticFileKey(slashed, '/manual/')).toBe('/manual');
    expect(staticFileKey(slashed, '/%E6%97%A5%E6%9C%AC.txt/')).toBe('/日本.txt');
    expect(staticFileKey(slashed, '/manual.txt//')).toBeUndefined();
  });

  it('finds nothing where a redirect takes the slash off, nor in a build from before', () => {
    const { staticFileTrailingSlash, ...redirected } = slashed;
    const { routesAsWritten, ...before } = slashed;

    expect([staticFileTrailingSlash, routesAsWritten]).toStrictEqual([true, true]);

    for (const manifest of [redirected, before]) {
      expect(pageKeyOf(slashed.routes, '/notes/v1.2/', manifest)).toBeUndefined();
      expect(staticFileKey(manifest, '/manual.txt/')).toBeUndefined();
    }

    // Which finds a name without an extension so, as it always did.
    expect(staticFileKey(before, '/manual/')).toBe('/manual');
  });
});

/** A page the build wrote as a file is found as a page is, and a file of `public/` decoded. */
describe('the file a path names, of a deployment that reads it as written', () => {
  const html = { ...FILE, contentType: 'text/html; charset=utf-8' };
  const manifest = {
    routesAsWritten: true as const,
    staticFiles: {
      '/legacy': html,
      '/price list': html,
      '/notes/日本.txt': FILE,
      '/letter.html': html,
      // What a rewrite is answered with.
      '/download': { ...FILE, status: 200 },
    },
  };

  it.each([
    ['/legacy', '/legacy'],
    ['/price%20list', '/price list'],
    ['/notes/%e6%97%a5%e6%9c%ac.txt', '/notes/日本.txt'],
    ['/notes%2F%E6%97%A5%E6%9C%AC.txt', '/notes/日本.txt'],
    ['/l%65tter.html', '/letter.html'],
    ['/download', '/download'],
  ])('finds %s', (path, file) => {
    expect(staticFileKey(manifest, path)).toBe(file);
  });

  it.each(['/l%65gacy', '/pric%65%20list', '/down%6Coad'])('finds none at %s', (path) => {
    expect(staticFileKey(manifest, path)).toBeUndefined();
    expect(
      staticFileKey({ staticFiles: manifest.staticFiles }, path),
      'and one a deployment that decodes it finds',
    ).toBe(decodeURIComponent(path));
  });
});

/** What a request's gate is found by, where a path may be read as more than one page (`gateFor`). */
describe('what the dynamic routes make of a path and of a page', () => {
  const manifest = manifestOf(['/dashboard', '/docs/one'], ['/docs/fixed']);

  it('tells a page of its own from a member, and one listed as such', () => {
    expect(isOwnPage(manifest, '/dashboard')).toBe(true);
    expect(isOwnPage(manifest, '/docs/one')).toBe(false);
    expect(isOwnPage(manifest, '/docs/fixed')).toBe(true);
  });

  it('finds the same routes take both where only a value is escaped', () => {
    const dynamicRoutes = [{ sourceRegex: '^/docs/([^/]+?)$' }, { sourceRegex: '^/(.+?)$' }];
    const earlier = { dynamicRoutes };
    const asWritten = { dynamicRoutes, routesAsWritten: true as const };

    for (const build of [earlier, asWritten]) {
      expect(matchedAlike(build, '/docs/%6Fne', '/docs/one')).toBe(true);
      expect(matchedAlike(build, '/d%6Fcs/one', '/docs/one')).toBe(false);
    }

    expect(matchedAlike(earlier, '/DOCS/one', '/docs/one')).toBe(true);
    expect(matchedAlike(asWritten, '/DOCS/one', '/docs/one')).toBe(false);
    expect(matchedAlike({}, '/d%6Fcs/one', '/docs/one')).toBe(true);
  });
});
