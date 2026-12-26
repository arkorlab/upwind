import type { Entrypoint, Route, Routing, StaticFile } from '@stayingupwind/core/bundle';
import { describe, expect, it, vi } from 'vitest';

import { escapedNameOf } from '../src/name-spellings.ts';
import { routingOf, untraced } from '../src/resolve-request.ts';
import { pathnamesFor, routingTables } from '../src/routing.ts';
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

    expect(pathnamesFor(store, url(FIRST), tables)).toStrictEqual([FIRST]);
    expect(pathnamesFor(store, url(DATA), tables)).toContain(SECOND);
    expect(pathnamesFor(store, url('/missing'), tables)).toContain(SECOND);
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

    expect(pathnamesFor(store, missing, tables)).toStrictEqual([]);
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

    expect((await resolve(store, path)).resolvedPathname).toBe(path);
    expect(escapedNameOf(store, path)).toBe(file.pathname);
    expect((await resolve(store, '/icon@3x.png')).resolvedPathname).toBeUndefined();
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

      expect(pathnamesFor(store, url(FIRST), tables)).toContain(SECOND);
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
