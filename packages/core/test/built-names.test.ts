import { describe, expect, it } from 'vitest';

import {
  builtNameOf,
  builtSegment,
  escapedPathOf,
  memberValuesOf,
  readablePathOf,
  readingsOfPath,
  requestPathOf,
  spellingReaching,
  spellingsOf,
  urlSegmentOf,
  writtenNameOf,
} from '../src/manifest/built-names.ts';
import { fileRequestPathOf, staticFileKey } from '../src/manifest/manifest.ts';

/**
 * The path a request asks for a page by (`requestPathOf`), and for a file by (`escapedPathOf`): each
 * written into a URL and read back as the edge reads a request's path is the name it was made from
 * — a page's as Next.js names what it builds (`builtNameOf`), a file's decoded whole.
 */

/** Names of pages as Next.js builds them: a parameter's `/`, `#`, `?` and `\` escaped back. */
const NAMES = [
  '/closed/docs/space here/100%',
  '/closed/docs/space here/with%2Fslash/100%',
  '/sticks & stones',
  '/a%252Fb',
  '/a%41',
  '/a;b=c',
  '/q%3Fx%23y%5Cz',
  '/記事',
  '/docs/50% off/',
  '/a\nb\tc',
  '/trailing ',
  '/\u{1}led',
  '/docs/...',
  '/',
];

/** The path a URL holds once `path`, a path a request asks by, is written into it. */
function asked(path: string | undefined): string {
  if (path === undefined) {
    throw new Error('no path a request asks by');
  }
  return new URL(path, 'https://app.test').pathname;
}

const FILE = {
  sha256: 'a'.repeat(64),
  byteLength: 1,
  contentType: 'text/plain',
  immutable: false,
};

/** Files named `names`, as a manifest ships them. */
function shipping(names: readonly string[]) {
  return { staticFiles: Object.fromEntries(names.map((name) => [name, FILE])) };
}

describe('the path a request asks for a built page by', () => {
  it('escapes a percent sign that starts no escape, and keeps a parameter’s escaped slash', () => {
    expect(asked(requestPathOf('/closed/docs/space here/100%'))).toBe(
      '/closed/docs/space%20here/100%25',
    );
    expect(asked(requestPathOf('/closed/docs/space here/with%2Fslash/100%'))).toBe(
      '/closed/docs/space%20here/with%2Fslash/100%25',
    );
    expect(requestPathOf('/q%3Fx%23y%5Cz')).toBe('/q%3Fx%23y%5Cz');
  });

  /** Asked as a browser asks by a link to it: what a path may hold, it holds as it is. */
  it('leaves what a path may hold as it is', () => {
    expect(asked(requestPathOf('/sticks & stones'))).toBe('/sticks%20&%20stones');
    expect(requestPathOf('/a;b=c')).toBe('/a;b=c');
  });

  /** An escape that stood in a parameter's value as it is: its `%` is the value's, and escaped. */
  it('asks for an escape that stood in the value as it is by that escape escaped', () => {
    expect(requestPathOf('/a%252Fb')).toBe('/a%252Fb');
    expect(requestPathOf('/a%41')).toBe('/a%2541');
    expect(requestPathOf('/a%25')).toBe('/a%2525');
  });

  /** A URL drops a tab or a line break wherever it stands, and a space at either end of it. */
  it('escapes what a URL drops', () => {
    expect(asked(requestPathOf('/a\nb\tc'))).toBe('/a%0Ab%09c');
    expect(asked(requestPathOf('/trailing '))).toBe('/trailing%20');
  });

  it('escapes what would end the path or turn into a slash, where a name holds it as it is', () => {
    expect(requestPathOf(String.raw`/a?b#c\d`)).toBe('/a%3Fb%23c%5Cd');
  });

  it('reads back as the name it was made from', () => {
    for (const name of NAMES) {
      const path = asked(requestPathOf(name));

      expect(builtNameOf(path)).toBe(name);
    }
  });

  /**
   * A URL resolves a dot segment away, and reads a path whose first segment is empty, written
   * relative to the site, as another host's: a page so named is one no request reaches.
   */
  it('names no path for a page no request reaches', () => {
    expect(requestPathOf('/docs/..')).toBeUndefined();
    expect(requestPathOf('/docs/./a')).toBeUndefined();
    expect(requestPathOf('//other.example')).toBeUndefined();
    expect(requestPathOf('docs')).toBeUndefined();
    expect(requestPathOf('/docs/\u{D800}')).toBeUndefined();
  });

  /** A name written into a URL as it is asks for another page, or for none. */
  it('is not the name written into a URL as it is', () => {
    const raw = asked('/closed/docs/space here/100%');

    expect(raw).toBe('/closed/docs/space%20here/100%');
    expect(builtNameOf(raw)).toBeUndefined();
  });
});

