import type { Entrypoint, Route, Routing, StaticFile } from '@stayingupwind/core/bundle';
import { describe, expect, it, vi } from 'vitest';

import { escapedNameOf } from '../src/name-spellings.ts';
import { routingOf, untraced } from '../src/resolve-request.ts';
import { pathnamesFor, routingCandidates, routingTables } from '../src/routing.ts';
import {
  entrypointKindOf,
  entrypointsByPathname,
  routerPathnames,
  type Store,
} from '../src/store.ts';

// Exercise the installed router. No request here invokes a handler.
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const FIRST = '/one';
const SECOND = '/two';
const DATA = '/_next/data/build/one.json';
const HEADER: Route = { sourceRegex: '^/one$', headers: { 'x-page': 'one' } };
const INTERNAL: Route = {
  sourceRegex: '^/one/$',
  priority: true,
  status: 308,
  headers: { Location: FIRST },
};
const REWRITE: Route = { sourceRegex: '^/one$', destination: SECOND };
const PAGES: Entrypoint[] = [
  { id: 'one', pathname: FIRST, kind: 'pages' },
  { id: 'two', pathname: SECOND, kind: 'pages' },
  { id: 'data', pathname: DATA, kind: 'pages' },
  { id: 'café', pathname: '/café', kind: 'pages' },
];

function deployment(
  rules: Partial<Routing> = {},
  entrypoints = PAGES,
  staticFiles: StaticFile[] = [],
): Store {
  const routing = {
    beforeMiddleware: [],
    middlewareMatchers: [],
    beforeFiles: [],
    afterFiles: [],
    dynamicRoutes: [],
    onMatch: [],
    fallback: [],
    shouldNormalizeNextData: true,
    ...rules,
  };
  const manifest = {
    buildId: 'build',
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
    },
    entrypoints,
    prerenders: [],
    staticFiles,
    routing,
  };
  return {
    manifest,
    ...routerPathnames(manifest),
    dynamicRoutes: routing.dynamicRoutes,
    prerendersByPathname: new Map(),
    staticFiles: new Map(staticFiles.map((file) => [file.pathname, file])),
  } as unknown as Store;
}

function url(path: string): URL {
  return new URL(path, 'https://app.test');
}

function resolve(store: Store, path: string) {
  return routingOf({} as never, store, {
    url: url(path),
    headers: new Headers(),
    body: undefined,
    skipMiddleware: false,
    skipHeaderRules: false,
    trace: untraced(),
  });
}

