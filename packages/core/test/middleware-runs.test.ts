import { describe, expect, it } from 'vitest';

import { type MiddlewareMatching, middlewareRuns } from '../src/paas/middleware-runs.ts';

/**
 * Whether an application's middleware runs for a request, judged at the edge by the manifest.
 *
 * The matcher is as `next build` writes `matcher: '/((?!public).*)'` or `'/members.txt'` with `i18n`:
 * behind a locale (`getMiddlewareMatchers`, 16.5), which is where Next.js's router has put the
 * request by the time it asks.
 */
const LOCALIZED = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))`;
const MEMBERS = String.raw`${LOCALIZED}\/members\.txt(\.json)?[\/#\?]?$`;
const EVERY_PAGE = String.raw`${LOCALIZED}(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?(\.json)?[\/#\?]?$`;

function runs(
  manifest: MiddlewareMatching,
  path: string,
  { host = 'site.example', headers = {} }: { host?: string; headers?: HeadersInit } = {},
): boolean {
  return middlewareRuns(manifest, new URL(path, `https://${host}`), new Headers(headers));
}

const LOCALES = { basePath: '', locales: ['en', 'ja'], defaultLocale: 'en' };

function guarding(sourceRegex: string, fields: Partial<MiddlewareMatching> = {}) {
  return {
    localeRouting: LOCALES,
    routesAsWritten: true as const,
    middleware: { matchers: [{ sourceRegex }] },
    ...fields,
  };
}

describe('whether a middleware runs in an application with i18n', () => {
  it('is asked of a file of public/ as of the page behind the default locale', () => {
    const members = guarding(MEMBERS);

    expect(runs(members, '/members.txt')).toBe(true);
    expect(runs(members, '/ja/members.txt')).toBe(true);
    expect(runs(members, '/en/members.txt')).toBe(true);
    expect(runs(members, '/other.txt')).toBe(false);
    expect(runs(members, '/ja/deep/members.txt')).toBe(false);
  });

  it('is asked of every page and file a matcher over every path covers, and of none under _next', () => {
    const everything = guarding(EVERY_PAGE);

    expect(runs(everything, '/')).toBe(true);
    expect(runs(everything, '/pic.png')).toBe(true);
    expect(runs(everything, '/api/hello')).toBe(true);
    expect(runs(everything, '/_next/image?url=%2Fpic.png')).toBe(false);
    expect(runs(everything, '/_next/static/a.js')).toBe(false);
  });

  it('is asked behind the default locale of the host', () => {
    const matcher = String.raw`^\/ja\/members\.txt$`;
    const domains = [{ domain: 'example.jp', defaultLocale: 'ja' }];
    const japanese = guarding(matcher, { localeRouting: { ...LOCALES, domains } });

    expect(runs(japanese, '/members.txt')).toBe(false);
    expect(runs(japanese, '/members.txt', { host: 'example.jp' })).toBe(true);
  });

  it('is asked of a page’s data that names no locale as of the page behind the default one', () => {
    const ROOT = String.raw`${LOCALIZED}(\.json)?[\/#\?]?$`;
    const root = guarding(ROOT, { pagesDataPrefix: '/_next/data/b' });

    expect(runs(root, '/_next/data/b/index.json')).toBe(true);
    expect(runs(root, '/_next/data/b/ja.json')).toBe(true);
    expect(runs(root, '/_next/data/b/dashboard.json')).toBe(false);
    expect(runs(root, '/_next/data/b/ja/dashboard.json')).toBe(false);
  });

  it('judges the conditions of a matcher on the request as it came', () => {
    const matching = guarding(MEMBERS, {
      middleware: {
        matchers: [
          {
            sourceRegex: MEMBERS,
            missing: [{ type: 'cookie', key: 'session' }],
            has: [{ type: 'query', key: 'v', value: '2' }],
          },
        ],
      },
    });

    expect(runs(matching, '/members.txt?v=2')).toBe(true);
    expect(runs(matching, '/members.txt')).toBe(false);
    expect(runs(matching, '/members.txt?v=2', { headers: { cookie: 'session=1' } })).toBe(false);
  });
});

/**
 * `{ source: '/api/:path*', locale: false }` is what Next.js's documentation shows for it. Its server
 * has the default locale in front of the path by then, and never runs that one; what it guarded was
 * guarded on every version before.
 */
describe('whether a middleware runs by a matcher that names no locale', () => {
  const REST = String.raw`(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?(\.json)?[\/#\?]?$`;
  const DATA = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?`;

  it('is asked of the path as it came, and of it behind the default locale', () => {
    const api = guarding(String.raw`${DATA}\/api${REST}`);
    const english = guarding(String.raw`${DATA}\/en\/dashboard${REST}`);

    expect(runs(api, '/api/items/1')).toBe(true);
    expect(runs(api, '/api')).toBe(true);
    expect(runs(api, '/en/api/items/1')).toBe(false);
    expect(runs(api, '/items/1')).toBe(false);
    expect(runs(english, '/dashboard')).toBe(true);
    expect(runs(english, '/en/dashboard/a')).toBe(true);
    expect(runs(english, '/ja/dashboard')).toBe(false);
  });

  it('is asked of a page’s data as it came', () => {
    const plain = guarding(String.raw`${DATA}\/dashboard${REST}`, {
      pagesDataPrefix: '/_next/data/b',
    });

    expect(runs(plain, '/_next/data/b/dashboard.json')).toBe(true);
    expect(runs(plain, '/_next/data/b/about.json')).toBe(false);
  });

  it('is judged with its conditions', () => {
    const sourceRegex = String.raw`${DATA}\/api${REST}`;
    const matcher = { sourceRegex, has: [{ type: 'header' as const, key: 'authorization' }] };
    const api = guarding(sourceRegex, { middleware: { matchers: [matcher] } });

    expect(runs(api, '/api/items', { headers: { authorization: 'Bearer a' } })).toBe(true);
    expect(runs(api, '/api/items')).toBe(false);
  });

  it('asks no other of the path as it came, whose first segment it took for a locale', () => {
    const butApi = guarding(String.raw`${LOCALIZED}(?:\/((?!api).*))?(\.json)?[\/#\?]?$`);

    expect(runs(butApi, '/api/keys')).toBe(false);
    expect(runs(butApi, '/keys')).toBe(true);
  });
});

