import { describe, expect, it } from 'vitest';

import {
  type DeploymentBundle,
  directOnDemandRoute,
  onDemandEntrypoints,
} from '../src/bundle/index.ts';
import type { ProjectManifest } from '../src/manifest/index.ts';

type Built = Parameters<typeof onDemandEntrypoints>[0];

const BLOB = { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'text/html' };

/** A build of the routes named, each a page of the App Router's but where it says otherwise. */
function built(
  entrypoints: readonly (string | DeploymentBundle['entrypoints'][number])[],
  written: { readonly prerendered?: readonly string[]; readonly files?: readonly string[] } = {},
  basePath = '',
): Built {
  return {
    config: { basePath } as Built['config'],
    entrypoints: entrypoints.map((entry) =>
      typeof entry === 'string' ? { id: entry, kind: 'app-page', pathname: entry } : entry,
    ),
    prerenders: (written.prerendered ?? []).map(
      (route) => ({ route }) as Built['prerenders'][number],
    ),
    staticFiles: (written.files ?? []).map((pathname) => {
      return {
        pathname,
        blob: BLOB,
        immutable: false,
      };
    }),
  };
}

function pathnamesOf(bundle: Built): string[] {
  return onDemandEntrypoints(bundle).map(({ pathname }) => pathname);
}

describe('the routes a request runs the code of', () => {
  it('leaves out each the build wrote an answer for', () => {
    const bundle = built(['/', '/cart', '/blog/[slug]', '/photo/[id]', '/about'], {
      // A member of `/blog/[slug]`, whose prerender names its route.
      prerendered: ['/', '/blog/[slug]'],
      files: ['/about'],
    });

    expect(pathnamesOf(bundle)).toStrictEqual(['/cart', '/photo/[id]']);
  });

  it('leaves out what nobody asks for by its name, under a base path too', () => {
    for (const basePath of ['', '/docs']) {
      const routes = [
        '/_not-found',
        '/_error',
        '/ssr',
        '/_next/data/build/ssr.json',
        '/(.)photo/[id]',
        '/feed/(..)photo/[id]',
        '/feed/(..)(..)photo/[id]',
        '/feed/(...)photo/[id]',
      ];
      const bundle = built(
        routes.map((route) => `${basePath}${route}`),
        {},
        basePath,
      );

      expect(pathnamesOf(bundle)).toStrictEqual([`${basePath}/ssr`]);
    }
  });
});

describe('attributing a direct request to an on-demand route', () => {
  const dynamicRoutes = [
    { sourceRegex: '^/shop/([^/]+)$', destination: '/shop/[slug]' },
    { sourceRegex: '^/(.+)$', destination: '/[...path]' },
  ];
  const bundle = {
    ...built(['/cart', '/shop/about', '/shop/[slug]', '/[...path]'], {
      prerendered: ['/shop/about'],
    }),
    routing: { dynamicRoutes },
  } as unknown as DeploymentBundle;
  const manifest = {
    routes: {},
    exactPathnames: { '/cart': true, '/shop/about': true },
    dynamicRoutes: dynamicRoutes.map(({ sourceRegex }) => ({ sourceRegex })),
  } as unknown as ProjectManifest;

  function route(
    path: string,
    extra: Pick<ProjectManifest, 'middleware' | 'reservedRoutes' | 'dynamicRoutes'> = {},
  ): string | undefined {
    return directOnDemandRoute(
      bundle,
      { ...manifest, ...extra },
      new URL(path, 'https://example.com'),
      new Headers(),
    );
  }

  it('uses exact routes first, then follows the ordered dynamic table, including the catch-all', () => {
    expect(route('/shop/about')).toBeUndefined();
    expect(route('/cart')).toBe('/cart');
    expect(route('/shop/blue?q=1')).toBe('/shop/[slug]');
    expect(route('/shop/blue/large')).toBe('/[...path]');
  });

  it('leaves uncertain routes unverified when intercepted or the route table is unavailable', () => {
    expect(
      route('/shop/blue', { middleware: { matchers: [{ sourceRegex: '^/shop/' }] } }),
    ).toBeUndefined();
    expect(
      route('/shop/blue', { reservedRoutes: [{ sourceRegex: '^/shop/', beforeFiles: true }] }),
    ).toBeUndefined();
    expect(route('/shop/blue', { dynamicRoutes: [] })).toBeUndefined();
  });
});