describe('the path a request asks for a file by', () => {
  it('escapes what a URL reads as its own, and reads back decoded whole as the path', () => {
    const paths = [
      '/50% off.png',
      '/a%2Fb.txt',
      '/space here/100%.html',
      '/記事.html',
      '/q?#.txt',
      String.raw`/a\b.txt`,
      '/a;b&c.txt',
      '/a\nb\t.txt',
      '/trailing ',
    ];

    expect(asked(escapedPathOf('/50% off.png'))).toBe('/50%25%20off.png');

    for (const path of paths) {
      const escaped = asked(escapedPathOf(path));

      expect(decodeURIComponent(escaped)).toBe(path);
    }
  });

  it('names no path for a file no request reaches', () => {
    expect(escapedPathOf('/a/../b.txt')).toBeUndefined();
    expect(escapedPathOf('//other.example/x.txt')).toBeUndefined();
    expect(escapedPathOf('/a\u{DC00}.txt')).toBeUndefined();
  });
});

describe('the path a request asks for a shipped file by', () => {
  /**
   * The edge finds a file as spelled before it decodes one: where another file is named as a
   * request would spell this one, it is asked by a spelling no file is named as.
   */
  it('asks for a file another is named as the spelling of, by a spelling none is named as', () => {
    const shipped = [
      ['/a%2F.txt', '/a%252F.txt'],
      ['/a b', '/a%20b'],
      ['/?', '/%3F'],
      ['/a b/x', '/a%20b/x', '/a%20b/%78'],
      ['/Dir/?', '/Dir/%3F'],
    ];

    for (const names of shipped) {
      const manifest = shipping(names);

      for (const name of names) {
        const path = asked(fileRequestPathOf(manifest, name));

        expect(staticFileKey(manifest, path)).toBe(name);
      }
    }

    const spaced = shipping(['/a b', '/a%20b']);

    expect(asked(fileRequestPathOf(spaced, '/a%20b'))).toBe('/a%2520b');
  });

  /** An escape's letters are a URL's to keep as written, and a directory's are the name's own. */
  it('writes an escape in small letters, and leaves the rest of the name as it is', () => {
    const manifest = shipping(['/Dir/?', '/Dir/%3F']);

    expect(asked(fileRequestPathOf(manifest, '/Dir/?'))).toBe('/Dir/%3f');
  });

  /** A locale ahead of the name is read as it is, and so the last to be written otherwise. */
  it('asks for a file behind a default locale with the locale as it is', () => {
    const manifest = {
      ...shipping(['/a b.txt', '/en/a%20b.txt']),
      staticFileLocales: { basePath: '', locales: ['en'] },
    };
    const path = asked(fileRequestPathOf(manifest, '/en/a b.txt', '/a b.txt'));

    expect(path).toBe('/en/a%20b.tx%74');
    expect(staticFileKey(manifest, path)).toBe('/a b.txt');
  });

  /** Each spelling of a name another is named as reaches that other, and there is none left. */
  it('names no path for a file every spelling of which another is named as', () => {
    expect(fileRequestPathOf(shipping(['/?', '/%3F', '/%3f']), '/?')).toBeUndefined();
  });

  it('names no path for a file no request reaches', () => {
    expect(fileRequestPathOf(shipping(['//x.txt']), '//x.txt')).toBeUndefined();
  });
});