describe('routing successive requests through one deployment', () => {
  it('keeps the first entry at a pathname and only indexes names in that build', () => {
    const other: Entrypoint = { id: 'other', pathname: FIRST, kind: 'app-page' };
    const store = deployment({}, [...PAGES, other]);
    const index = entrypointsByPathname(store);

    expect(entrypointKindOf(store, FIRST)).toBe('pages');
    expect(entrypointKindOf(store, '/missing')).toBeUndefined();
    expect(entrypointsByPathname(store)).toBe(index);
    expect(index.size).toBe(PAGES.length);
    expect(index.get(FIRST)).toBe(PAGES[0]);
    expect(entrypointKindOf(deployment({}, [other]), FIRST)).toBe('app-page');
  });

  it('marks the filtered list by its own positions and shares the later phases', () => {
    const store = deployment({
      beforeMiddleware: [HEADER, INTERNAL, REWRITE],
      middlewareMatchers: [{ sourceRegex: '^/one$' }],
      afterFiles: [REWRITE],
    });
    const skipped = routingTables(store, true, url(DATA), true);
    const ordinary = routingTables(store, false, url(FIRST), false);
    const judged = routingTables(store, false, url(SECOND), true);
    const data = routingTables(store, false, url(DATA), false);
    const lists = [skipped, ordinary, judged, data];

    expect(
      lists.map((table) => table.beforeMiddleware.map((rule) => rule.sourceRegex)),
    ).toStrictEqual([
      [REWRITE.sourceRegex],
      [HEADER.sourceRegex, INTERNAL.sourceRegex, REWRITE.sourceRegex],
      [INTERNAL.sourceRegex, REWRITE.sourceRegex],
      [HEADER.sourceRegex, REWRITE.sourceRegex],
    ]);
    expect(skipped.beforeMiddleware[0]?.headers).toStrictEqual({ 'x-arkor-rewrite-0-0': SECOND });
    expect(ordinary.beforeMiddleware[2]?.headers).toStrictEqual({ 'x-arkor-rewrite-0-2': SECOND });
    expect(skipped.middlewareMatchers).toStrictEqual([]);
    expect(ordinary.middlewareMatchers).toHaveLength(1);
    expect(judged.middlewareMatchers).toBe(ordinary.middlewareMatchers);
    expect(data.afterFiles).toBe(skipped.afterFiles);
    expect(routingTables(store, true, url(SECOND), false).beforeMiddleware).toBe(
      ordinary.beforeMiddleware,
    );
  });

  it('applies captures and conditions afresh to concurrent requests sharing a table', async () => {
    const store = deployment({
      beforeMiddleware: [
        {
          sourceRegex: '^/(one|two)$',
          has: [{ type: 'query', key: 'show' }],
          headers: { 'x-page': '$1' },
        },
      ],
      afterFiles: [{ sourceRegex: '^/old/(one|two)$', destination: '/$1' }],
    });
    const paths = ['/one?show=1', SECOND, '/two?show=1', '/old/one', '/old/two', '/missing'];
    const results = await Promise.all(paths.map((path) => resolve(store, path)));

    expect(results.map((result) => result.resolvedPathname)).toStrictEqual([
      FIRST,
      SECOND,
      SECOND,
      FIRST,
      SECOND,
      undefined,
    ]);
    expect(results.map((result) => result.resolvedHeaders?.get('x-page'))).toStrictEqual([
      'one',
      null,
      'two',
      null,
      null,
      null,
    ]);
  });

  it('offers just a known exact name and still runs redirects and header rules', async () => {
    const store = deployment({ beforeMiddleware: [HEADER, INTERNAL], afterFiles: [REWRITE] });
    const tables = routingTables(store, false, url(FIRST), false);

    expect(routingCandidates(store, url(FIRST), tables).pathnames).toStrictEqual([FIRST]);
    expect(routingCandidates(store, url(DATA), tables).pathnames).toContain(SECOND);
    expect(routingCandidates(store, url('/missing'), tables).pathnames).toStrictEqual([]);
    expect((await resolve(store, FIRST)).resolvedHeaders?.get('x-page')).toBe('one');
    expect((await resolve(store, '/one/')).status).toBe(308);
  });

  it.each(['beforeMiddleware', 'beforeFiles'] as const)(
    'leaves a rewrite in %s free to replace an exact name',
    async (phase) => {
      const store = deployment({ [phase]: [REWRITE] });

      expect((await resolve(store, FIRST)).resolvedPathname).toBe(SECOND);
    },
  );

  it('only rules out a miss when no later phase can land it on a page', async () => {
    const store = deployment();
    const missing = url('/missing');
    const tables = routingTables(store, false, missing, false);
    const fallback = deployment({
      fallback: [{ sourceRegex: '^/missing$', destination: '/caf%C3%A9' }],
    });

    expect(routingCandidates(store, missing, tables).pathnames).toStrictEqual([]);
    expect((await resolve(store, missing.pathname)).resolvedPathname).toBeUndefined();
    expect((await resolve(fallback, missing.pathname)).resolvedPathname).toBe('/caf%C3%A9');
    expect((await resolve(store, '/%6Fne')).resolvedPathname).toBe('/%6Fne');
  });

  it('resolves an unescaped public file before ruling out a miss', async () => {
    const file: StaticFile = {
      pathname: '/icon%402x.png',
      blob: { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'image/png' },
      immutable: false,
    };
    const store = deployment({}, PAGES, [file]);
    const path = '/icon@2x.png';
    const page = deployment({}, [...PAGES, { id: 'icon', pathname: path, kind: 'pages' }], [file]);
    const tables = routingTables(page, false, url(path), false);

    expect((await resolve(store, path)).resolvedPathname).toBe(path);
    expect(escapedNameOf(store, path)).toBe(file.pathname);
    expect((await resolve(store, '/icon@3x.png')).resolvedPathname).toBeUndefined();
    expect(routingCandidates(page, url(path), tables).pathnames).toStrictEqual([path]);
    expect(escapedNameOf(page, path)).toBeUndefined();
  });

  it('keeps all candidates for middleware, dynamic routes and locale resolution', () => {
    const middleware = deployment({ middlewareMatchers: [{ sourceRegex: '^/one$' }] });
    const dynamic = deployment({
      dynamicRoutes: [{ sourceRegex: '^/(.*)$', destination: SECOND }],
    });
    const base = deployment();
    const localized = {
      ...base,
      manifest: {
        ...base.manifest,
        config: { ...base.manifest.config, i18n: { locales: ['en'], defaultLocale: 'en' } },
      },
    };
    for (const store of [middleware, dynamic, localized]) {
      const tables = routingTables(store, false, url(FIRST), false);

      expect(routingCandidates(store, url(FIRST), tables).pathnames).toContain(SECOND);
    }
  });

  it('keeps the original names apart from generated and request-only spellings', () => {
    const store = deployment();
    const names = pathnamesFor(store, url(FIRST));

    expect(names).toContain('/caf%C3%A9');
    expect(escapedNameOf(store, '/caf%C3%A9')).toBe('/café');
    expect(pathnamesFor(store, url('/%6Fne'))).toContain('/%6Fne');
    expect(pathnamesFor(store, url(SECOND))).not.toContain('/%6Fne');
    expect(escapedNameOf(store, '/%6Fne')).toBe(FIRST);
    expect(escapedNameOf(store, '/%256Fne')).toBeUndefined();
  });
});

