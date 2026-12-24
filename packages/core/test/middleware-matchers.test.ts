import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MiddlewareMatcher } from '../src/manifest/index.ts';
import {
  type MatcherLocales,
  matcherLocalesOf,
  matcherLocalesOfConfig,
} from '../src/paas/matcher-locales.ts';
import { matchersCover, middlewareApplies } from '../src/paas/middleware-matchers.ts';

/** The end Next.js 16.5 gives a matcher of any path but the root (`getMiddlewareMatchers`). */
const END = String.raw`(\.json|\.rsc|\.segments\/.+\.segment\.rsc)?[\/#\?]?$`;
const DATA = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?`;
const LOCALE = String.raw`(?:\/((?!_next\/)[^/.]{1,}))`;
/** `/`, `/dashboard/:path*` and the catch-all of Next.js's own documentation, without `i18n`. */
const DASHBOARD = String.raw`\/dashboard(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?${END}`;
const CATCH_ALL = String.raw`(?:\/((?!api|_next\/static|_next\/image|favicon.ico).*))${END}`;
const ROOT = String.raw`(|\.json|\/?index|\/?index\.json|\/?index(?:\.rsc|\.segments\/.+\.segment\.rsc))?[\/#\?]?$`;
const API = String.raw`\/api(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?${END}`;

/** Each as Next.js compiles it for an application with `i18n`, asking for a locale. */
function asksForLocale(path: string): MiddlewareMatcher {
  return { sourceRegex: `${DATA}${LOCALE}${path}` };
}
/** And as it compiles one that says `locale: false`, or one of an application without `i18n`. */
function asWritten(path: string): MiddlewareMatcher {
  return { sourceRegex: `${DATA}${path}` };
}

const I18N = matcherLocalesOfConfig({
  basePath: '',
  i18n: { locales: ['en', 'fr', 'nl-NL'], defaultLocale: 'en' },
});

function runs(
  matcher: MiddlewareMatcher,
  path: string,
  locales: MatcherLocales | undefined = I18N,
  origin = 'https://app.example',
): boolean {
  return middlewareApplies([matcher], new URL(path, origin), new Headers(), locales);
}

/** In an application without `i18n`. */
function runsPlain(matcher: MiddlewareMatcher, path: string): boolean {
  return middlewareApplies([matcher], new URL(path, 'https://app.example'), new Headers());
}

describe('a matcher that asks for a locale', () => {
  it.each(['/dashboard', '/dashboard/a/b', '/dashboard/', '/DASHBOARD/a', '/dashbo%61rd'])(
    'covers %s, which names none, under the default one',
    (path) => {
      expect(runs(asksForLocale(DASHBOARD), path)).toBe(true);
    },
  );

  it.each(['/en/dashboard', '/fr/dashboard/a', '/NL-nl/dashboard'])(
    'covers %s under the locale it names, in any case',
    (path) => {
      expect(runs(asksForLocale(DASHBOARD), path)).toBe(true);
    },
  );

  it('covers no path whose first segment is no locale of the application', () => {
    expect(runs(asksForLocale(DASHBOARD), '/blog/dashboard')).toBe(false);
    expect(runs(asksForLocale(DASHBOARD), '/de/dashboard')).toBe(false);
    expect(runs(asksForLocale(DASHBOARD), '/en/fr/dashboard')).toBe(false);
  });

  /** Next.js puts the default locale in front of an `/api` route's path as well. */
  it('covers an /api route', () => {
    expect(runs(asksForLocale(API), '/api/items/1')).toBe(true);
    expect(runs(asksForLocale(API), '/en/api/items/1')).toBe(true);
    expect(runs(asksForLocale(API), '/items/1')).toBe(false);
  });

  it('leaves out what its own path excludes, with or without the locale', () => {
    for (const path of ['/pricing', '/fr/pricing', '/en/blog/a']) {
      expect(runs(asksForLocale(CATCH_ALL), path)).toBe(true);
    }
    for (const path of ['/api/keys', '/en/api/keys', '/favicon.ico']) {
      expect(runs(asksForLocale(CATCH_ALL), path)).toBe(false);
    }
  });

  /** Next.js's router has the root as `/en`, and `@next/routing` as `/en/`. */
  it('covers the root wherever either router has it covered', () => {
    expect(runs(asksForLocale(ROOT), '/')).toBe(true);
    expect(runs(asksForLocale(ROOT), '/fr')).toBe(true);
    expect(runs(asksForLocale(CATCH_ALL), '/')).toBe(true);
    expect(runs(asksForLocale(DASHBOARD), '/')).toBe(false);
  });

  it('covers no path that begins with two slashes as the root', () => {
    expect(runs(asksForLocale(ROOT), 'https://app.example//admin')).toBe(false);
  });

  it('is tried on nothing under _next but the page a data request names', () => {
    expect(runs(asksForLocale(CATCH_ALL), '/_next/static/chunks/a.js')).toBe(false);
    expect(runs(asksForLocale(CATCH_ALL), '/_next/image')).toBe(false);
    expect(runs(asksForLocale(DASHBOARD), '/_next/data/build/en/dashboard/a.json')).toBe(true);
    expect(runs(asksForLocale(DASHBOARD), '/_next/data/build/dashboard.json')).toBe(true);
    expect(runs(asksForLocale(DASHBOARD), '/_next/data/build/en/about.json')).toBe(false);
    expect(runs(asksForLocale(ROOT), '/_next/data/build/fr.json')).toBe(true);
    expect(runs(asksForLocale(CATCH_ALL), '/_next/data/build/en/api/keys.json')).toBe(false);
  });

  it('is tried behind the base path', () => {
    const locales = { ...I18N, basePath: '/shop', defaults: ['en'] };
    const matcher = { sourceRegex: String.raw`^\/shop${DATA.slice(1)}${LOCALE}${DASHBOARD}` };

    expect(runs(matcher, '/shop/dashboard/a', locales)).toBe(true);
    expect(runs(matcher, '/shop/fr/dashboard/a', locales)).toBe(true);
    expect(runs(matcher, '/shop/blog/dashboard', locales)).toBe(false);
    expect(runs(matcher, '/dashboard/a', locales)).toBe(false);
    expect(runs(matcher, '/shopping/dashboard/a', locales)).toBe(false);
  });

  /** The asset prefix's own first segment is what the group takes for a locale. */
  it('runs no middleware for a script under the asset prefix it leaves out under _next', () => {
    const locales = { ...I18N, basePath: '', defaults: ['en'], assetPrefix: '/assets' };

    expect(runs(asksForLocale(CATCH_ALL), '/assets/_next/static/chunks/a.js', locales)).toBe(false);
    expect(runs(asksForLocale(CATCH_ALL), '/assets/logo', locales)).toBe(true);
  });
});

describe('a matcher that asks for no locale', () => {
  it('is tried on the path as it came and under the default locale', () => {
    const english = asWritten(String.raw`\/en\/dashboard${END}`);

    expect(runs(asWritten(API), '/api/items/1')).toBe(true);
    expect(runs(asWritten(API), '/en/api/items/1')).toBe(false);
    expect(runs(english, '/dashboard')).toBe(true);
    expect(runs(english, '/en/dashboard')).toBe(true);
    expect(runs(english, '/fr/dashboard')).toBe(false);
  });

  it('is tried under the default locale of the domain a request came on', () => {
    const french = asWritten(String.raw`\/fr\/dashboard${END}`);
    const i18n = {
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      domains: [{ domain: 'example.fr:3000', defaultLocale: 'fr' }],
    };
    const locales = matcherLocalesOfConfig({ basePath: '', i18n });

    expect(runs(french, '/dashboard', locales, 'https://example.fr')).toBe(true);
    expect(runs(french, '/dashboard', locales, 'https://example.com')).toBe(false);
    // A manifest from before it said which domain has which default is read under each of them.
    expect(runs(french, '/dashboard', { ...locales!, domains: undefined })).toBe(true);
    // And so is a route, which may be asked for on any host.
    expect(matchersCover([french], { pathname: '/dashboard' }, locales)).toBe(true);
  });

  it('is tried on the path as it came alone, in an application without i18n', () => {
    expect(runsPlain(asWritten(DASHBOARD), '/dashboard')).toBe(true);
    expect(runsPlain(asWritten(DASHBOARD), '/en/dashboard')).toBe(false);
  });
});

/** Next.js's own server minds case, and `@next/routing` does not. */
describe('a matcher that excludes a name', () => {
  it('covers the name in another case, which it does not exclude', () => {
    expect(runsPlain(asWritten(CATCH_ALL), '/API/keys')).toBe(true);
    expect(runsPlain(asWritten(CATCH_ALL), '/%41PI/keys')).toBe(true);
    expect(runs(asksForLocale(CATCH_ALL), '/en/Api/keys')).toBe(true);
    expect(runsPlain(asWritten(CATCH_ALL), '/api/keys')).toBe(false);
  });

  it('covers what a negated set leaves out in one case alone', () => {
    expect(runsPlain({ sourceRegex: '^/[^x]+$' }, '/X')).toBe(true);
    expect(runsPlain({ sourceRegex: '^/[^x]+$' }, '/x')).toBe(false);
    expect(runsPlain({ sourceRegex: '^/.+(?<!x)$' }, '/aX')).toBe(true);
  });
});

describe('a matcher tried by the edge', () => {
  afterEach(() => {
    vi.resetModules();
  });

  /** The look-ahead that asks for a locale kept such a matcher from being split (`matcherHolds`). */
  it('covers a path of any length within what a request is allowed', async () => {
    const { budgetPatterns, createPatternBudget } =
      await import('../src/request/pattern-budget.ts');
    const { middlewareApplies: applies } = await import('../src/paas/middleware-matchers.ts');
    const allowance = createPatternBudget();
    budgetPatterns(() => allowance);
    const long = `/${'section/'.repeat(20)}page`;
    const asked = (path: string): boolean => {
      return applies(
        [asksForLocale(DASHBOARD)],
        new URL(path, 'https://app.example'),
        new Headers(),
        I18N,
      );
    };

    expect(asked(long)).toBe(false);
    expect(asked(`/dashboard${long}`)).toBe(true);
    expect(asked(`/fr/dashboard${long}`)).toBe(true);
  });
});

describe('matcherLocalesOf', () => {
  const locales = ['en', 'fr'];

  it('reads what a manifest has said of its locales since before its matchers were tried by them', () => {
    const published = {
      middleware: { matchers: [asksForLocale(DASHBOARD)] },
      staticFileLocales: { basePath: '', locales: ['en'] },
      spelledPrefix: { basePath: '', locales },
    };

    expect(matcherLocalesOf({})).toBeUndefined();
    expect(runs(asksForLocale(DASHBOARD), '/dashboard', matcherLocalesOf(published))).toBe(true);
    expect(runs(asksForLocale(DASHBOARD), '/fr/dashboard', matcherLocalesOf(published))).toBe(true);
    expect(runs(asksForLocale(DASHBOARD), '/x/dashboard', matcherLocalesOf(published))).toBe(false);
  });

  it('covers a path under any first segment where a manifest names no locales', () => {
    const published = { staticFileLocales: { basePath: '', locales: ['en'] } };

    expect(runs(asksForLocale(DASHBOARD), '/dashboard', matcherLocalesOf(published))).toBe(true);
    expect(runs(asksForLocale(DASHBOARD), '/fr/dashboard', matcherLocalesOf(published))).toBe(true);
  });
});