/** A file of `public/` is filed under its name with each segment escaped (`encodeURIComponent`). */
describe('the file a path that writes its name unescaped asks for', () => {
  it.each([
    ['/icon@2x.png', '/icon%402x.png'],
    ['/C++.pdf', '/C%2B%2B.pdf'],
    ['/a,b;c=d.txt', '/a%2Cb%3Bc%3Dd.txt'],
    ['/12:30.txt', '/12%3A30.txt'],
    ['/$5/photo[1].jpg', '/%245/photo%5B1%5D.jpg'],
  ])('finds %s, as a browser writes it, and escaped', (written, key) => {
    const manifest = shipping([key]);

    expect(new URL(written, 'https://app.example').pathname).toBe(written);
    expect(staticFileKey(manifest, written)).toBe(key);
    expect(staticFileKey(manifest, key)).toBe(key);
  });

  it('finds a file named as the path is written first', () => {
    expect(staticFileKey(shipping(['/a@b.txt', '/a%40b.txt']), '/a@b.txt')).toBe('/a@b.txt');
  });

  it('finds a file under a base path and behind a default locale', () => {
    const manifest = {
      ...shipping(['/@app/icon%402x.png']),
      spelledPrefix: { basePath: '/@app', locales: ['en'] },
    };

    expect(staticFileKey(manifest, '/@app/icon@2x.png')).toBe('/@app/icon%402x.png');

    const localized = {
      ...shipping(['/docs/icon%402x.png']),
      spelledPrefix: { basePath: '/docs', locales: ['en'] },
      staticFileLocales: { basePath: '/docs', locales: ['en'] },
    };

    expect(staticFileKey(localized, '/docs/en/icon@2x.png')).toBe('/docs/icon%402x.png');
  });

  it('finds a file behind a default locale under a base path a URL keeps and the encoder escapes', () => {
    const manifest = {
      ...shipping(['/@app/icon%402x.png']),
      spelledPrefix: { basePath: '/@app', locales: ['en', 'ja'] },
      staticFileLocales: { basePath: '/@app', locales: ['en'] },
    };

    expect(staticFileKey(manifest, '/@app/en/icon@2x.png')).toBe('/@app/icon%402x.png');
    expect(staticFileKey(manifest, '/@app/ja/icon@2x.png')).toBeUndefined();
  });

  it('escapes no path for what its base path alone holds', () => {
    const manifest = {
      ...shipping(['/@app/a%20b.txt', '/@app/en/a%2520b.txt']),
      spelledPrefix: { basePath: '/@app', locales: ['en', 'ja'] },
      staticFileLocales: { basePath: '/@app', locales: ['en'] },
    };

    expect(staticFileKey(manifest, '/@app/en/a%20b.txt')).toBe('/@app/a%20b.txt');
  });

  it.each(['/app', '/@app', '/%40app'])(
    'finds a file under the base path %s as written',
    (basePath) => {
      const manifest = {
        ...shipping([`${basePath}/icon%402x.txt`, `${basePath}/file.txt`]),
        spelledPrefix: { basePath },
      };

      expect(staticFileKey(manifest, `${basePath}/icon@2x.txt`)).toBe(`${basePath}/icon%402x.txt`);
      expect(staticFileKey(manifest, `${basePath}/icon%402x.txt`)).toBe(
        `${basePath}/icon%402x.txt`,
      );
      expect(staticFileKey(manifest, `${basePath}/file.txt`)).toBe(`${basePath}/file.txt`);
    },
  );

  it('finds no file under a base path that only escaping the path writes', () => {
    const manifest = {
      ...shipping(['/%40app/icon%402x.txt', '/%40app/file.txt']),
      spelledPrefix: { basePath: '/%40app' },
    };

    expect(staticFileKey(manifest, '/@app/file.txt')).toBeUndefined();
    expect(staticFileKey(manifest, '/@app/icon@2x.txt')).toBeUndefined();
  });

  it('finds a rewrite’s source by no spelling its rule does not match', () => {
    const manifest = { staticFiles: { '/download%40latest': { ...FILE, status: 200 } } };

    expect(staticFileKey(manifest, '/download%40latest')).toBe('/download%40latest');
    expect(staticFileKey(manifest, '/download@latest')).toBeUndefined();
  });

  it('finds no page the build wrote as a file, which Next.js renders by its own name alone', () => {
    const html = { ...FILE, contentType: 'text/html; charset=utf-8' };
    const names = ['/about%40us', '/v1.0%40us', '/a%40b.html', '/a%40b.htm', '/a%40b.HTM'];
    const manifest = { staticFiles: Object.fromEntries(names.map((name) => [name, html])) };

    expect(staticFileKey(manifest, '/about%40us')).toBe('/about%40us');
    expect(staticFileKey(manifest, '/about@us')).toBeUndefined();
    expect(staticFileKey(manifest, '/v1.0%40us')).toBe('/v1.0%40us');
    expect(staticFileKey(manifest, '/v1.0@us')).toBeUndefined();
    expect(staticFileKey(manifest, '/a@b.html')).toBe('/a%40b.html');
    expect(staticFileKey(manifest, '/a@b.htm')).toBe('/a%40b.htm');
    expect(staticFileKey(manifest, '/a@b.HTM')).toBe('/a%40b.HTM');
  });

  it('finds nothing for a path that names no file escaped either', () => {
    expect(staticFileKey(shipping(['/icon%402x.png']), '/icon@3x.png')).toBeUndefined();
    expect(staticFileKey(shipping(['/a b.txt']), '/a+b.txt')).toBeUndefined();
  });
});

