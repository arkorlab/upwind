import type { CustomRoutes } from 'next/dist/lib/load-custom-routes.js';
import type { NextRequest } from 'next/dist/server/web/spec-extension/request.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  type Application,
  type Asking,
  bothFind,
  type Found,
  FRENCH,
  HOST,
  I18N,
  removeBuilds,
  type RunBy,
} from './both-routers.ts';

/**
 * What an application with `i18n` and pages of both routers answers a request with: the page, the
 * handler or the file it finds, in which locale and with which parameters, or a redirect. It is what
 * Next.js's own server finds, whose router is asked here rather than copied.
 */

// The bridge is Cloudflare's alone, and nothing here renders through it.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const DOMAINS = {
  ...I18N,
  domains: [
    { domain: HOST, defaultLocale: 'en' },
    { domain: FRENCH, defaultLocale: 'fr' },
  ],
};

const NAMES = [
  '/',
  '/dash',
  '/dash/',
  '/dash?a=1',
  '/dash/more',
  '/lid/7',
  '/blog/one',
  '/blog/two',
  '/inner',
  '/about',
  '/pr/7',
  '/plain',
  '/written/7',
  '/written/7/',
  '/api',
  '/api/x',
  '/api/y/3',
  '/api/hello',
  '/api/items/3',
  '/api/none',
  '/hello.txt',
  '/static-docs/a.txt',
  '/none',
  '/none/',
];

/** Each name as it is, and behind a locale, two of them, and a segment that is none. */
function spelled(names: readonly string[]): string[] {
  return ['', '/en', '/fr', '/en/en', '/fr/fr', '/en/fr', '/nl'].flatMap((prefix) =>
    names.map((name) => (prefix !== '' && name === '/' ? prefix : `${prefix}${name}`)),
  );
}

const PATHS = spelled(NAMES);

function page(name: string, params = {}, query = {}): Found {
  return { page: name, params, query, headers: {} };
}

/** Where a rule sends a request, by the end of the path it is for. */
const DESTINATIONS = {
  dash: '/dash',
  root: '/',
  'lid/:id': '/lid/:id',
  blog: '/blog/one?from=rule',
  'blog/:slug': '/blog/:slug?from=:slug',
  about: '/about',
  'pr/:id': '/pr/:id',
  plain: '/plain',
  'written/:id': '/written/:id',
  api: '/api/x',
  'api/:id': '/api/y/:id',
  hello: '/api/hello',
  'items/:id': '/api/items/:id',
  file: '/hello.txt',
  none: '/none',
  // One that names a locale of its own, whoever asks.
  french: '/fr/dash',
  'french/:id': '/fr/lid/:id',
  'french-page': '/fr/about',
  inner: '/fr/inner',
  english: '/en/dash',
} as const;

const TABLES = ['beforeFiles', 'afterFiles', 'fallback'] as const;
/** What a path a rule is for begins with: a rule for every locale, and three that name their own. */
const KINDS = ['', '/api', '/own', '/both', '/kept'] as const;

/** The rewrites of a table, whose name is in the path of each. */
function rewritesIn(table: string): CustomRoutes['rewrites']['beforeFiles'] {
  return Object.entries(DESTINATIONS).flatMap(([name, destination]) => {
    const under = `${table}/${name}`;
    return [
      { source: `/${under}`, destination },
      { source: `/api/${under}`, destination },
      { source: `/fr/own/${under}`, destination: `/fr${destination}`, locale: false },
      { source: `/:own(en|fr)/both/${under}`, destination, locale: false },
      { source: `/:own(en|fr)/kept/${under}`, destination: `/:own${destination}`, locale: false },
    ];
  });
}

/**
 * The paths a rule, or a middleware handed the URL as it came, rewrites to a page the build wrote out
 * and names no locale of. The page has a file for each locale and no other name: Next.js answers with
 * the one of the request's locale, and here none is found.
 */
const WRITTEN_OUT_UNNAMED = /\/(?:both\/\w+|clone|absolute)\/(?:plain|written\/7)\/?(?:\?|$)/u;

const EVERY_REWRITE = Object.fromEntries(TABLES.map((table) => [table, rewritesIn(table)]));
const REWRITTEN = TABLES.flatMap((table) => {
  return KINDS.flatMap((kind) => {
    return ['', '/en', '/fr', '/en/en'].flatMap((prefix) => {
      return Object.keys(DESTINATIONS).map(
        (name) => `${prefix}${kind}/${table}/${name.replace(/:\w+/u, '7')}?a=1`,
      );
    });
  });
}).filter((asked) => !WRITTEN_OUT_UNNAMED.test(asked));

