import { afterEach, describe, expect, it, vi } from 'vitest';

import { behindLocale, withoutLocaleAsked } from '../src/request/matcher-locale.ts';

/** The end Next.js 16.5 gives a matcher of any path but the root (`getMiddlewareMatchers`). */
const END = String.raw`(\.json|\.rsc|\.segments\/.+\.segment\.rsc)?[\/#\?]?$`;
const DATA = String.raw`(?:\/(_next\/data\/[^/]{1,}))?`;
const LOCALE = String.raw`(?:\/((?!_next\/)[^/.]{1,}))`;
/** Each path a matcher names, as Next.js compiles it. */
const NAMED = {
  '/dashboard/:path*': String.raw`\/dashboard(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?${END}`,
  '/((?!api|_next/static|_next/image|favicon.ico).*)': String.raw`(?:\/((?!api|_next\/static|_next\/image|favicon.ico).*))${END}`,
  '/:path*': String.raw`(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?${END}`,
  '/': String.raw`(|\.json|\/?index|\/?index\.json|\/?index(?:\.rsc|\.segments\/.+\.segment\.rsc))?[\/#\?]?$`,
};
type Source = keyof typeof NAMED;
const SOURCES = Object.keys(NAMED) as Source[];

function asksForLocale(source: Source, basePath = ''): string {
  const base = basePath.replaceAll('/', String.raw`\/`);
  return `^${base}${DATA}${LOCALE}${NAMED[source]}`;
}

/** Paths as the router has them: behind a locale, or under `_next/`, where it puts none. */
const PATHS = [
  '/en',
  '/en/',
  '/fr/dashboard',
  '/en/dashboard/',
  '/en/dashboard/a/b',
  '/en/dashboards',
  '/en/dashbo%61rd',
  '/en/api/keys',
  '/en/about',
  '/en/index',
  '/en/favicon.ico',
  '/en/dashboard.rsc',
  '/en/dashboard/a.segments/_tree.segment.rsc',
  '/en//dashboard',
  '//dashboard',
  '/logo.svg',
  '/_next/image',
  '/_next/static/chunks/a.js',
  '/_next/static/dashboard/a.js',
  '/_next/data/b/en.json',
  '/_next/data/b/en/index.json',
  '/_next/data/b/en/dashboard.json',
  '/_next/data/b/en/dashboard/a.json',
  '/_next/data/b/en/api/keys.json',
  '/_next/data/b',
  '/_next/data/b.json',
  '/assets/_next/static/chunks/a.js',
  '/assets/logo',
];

describe('a matcher past the locale it asks for', () => {
  it.each(SOURCES)('holds for what the whole of it holds for: %s', (source) => {
    for (const basePath of ['', '/shop']) {
      const whole = asksForLocale(source, basePath);
      const past = withoutLocaleAsked(whole);
      const judged = PATHS.map((path) => {
        const pathname = `${basePath}${path}`;
        const rest = behindLocale(basePath, pathname);
        return [
          pathname,
          // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- as Next.js compiles them
          new RegExp(whole).test(pathname),
          // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
          rest !== undefined && new RegExp(past!).test(rest),
        ] as const;
      });

      expect(judged.filter(([, held, now]) => held !== now)).toStrictEqual([]);
      expect(judged.some(([, held]) => held)).toBe(true);
    }
  });

  it('is asked of no path outside the base path', () => {
    const past = withoutLocaleAsked(asksForLocale('/dashboard/:path*', '/shop'))!;
    const holds = (pathname: string): boolean => {
      const rest = behindLocale('/shop', pathname);
      // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
      return rest !== undefined && new RegExp(past).test(rest);
    };

    expect(holds('/shop/en/dashboard')).toBe(true);
    expect(holds('/en/dashboard')).toBe(false);
    expect(holds('/shopping/en/dashboard')).toBe(false);
  });
});

/**
 * Next.js 16.4 and later end each matcher with the payloads a page has, which the edge affords by
 * trying the matcher without them, and does only where nothing in it looks past what it takes. The
 * locale's group does: a request any matcher covered was refused, whatever its length, and went to the
 * application's Function whole.
 */
describe('a matcher tried by the edge', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it.each([1, 20, 200])('is judged on a path of %i segments and more', async (segments) => {
    const { budgetPatterns, createPatternBudget } =
      await import('../src/request/pattern-budget.ts');
    const { middlewareRuns } = await import('../src/paas/middleware-runs.ts');
    const long = `/${'section/'.repeat(segments)}page`;
    const runs = (source: Source, path: string): boolean => {
      const allowance = createPatternBudget();
      budgetPatterns(() => allowance);
      return middlewareRuns(
        {
          localeRouting: { basePath: '', locales: ['en', 'fr'], defaultLocale: 'en' },
          middleware: { matchers: [{ sourceRegex: asksForLocale(source) }] },
          pagesDataPrefix: '/_next/data/b',
          routesAsWritten: true,
        },
        new URL(path, 'https://app.example'),
        new Headers(),
      );
    };

    expect(runs('/dashboard/:path*', long)).toBe(false);
    expect(runs('/dashboard/:path*', `/dashboard${long}`)).toBe(true);
    expect(runs('/dashboard/:path*', `/fr/dashboard${long}`)).toBe(true);
    expect(runs('/:path*', long)).toBe(true);
    expect(runs('/', `/en${long}`)).toBe(false);
  });
});