/** What each spelling of a value of 40 bytes, more than could ever be tried, is read as. */
function searching(read: (tried: number) => string | undefined) {
  const value = '+'.repeat(40);
  let tried = 0;
  const spelling = spellingReaching(
    '/page',
    () => {
      tried += 1;
      return read(tried);
    },
    [{ readable: `/${value}`, values: ['', value] }],
  );
  return { spelling, tried };
}

describe('the search for a spelling that reaches a name', () => {
  it('goes on past a file read twice, as written and escaped', () => {
    const { spelling, tried } = searching((at) => (at < 3 ? '/file' : '/page'));

    expect(spelling).toBeDefined();
    expect(tried).toBe(3);
  });

  it('ends once a name is read a third time, or nothing is', () => {
    expect(searching(() => '/file')).toStrictEqual({ spelling: undefined, tried: 3 });
    expect(searching((at) => `/file-${at % 2}`)).toStrictEqual({ spelling: undefined, tried: 5 });
    expect(searching((at) => (at === 1 ? undefined : '/page'))).toStrictEqual({
      spelling: undefined,
      tried: 1,
    });
  });
});

describe('the spellings of a path', () => {
  /** Each byte as it is or escaped, an escape's letters either way, the path's last byte first. */
  it('writes one byte after another otherwise, the last first, and ends', () => {
    expect([...spellingsOf(['', 'a?'])]).toStrictEqual(['/a%3F', '/a%3f', '/%61%3F', '/%61%3f']);
    expect([...spellingsOf(['', 'é'])]).toStrictEqual(['/%C3%A9', '/%C3%a9', '/%c3%A9', '/%c3%a9']);
  });

  it('reads back decoded as the path', () => {
    for (const spelling of spellingsOf(['', 'a b', '%'])) {
      expect(decodeURIComponent(spelling)).toBe('/a b/%');
    }
  });
});

describe('the values a page’s name was built from', () => {
  const NAME = ['', 'a%2Fb%252F%2523'];

  /** An escaped escape was built from the escape, or from itself: each on its own. */
  it('reads a delimiter back, and each escaped escape both ways, each read back first', () => {
    expect([...memberValuesOf(NAME)]).toStrictEqual([
      ['', 'a/b%2F%23'],
      ['', 'a/b%2F%2523'],
      ['', 'a/b%252F%23'],
      ['', 'a/b%252F%2523'],
    ]);
  });

  it('builds each back to the name', () => {
    for (const values of memberValuesOf(NAME)) {
      expect(values.map((value) => builtSegment(value))).toStrictEqual(NAME);
    }
  });

  it('asks for values by a path that holds each segment whole', () => {
    expect(readablePathOf(['', 'docs', 'a/b%252F'])).toBe('/docs/a%2Fb%25252F');
  });
});

