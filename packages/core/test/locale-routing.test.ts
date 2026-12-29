import { describe, expect, it } from 'vitest';

import {
  type LocaleRouting,
  localeOfPath,
  rulePathname,
  rulePathnamesOf,
  urlAt,
} from '../src/request/locale-routing.ts';

/**
 * The path Next.js's router matches its rules on in an application with `i18n`, as `resolveRoutes`
 * makes it (`server/lib/router-utils/resolve-routes.ts`, 16.5): with the default locale put in front
 * of a path that names none, and for a rule `next build` writes itself taken out again.
 */

const ROUTING: LocaleRouting = {
  basePath: '',
  locales: ['en', 'ja', 'pt-BR'],
  defaultLocale: 'en',
};

function pathnamesOf(path: string, routing: LocaleRouting = ROUTING, host = 'app.example') {
  return rulePathnamesOf(routing, new URL(path, `https://${host}`));
}

describe('the path a request is routed by in an application with i18n', () => {
  it.each([
    { path: '/', routed: '/en', internal: '/' },
    { path: '/members.txt', routed: '/en/members.txt', internal: '/members.txt' },
    { path: '/about/', routed: '/en/about/', internal: '/about/' },
    // The default locale named is the page's path as it stands, and comes out for a rule of its own.
    { path: '/en', routed: '/en', internal: '/' },
    { path: '/en/about', routed: '/en/about', internal: '/about' },
    { path: '/ja', routed: '/ja', internal: '/ja' },
    { path: '/ja/about', routed: '/ja/about', internal: '/ja/about' },
    // An API route is behind it as well, whose path no locale is served under.
    { path: '/api/hello', routed: '/en/api/hello', internal: '/api/hello' },
    // Next.js names a locale in any case, and leaves the path as it was asked for.
    { path: '/JA/about', routed: '/JA/about', internal: '/JA/about' },
    { path: '/EN/about', routed: '/EN/about', internal: '/about' },
    { path: '/pt-br/about', routed: '/pt-br/about', internal: '/pt-br/about' },
    // No locale, whatever it begins with.
    { path: '/english', routed: '/en/english', internal: '/english' },
    { path: '/%E6%97%A5', routed: '/en/%E6%97%A5', internal: '/%E6%97%A5' },
    // What is under `_next/` has none; what begins with its name does.
    { path: '/_next/static/a.js', routed: '/_next/static/a.js', internal: '/_next/static/a.js' },
    { path: '/_next/image', routed: '/_next/image', internal: '/_next/image' },
    { path: '/_nextish', routed: '/en/_nextish', internal: '/_nextish' },
  ])('is $routed for $path, and $internal for a rule of the build', ({ path, ...expected }) => {
    expect(pathnamesOf(path)).toStrictEqual(expected);
  });

  it.each([
    { path: '/docs', routed: '/docs/en', internal: '/docs' },
    { path: '/docs/', routed: '/docs/en', internal: '/docs' },
    { path: '/docs/about', routed: '/docs/en/about', internal: '/docs/about' },
    { path: '/docs/en/about', routed: '/docs/en/about', internal: '/docs/about' },
    { path: '/docs/ja', routed: '/docs/ja', internal: '/docs/ja' },
    { path: '/docs/_next/static/a.js', routed: '/docs/_next/static/a.js' },
    // Not under the base path: behind the locale at the root, where no page is.
    { path: '/about', routed: '/en/about', internal: '/about' },
    { path: '/docsish', routed: '/en/docsish', internal: '/docsish' },
  ])('is $routed for $path under a base path', ({ path, routed, internal = routed }) => {
    expect(pathnamesOf(path, { ...ROUTING, basePath: '/docs' })).toStrictEqual({
      routed,
      internal,
    });
  });

  /**
   * Next.js takes the asset prefix off before it looks for a locale, and leaves the path as it was
   * asked for where what is left is under `_next/`: a rule the locale is in front of holds of none.
   */
  it.each([
    { path: '/assets/_next/static/a.js', routed: '/assets/_next/static/a.js' },
    { path: '/assets/ja/pic.png', routed: '/assets/ja/pic.png' },
    // Under the prefix and neither: behind the locale, the prefix gone from the path.
    { path: '/assets/pic.png', routed: '/en/pic.png' },
    { path: '/pic.png', routed: '/en/pic.png' },
  ])('is $routed for $path with an asset prefix', ({ path, routed }) => {
    expect(pathnamesOf(path, { ...ROUTING, assetPrefix: '/assets' }).routed).toBe(routed);
  });

  it('looks for the asset prefix on a path outside the base path alone', () => {
    const routing = { ...ROUTING, basePath: '/docs', assetPrefix: '/docs/assets' };

    expect(pathnamesOf('/docs/assets/_next/static/a.js', routing).routed).toBe(
      '/docs/en/assets/_next/static/a.js',
    );
  });

  /** Where the application keeps the slash, the router puts it back on a path it wrote anew. */
  it('keeps the slash of the root where the application keeps its slashes', () => {
    const routing = { ...ROUTING, trailingSlash: true };

    expect(pathnamesOf('/', routing)).toStrictEqual({ routed: '/en/', internal: '/' });
    expect(pathnamesOf('/about/', routing)).toStrictEqual({
      routed: '/en/about/',
      internal: '/about/',
    });
    expect(pathnamesOf('/about', routing)).toStrictEqual({
      routed: '/en/about',
      internal: '/about',
    });
    expect(pathnamesOf('/docs/', { ...routing, basePath: '/docs' })).toStrictEqual({
      routed: '/docs/en/',
      internal: '/docs/',
    });
  });

  /** A domain names its own default locale, on whatever port and in whatever case it is asked. */
  it('is behind the default locale of the host it is asked on', () => {
    const routing = {
      ...ROUTING,
      domains: [
        { domain: 'example.jp', defaultLocale: 'ja' },
        { domain: 'Example.br', defaultLocale: 'pt-BR' },
      ],
    };

    expect(pathnamesOf('/about', routing, 'example.jp')).toStrictEqual({
      routed: '/ja/about',
      internal: '/about',
    });
    expect(pathnamesOf('/ja/about', routing, 'example.jp:8080').internal).toBe('/about');
    expect(pathnamesOf('/en/about', routing, 'example.jp').internal).toBe('/en/about');
    expect(pathnamesOf('/about', routing, 'example.br').routed).toBe('/pt-BR/about');
    expect(pathnamesOf('/about', routing, 'www.example.jp').routed).toBe('/en/about');
  });

  it('is its own in an application without i18n', () => {
    expect(rulePathnamesOf(undefined, new URL('https://app.example/ja/about'))).toStrictEqual({
      routed: '/ja/about',
      internal: '/ja/about',
    });
  });

  it('is the one without the default locale for a rule next build wrote', () => {
    const pathnames = pathnamesOf('/about');

    expect(rulePathname({}, pathnames)).toBe('/en/about');
    expect(rulePathname({ internal: undefined }, pathnames)).toBe('/en/about');
    expect(rulePathname({ internal: true }, pathnames)).toBe('/about');
  });
});

describe('the locale a path names', () => {
  it.each([
    { path: '/ja/about', expected: { pathname: '/about', locale: 'ja' } },
    { path: '/ja', expected: { pathname: '/', locale: 'ja' } },
    { path: '/JA/', expected: { pathname: '/', locale: 'ja' } },
    { path: '/about/ja', expected: { pathname: '/about/ja' } },
    { path: '/', expected: { pathname: '/' } },
    { path: '//ja', expected: { pathname: '//ja' } },
  ])('is read off the first segment of $path', ({ path, expected }) => {
    expect(localeOfPath(path, ROUTING.locales)).toStrictEqual(expected);
  });
});

describe('a request at another path of its host', () => {
  it('keeps everything else, and is the same one at its own', () => {
    const url = new URL('https://app.example:8080/about?tab=a%20b');

    expect(urlAt(url, '/about')).toBe(url);
    expect(urlAt(url, '/en/about').href).toBe('https://app.example:8080/en/about?tab=a%20b');
    expect(url.pathname).toBe('/about');
  });
});