/**
 * A manifest from before it said how its router puts a locale in front of a path says which locales
 * are a default one (`staticFileLocales`), though not of which host: it is asked behind each. Asked
 * where Next.js would not have, a middleware lets the request through; never asked, it guards nothing.
 */
describe('whether a middleware runs by a manifest from before it named the locales', () => {
  const older: MiddlewareMatching = {
    ...guarding(MEMBERS, { localeRouting: undefined }),
    spelledPrefix: { basePath: '', locales: ['en', 'ja'] },
    staticFileLocales: { basePath: '', locales: ['en'] },
  };

  it('is asked behind every default locale', () => {
    expect(runs(older, '/members.txt')).toBe(true);
    expect(runs(older, '/ja/members.txt')).toBe(true);
    expect(runs(older, '/other.txt')).toBe(false);
  });

  it('is asked of a domain’s own default locale on any host', () => {
    const matcher = String.raw`^\/ja\/members\.txt$`;
    const middleware = { matchers: [{ sourceRegex: matcher }] };
    const domains = { basePath: '', locales: ['en', 'ja'] };

    expect(runs({ ...older, middleware }, '/members.txt')).toBe(false);
    expect(runs({ ...older, middleware, staticFileLocales: domains }, '/members.txt')).toBe(true);
  });
});

describe('whether a middleware runs in an application without i18n', () => {
  it('is asked of the path as it came', () => {
    const manifest = guarding(String.raw`^\/members\.txt$`, { localeRouting: undefined });

    expect(runs(manifest, '/members.txt')).toBe(true);
    expect(runs(manifest, '/MEMBERS.txt')).toBe(false);
    expect(runs({ ...manifest, routesAsWritten: undefined }, '/MEMBERS.txt')).toBe(true);
    expect(runs({ ...manifest, middleware: undefined }, '/members.txt')).toBe(false);
  });
});
