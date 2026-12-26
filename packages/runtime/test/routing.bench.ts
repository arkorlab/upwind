import { describe, expect, it, vi } from 'vitest';

import { routingOf, untraced } from '../src/resolve-request.ts';
import { routerPathnames, type Store } from '../src/store.ts';

/**
 * Run with `pnpm --filter @stayingupwind/runtime exec vitest bench --run --reporter=verbose test/routing.bench.ts`.
 * Measure the warm Function's routing through @next/routing, ending before a handler renders.
 * The bridge never runs. Each request gets its own URL, headers and middleware trace.
 */
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

function deployment(pages: number, rewrites: number): Store {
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
    },
  };
  return {
    manifest,
    ...routerPathnames(manifest),
    dynamicRoutes: [],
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
  const timing = { time: 500, warmupTime: 100 };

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
