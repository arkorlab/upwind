import type { Routing } from '@stayingupwind/core/bundle';
import { describe, expect, it, vi } from 'vitest';

import { routingOf, untraced } from '../src/resolve-request.ts';
import { routerPathnames, type Store } from '../src/store.ts';

/**
 * Run with `pnpm --filter @stayingupwind/runtime exec vitest bench --run --reporter=verbose test/routing.bench.ts`.
 * Measure the warm Function's routing through @next/routing, ending before a handler renders.
 * The bridge never runs. Each request gets its own URL, headers and middleware trace.
 */
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const timing = { time: 500, warmupTime: 100 };

function deployment(pages: number, rewrites: number, rules: Partial<Routing> = {}): Store {
  const entrypoints = Array.from({ length: pages }, (_, index) => {
    const pathname = `/docs/product-${String(index).padStart(5, '0')}`;
    return { id: pathname, pathname, kind: 'app-page' as const };
  });
  const afterFiles = entrypoints.slice(0, rewrites).map(({ pathname }, index) => {
    const sourceRegex = `^/original-${index}$`;
    return { sourceRegex, destination: pathname };
  });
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
    staticFiles: [],
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles,
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: true,
      ...rules,
    },
  };
  return {
    manifest,
    ...routerPathnames(manifest),
    dynamicRoutes: manifest.routing.dynamicRoutes,
    staticFiles: new Map(),
    prerendersByPathname: new Map(),
  } as unknown as Store;
}

async function route(store: Store, path: string): Promise<string | undefined> {
  const result = await routingOf({} as never, store, {
    url: new URL(path, 'https://app.test'),
    headers: new Headers(),
    body: undefined,
    skipMiddleware: false,
    skipHeaderRules: false,
    trace: untraced(),
  });
  return result.resolvedPathname;
}

describe.each([
  { pages: 16, rewrites: 16 },
  { pages: 1000, rewrites: 0 },
  { pages: 1000, rewrites: 1000 },
  { pages: 10_000, rewrites: 0 },
])('routing $pages pages with $rewrites afterFiles rewrites', ({ pages, rewrites }) => {
  const store = deployment(pages, rewrites);

  it('resolves exact names across the table', async ({ bench }) => {
    let next = 0;
    const hit = () => {
      next = (next + 197) % pages;
      return route(store, store.pathnames[next]!);
    };

    await expect(hit()).resolves.toBe(store.pathnames[next]);

    await bench('exact', hit).run(timing);
  });

  it.skipIf(rewrites === 0)('follows a rewrite halfway through the rules', async ({ bench }) => {
    const middle = Math.floor(rewrites / 2);
    const path = `/original-${middle}`;

    await expect(route(store, path)).resolves.toBe(store.pathnames[middle]);

    await bench('rewrite', () => route(store, path)).run(timing);
  });

  it('checks a missing pathname', async ({ bench }) => {
    await expect(route(store, '/missing')).resolves.toBeUndefined();

    await bench('miss', () => route(store, '/missing')).run(timing);
  });
});

describe('large routing tables with 1000 pages', () => {
  const pages = 1000;
  const path = '/docs/product-00500';
  const literals = deployment(pages, pages).manifest.routing.afterFiles;
  const pattern = { sourceRegex: '^/other/(.*)$', destination: path };

  it('applies a header from a table of literal paths', async ({ bench }) => {
    const beforeMiddleware = literals.map(({ destination = '' }) => {
      const sourceRegex = `^${destination}(?:/)?$`;
      return { sourceRegex, headers: { 'x-catalog': 'public' } };
    });
    const store = deployment(pages, 0, { beforeMiddleware });

    await expect(route(store, path)).resolves.toBe(path);

    await bench('headers', () => route(store, path)).run(timing);
  });

  it('follows a literal rewrite among conditional and general patterns', async ({ bench }) => {
    const conditional = {
      sourceRegex: '^/original-(.+)$',
      has: [{ type: 'query' as const, key: 'preview' }],
      destination: '/docs/product-00000',
    };
    const afterFiles = [conditional, ...literals, pattern];
    const store = deployment(pages, 0, { afterFiles });

    await expect(route(store, '/original-500')).resolves.toBe(path);

    await bench('mixed', () => route(store, '/original-500')).run(timing);
  });

  it('checks a miss with a dynamic route as well as literal rewrites', async ({ bench }) => {
    const store = deployment(pages, pages, { dynamicRoutes: [pattern] });

    await expect(route(store, '/missing')).resolves.toBeUndefined();

    await bench('dynamic', () => route(store, '/missing')).run(timing);
  });

  it('selects a matching dynamic route with a fixed first segment', async ({ bench }) => {
    const dynamicRoutes = literals.map((rule, index) => {
      const sourceRegex = `^/group-${index}/(?<slug>[^/]+?)(?:/)?$`;
      return { ...rule, sourceRegex };
    });
    const store = deployment(pages, 0, { dynamicRoutes });

    await expect(route(store, '/group-500/abc')).resolves.toBe(path);

    await bench('capture', () => route(store, '/group-500/abc')).run(timing);
  });

  it('checks a miss with a fixed first segment before a capture', async ({ bench }) => {
    const afterFiles = literals.map((rule, index) => {
      const sourceRegex = `^/other-${index}/(.*)$`;
      return { ...rule, sourceRegex };
    });
    const store = deployment(pages, 0, { afterFiles });

    await expect(route(store, '/missing')).resolves.toBeUndefined();

    await bench('prefix', () => route(store, '/missing')).run(timing);
  });

  it('checks a miss where no rule has a fixed first segment', async ({ bench }) => {
    const afterFiles = literals.map((rule, index) => {
      const sourceRegex = `^/(?:docs|other)-${index}/(.*)$`;
      return { ...rule, sourceRegex };
    });
    const store = deployment(pages, 0, { afterFiles });

    await expect(route(store, '/missing')).resolves.toBeUndefined();

    await bench('patterns', () => route(store, '/missing')).run(timing);
  });
});