describe('selecting rules for the router', () => {
  it.each(['afterFiles', 'fallback'] as const)(
    'offers just the matching literal and target of a large %s table',
    async (phase) => {
      const rules = Array.from({ length: 1000 }, (_, index) => {
        return {
          sourceRegex: `^/old-${index}(?:/)?$`,
          destination: SECOND,
        };
      });
      const store = deployment({ [phase]: rules });
      const path = url('/OLD-900/');
      const tables = routingTables(store, false, path, false);
      const hit = routingCandidates(store, path, tables);
      const miss = routingCandidates(store, url('/elsewhere'), tables);

      expect(hit.routes[phase]).toStrictEqual([tables[phase][900]]);
      expect(hit.pathnames).toStrictEqual([SECOND]);
      expect(miss.routes[phase]).toStrictEqual([]);
      expect(miss.pathnames).toStrictEqual([]);
      expect((await resolve(store, path.pathname)).resolvedPathname).toBe(SECOND);
      expect(tables[phase]).toHaveLength(rules.length);
    },
  );

  it('keeps general patterns, duplicates and conditions in their original order', async () => {
    const store = deployment({
      beforeMiddleware: [
        { sourceRegex: '^/unused$', headers: { 'x-order': 'unused' } },
        { sourceRegex: '^/old.$', headers: { 'x-order': 'first' } },
        { sourceRegex: '^/old1$', headers: { 'x-order': 'second' } },
        { sourceRegex: '^/old[0-9]$', headers: { 'x-order': 'third' } },
      ],
      afterFiles: [
        { sourceRegex: '^/unused$', destination: FIRST },
        {
          sourceRegex: '^/OLD1$',
          has: [{ type: 'query', key: 'choice' }],
          destination: '/two?picked=$choice',
        },
        { sourceRegex: '^/old1$', destination: FIRST },
        { sourceRegex: '^/old(.*)$', destination: SECOND },
      ],
    });
    const path = url('/old1');
    const tables = routingTables(store, false, path, false);
    const { routes } = routingCandidates(store, path, tables);

    expect(routes.beforeMiddleware).toStrictEqual(tables.beforeMiddleware.slice(1));
    expect(routes.afterFiles).toStrictEqual(tables.afterFiles.slice(1));

    const [plain, chosen, general] = await Promise.all(
      ['/old1', '/old1?choice=blue', '/old2'].map((name) => resolve(store, name)),
    );

    expect(plain?.resolvedHeaders?.get('x-order')).toBe('third');
    expect(plain?.resolvedPathname).toBe(FIRST);
    expect(chosen?.resolvedPathname).toBe(SECOND);
    expect(chosen?.invocationTarget?.query['picked']).toBe('blue');
    expect(general?.resolvedPathname).toBe(SECOND);
  });

  it('distinguishes an escaped dot and slash from wildcards and alternatives', async () => {
    const store = deployment({
      afterFiles: [
        { sourceRegex: String.raw`^\/a\-b\.txt(?:\/)?$`, destination: FIRST },
        { sourceRegex: '^/a-b.txt$|^/archive$', destination: SECOND },
        { sourceRegex: '^/short/?$', destination: FIRST },
      ],
    });
    const paths = ['/A-b.txt/', '/a-bXtxt', '/archive', '/short', '/short/', '/short//'];
    const results = await Promise.all(paths.map((name) => resolve(store, name)));

    expect(results.map((result) => result.resolvedPathname)).toStrictEqual([
      FIRST,
      SECOND,
      SECOND,
      FIRST,
      FIRST,
      undefined,
    ]);
  });

  it.each(['afterFiles', 'fallback'] as const)(
    'keeps a later %s rule that matches only after a rewrite to an unknown name',
    async (phase) => {
      const first = { sourceRegex: '^/old$', destination: '/intermediate' };
      const next = { sourceRegex: '^/intermediate$', destination: SECOND };
      const store = deployment({
        afterFiles: phase === 'afterFiles' ? [first, next] : [first],
        fallback: phase === 'fallback' ? [next] : [],
      });

      expect((await resolve(store, '/old')).resolvedPathname).toBe(SECOND);
    },
  );

  it('leaves normalization of a destination to the router', async () => {
    const store = deployment({
      afterFiles: [
        { sourceRegex: '^/dot$', destination: '/dir/../one' },
        { sourceRegex: '^/capture/(one|two)$', destination: '/$1' },
      ],
    });

    expect((await resolve(store, '/dot')).resolvedPathname).toBe(FIRST);
    expect((await resolve(store, '/capture/two')).resolvedPathname).toBe(SECOND);
  });

  it('keeps dynamic captures for matching segments and alternatives outside them', async () => {
    const store = deployment({
      dynamicRoutes: [
        { sourceRegex: '^/other/(.+)$', destination: SECOND },
        { sourceRegex: '^/blog/(?<slug>[^/]+?)(?:/)?$', destination: FIRST },
        { sourceRegex: '^/option/(.+)$|^/outside$', destination: SECOND },
        { sourceRegex: '^/books/?(.*)$', destination: FIRST },
        { sourceRegex: '^/extra/(.*)$', destination: SECOND },
        { sourceRegex: '^/list/(.*)$', destination: FIRST },
      ],
    });
    const path = url('/BLOG/Post/');
    const tables = routingTables(store, false, path, false);
    const selected = routingCandidates(store, path, tables);
    const blog = await resolve(store, path.pathname);

    expect(selected.routes.dynamicRoutes).toStrictEqual(tables.dynamicRoutes.slice(1, 4));
    expect(blog.resolvedPathname).toBe(FIRST);
    expect(blog.routeMatches?.['slug']).toBe('Post');
    expect((await resolve(store, '/outside')).resolvedPathname).toBe(SECOND);
    expect((await resolve(store, '/bookshelf')).resolvedPathname).toBe(FIRST);
  });

  it('checks dynamic routes on the rewritten path when it differs from the original', async () => {
    const target = '/items/one';
    const store = deployment(
      {
        afterFiles: [{ sourceRegex: '^/shortcut$', destination: target }],
        dynamicRoutes: [{ sourceRegex: '^/items/(?<slug>[^/]+?)$', destination: target }],
      },
      [...PAGES, { id: 'item', kind: 'pages', pathname: target }],
    );
    const result = await resolve(store, '/shortcut');

    expect(result.resolvedPathname).toBe(target);
    expect(result.routeMatches?.['slug']).toBe('one');
  });

  it('can skip literal misses before an unrestricted fallback chain', async () => {
    const store = deployment({
      afterFiles: [REWRITE, { sourceRegex: '^/old$', destination: FIRST }],
      fallback: [
        { sourceRegex: '^/start$', destination: '/middle' },
        { sourceRegex: '^/middle$', destination: SECOND },
      ],
    });
    const path = url('/start');
    const tables = routingTables(store, false, path, false);
    const selected = routingCandidates(store, path, tables);

    expect(selected.routes.afterFiles).toStrictEqual([]);
    expect(selected.routes.fallback).toBe(tables.fallback);
    expect((await resolve(store, path.pathname)).resolvedPathname).toBe(SECOND);
  });

  it('retains the original table when general expressions dominate', () => {
    const store = deployment({
      afterFiles: [
        { sourceRegex: '^/(one|two)$', destination: FIRST },
        { sourceRegex: '^/(.*)$', destination: SECOND },
        REWRITE,
      ],
    });
    const path = url('/third');
    const tables = routingTables(store, false, path, false);
    const selected = routingCandidates(store, path, tables);

    expect(selected.routes.afterFiles).toBe(tables.afterFiles);
    expect(selected.pathnames).toContain(FIRST);
    expect(selected.pathnames).toContain(SECOND);
  });

  it('checks a redirect host against the original marked rule after skipping earlier rules', async () => {
    const store = deployment({
      beforeMiddleware: [
        HEADER,
        {
          sourceRegex: '^/go$',
          has: [{ type: 'query', key: 'region' }],
          headers: { Location: 'https://$region.example.com/landed' },
          status: 307,
        },
      ],
    });
    const answer = await resolve(store, '/go?region=east');

    expect(answer.status).toBe(307);
    expect(answer.resolvedHeaders?.get('location')).toContain('https://east.example.com/landed');
  });
});