/** What the path of a request `rewriting` sends on begins with, by how it writes where to. */
const WRITINGS = ['/clone', '/absolute'] as const;

const WRITTEN = /^(?:\/\w\w)*\/(?<writing>clone|absolute)(?<to>\/.*)$/u;

/** A middleware that takes one of `WRITINGS` off a request's path. */
function rewriting({ nextUrl, url }: NextRequest): Response {
  const { writing, to = '/' } = WRITTEN.exec(nextUrl.pathname)?.groups ?? {};
  if (writing === undefined) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } });
  }
  const cloned = nextUrl.clone();
  cloned.pathname = to;
  return new Response(null, {
    headers: {
      'x-middleware-rewrite': writing === 'clone' ? cloned.href : new URL(to, url).href,
    },
  });
}

/** Whether a path is one of a rewrite to the page under a segment of its own for the locale. */
function isInner(asked: string): boolean {
  return asked.endsWith('/inner') && WRITINGS.some((writing) => asked.includes(writing));
}

describe('a request of an application with i18n, as Next.js answers it', () => {
  type Shape = Omit<Application, 'i18n'>;

  beforeAll(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('__NEXT_NO_MIDDLEWARE_URL_NORMALIZE', '');
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    removeBuilds();
  });

  /** Next.js 16.5 looks the App Router's routes up another way than the releases before it. */
  describe.each(['next', 'next-16-4-3'] as const)('an application with i18n, by %s', (next) => {
    it.each<readonly [string, Shape]>([
      ['as it is', {}],
      ['with a page for each locale', { app: ['/[locale]'] }],
      ['with a page that takes any path', { app: ['/[...rest]'] }],
      ['with trailingSlash', { trailingSlash: true }],
    ])('finds what Next.js finds, %s', async (_name, shape) => {
      const { byFunction, byNext } = await bothFind({ ...shape, i18n: I18N, next }, PATHS);

      expect(byFunction).toStrictEqual(byNext);
    });

    it.each([false, true])('finds it under a base path, and nothing outside: %s', async (slash) => {
      const under = PATHS.map((asked) => (asked === '/' ? '/base' : `/base${asked}`));
      const { byFunction, byNext } = await bothFind(
        { i18n: I18N, basePath: '/base', trailingSlash: slash, next },
        [...PATHS, ...under, '/base/', '/basement', '/base/base'],
      );

      expect(byFunction).toStrictEqual(byNext);
    });

    it.each([HOST, 'elsewhere.test'])('finds it on %s', async (host) => {
      const { byFunction, byNext } = await bothFind({ i18n: DOMAINS, next }, PATHS, { host });

      expect(byFunction).toStrictEqual(byNext);
    });

    /**
     * On a domain whose default locale is not the application's, Next.js finds the dynamic routes of
     * the App Router and none of its others (`foundWithout`).
     */
    it('finds every route of the App Router on a domain of its own for a locale', async () => {
      const { byFunction, byNext } = await bothFind({ i18n: DOMAINS, next }, PATHS, {
        host: FRENCH,
      });

      expect(byNext).toMatchObject({ '/dash': 'not found', '/api/x': 'not found' });
      expect(byFunction).toStrictEqual({
        ...byNext,
        '/': page('/'),
        '/dash': page('/dash'),
        '/dash?a=1': page('/dash', {}, { a: '1' }),
        '/api/x': page('/api/x'),
      });
    });
  });

  describe.each(['next', 'next-16-4-3'] as const)('the rules of one with i18n, by %s', (next) => {
    it.each<readonly [string, Shape, Asking]>([
      ['as it is', {}, {}],
      ['for a payload', {}, { rsc: true }],
      ['under a base path', { basePath: '/base' }, {}],
      ['with a page that takes any path', { app: ['/[...rest]'] }, {}],
    ])('rewrite a request to where Next.js does, %s', async (_name, shape, asking) => {
      const { basePath = '' } = shape;
      const { byFunction, byNext } = await bothFind(
        { ...shape, i18n: I18N, next, rewrites: EVERY_REWRITE },
        REWRITTEN.map((asked) => `${basePath}${asked}`),
        asking,
      );

      expect(byFunction).toStrictEqual(byNext);
    });

    it('rewrite one after another', async () => {
      const names = [
        '/dash',
        '/lid/7',
        '/about',
        '/pr/7',
        '/written/7',
        '/api/x',
        '/api/y/3',
        '/inner',
        '/seven',
      ];
      const { byFunction, byNext } = await bothFind(
        {
          i18n: I18N,
          next,
          rewrites: {
            beforeFiles: [
              { source: '/first/:path*', destination: '/second/:path*' },
              { source: '/second/french/:path*', destination: '/fr/:path*' },
              { source: '/second/:path*', destination: '/:path*' },
            ],
            afterFiles: [
              { source: '/none/:path*', destination: '/after/:path*' },
              { source: '/after/:path*', destination: '/:path*' },
            ],
            fallback: [{ source: '/:path*', destination: '/api/items/:path*' }],
          },
        },
        spelled(
          ['', '/first', '/first/french', '/second', '/none'].flatMap((prefix) =>
            names.map((name) => `${prefix}${name}`),
          ),
        ),
      );

      expect(byFunction).toStrictEqual(byNext);
    });

    it.each([HOST, FRENCH])(
      'redirect it, and answer it under their headers, on %s',
      async (host) => {
        const { byFunction, byNext } = await bothFind(
          {
            i18n: DOMAINS,
            next,
            headers: [
              { source: '/lid/:path*', headers: [{ key: 'x-rule-lid', value: ':path*' }] },
              { source: '/api/:path*', headers: [{ key: 'x-rule-api', value: '1' }] },
              { source: '/fr/:path*', locale: false, headers: [{ key: 'x-rule-fr', value: '1' }] },
              { source: '/pr/:id', headers: [{ key: 'x-rule-pr', value: ':id' }] },
            ],
            redirects: [
              { source: '/old', destination: '/dash', permanent: false },
              { source: '/old/:id', destination: '/pr/:id', permanent: true },
              { source: '/api/old/:id', destination: '/api/y/:id', permanent: false },
              {
                source: '/away/:path*',
                destination: 'https://other.test/:path*',
                permanent: false,
              },
              { source: '/fr/ancien', destination: '/fr/about', permanent: false, locale: false },
            ],
          },
          spelled([
            '/old',
            '/old/7',
            '/api/old/7',
            '/away/a/b',
            '/ancien',
            '/lid/7',
            '/pr/7',
            '/about',
            '/written/7',
            '/api/y/3',
            '/api/items/3',
            '/none',
          ]),
          { host },
        );

        expect(byFunction).toStrictEqual(byNext);
      },
    );
  });

  describe.each<RunBy>(['function', 'edge'])('a middleware the %s runs', (runBy) => {
    const asked = spelled(
      ['', ...WRITINGS, ...WRITINGS.map((writing) => `${writing}/fr`)].flatMap((writing) =>
        NAMES.map((name) => `${writing}${name}`),
      ),
    ).filter((path) => !isInner(path));

    it.each<readonly [string, Shape]>([
      ['as it is', {}],
      ['before 16.5', { next: 'next-16-4-3' }],
      ['with a page that takes any path', { app: ['/[...rest]'] }],
      ['for a URL it is handed as it came', { skipProxyUrlNormalize: true }],
    ])('rewrites a request to where Next.js does, %s', async (_name, shape) => {
      const { byFunction, byNext } = await bothFind(
        { ...shape, i18n: I18N, middleware: rewriting },
        shape.skipProxyUrlNormalize === true
          ? asked.filter((path) => !WRITTEN_OUT_UNNAMED.test(path))
          : asked,
        { runBy },
      );

      expect(byFunction).toStrictEqual(byNext);
    });

    /**
     * Next.js tells its router whether the default locale in front of a rewrite is one the middleware
     * wrote. Here that is not told, and a page is found by either reading of it (`rewriteReading`).
     */
    it('finds a page behind the default locale it may have written, or not', async () => {
      const inner = page('/[locale]/inner', { locale: 'en' });
      const { byFunction, byNext } = await bothFind(
        { i18n: I18N, middleware: rewriting },
        ['/absolute/en/dash', '/absolute/en/lid/7', '/absolute/en/inner', '/absolute/inner'],
        { runBy },
      );

      expect(byNext).toStrictEqual({
        '/absolute/en/dash': 'not found',
        '/absolute/en/lid/7': 'not found',
        '/absolute/en/inner': inner,
        '/absolute/inner': 'not found',
      });
      expect(byFunction).toStrictEqual({
        '/absolute/en/dash': page('/dash'),
        '/absolute/en/lid/7': page('/lid/[id]', { id: '7' }),
        '/absolute/en/inner': inner,
        '/absolute/inner': inner,
      });
    });
  });
});