/** `text` in a segment of a path, set on a URL as the parser takes a path in. */
function segmentAsked(text: string): string {
  const url = new URL('https://app.test');
  url.pathname = `/x${text}x`;
  return url.pathname.slice(2, -1);
}

/**
 * The name a path asks by for what the application named itself (`writtenNameOf`), and a segment of
 * such a name as a URL writes it (`urlSegmentOf`): held to a URL itself, which is what decides which
 * characters a path holds by their escape alone.
 */
describe('a name as a URL writes it', () => {
  /** Every ASCII character, and a few past it, as the path of a page may hold one. */
  const CHARACTERS = [
    ...Array.from({ length: 128 }, (_, code) => String.fromCodePoint(code)),
    'é',
    '記',
    '🪁',
  ].filter((character) => character !== '/');

  it('escapes a character where a URL holds it by its escape, and keeps it otherwise', () => {
    // What a URL would read as its own — drop, or end the path at — has to be escaped to be held.
    const syntax = new Set(['\t', '\n', '\r', '#', '%', '?', '\\']);
    const kept = CHARACTERS.filter((character) => !syntax.has(character));

    expect(kept.map((character) => urlSegmentOf(character))).toStrictEqual(
      kept.map((character) => segmentAsked(character)),
    );
    expect([...syntax].map((character) => urlSegmentOf(character))).toStrictEqual([
      '%09',
      '%0A',
      '%0D',
      '%23',
      '%25',
      '%3F',
      '%5C',
    ]);
  });

  it('reads back what a URL writes, in either case of hex', () => {
    for (const character of CHARACTERS) {
      const written = urlSegmentOf(`a${character}b`);

      expect(writtenNameOf(`/${written}`)).toBe(`/a${character}b`);
      expect(writtenNameOf(`/${written.toLowerCase()}`)).toBe(`/a${character.toLowerCase()}b`);
    }
  });

  /** No URL writes one of these escaped: the path is another than the page's. */
  it('leaves an escape a URL has no need of as it is written', () => {
    expect(writtenNameOf('/%64ashboard')).toBe('/%64ashboard');
    expect(writtenNameOf('/a%2Fb')).toBe('/a%2Fb');
    expect(writtenNameOf('/%40team/caf%C3%A9')).toBe('/%40team/café');
    expect(writtenNameOf('/it%27s')).toBe('/it%27s');
    expect(writtenNameOf('/robots%2Etxt')).toBe('/robots%2Etxt');
  });

  it('names nothing where an escape is no character’s, and leaves one that is no escape', () => {
    expect(writtenNameOf('/%E8%A8')).toBeUndefined();
    expect(writtenNameOf('/%FF')).toBeUndefined();
    expect(writtenNameOf('/100%')).toBe('/100%');
    expect(() => urlSegmentOf('\u{D800}')).toThrow(URIError);
  });
});

describe('the names a path may be read as', () => {
  it('is itself alone where nothing in it is escaped, with and without a slash at its end', () => {
    expect(readingsOfPath('/docs')).toStrictEqual(['/docs']);
    expect(readingsOfPath('/docs/')).toStrictEqual(['/docs/', '/docs']);
    expect(readingsOfPath('/')).toStrictEqual(['/']);
  });

  it('is the path as written, decoded whole, and by the name a member is built under', () => {
    expect(readingsOfPath('/a%2Fb%20c')).toStrictEqual(['/a%2Fb%20c', '/a/b c', '/a%2Fb c']);
    // An escaped slash at its end may be read as the one a path may end in, and as a value's.
    expect(readingsOfPath('/private%2F')).toStrictEqual(['/private%2F', '/private/', '/private']);
    expect(readingsOfPath('/100%')).toStrictEqual(['/100%']);
  });
});
