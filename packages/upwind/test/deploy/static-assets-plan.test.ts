import path from 'node:path';

import type { Prerender } from '@stayingupwind/core/bundle';
import { imagesConfigFromNextManifest } from '@stayingupwind/core/images';
import { describe, expect, it } from 'vitest';

import { prepareStaticAssets } from '../../src/deploy/static-assets-package.ts';
import { staticAssetsPlan } from '../../src/deploy/static-assets-plan.ts';
import { bundleOf, deployableFunction, moduleOf, projectDir } from './bundle.ts';

const placeholder = { sha256: 'a'.repeat(64), byteLength: 12 };

function page(pathname: string, contentType: string, blob = placeholder): Prerender {
  return {
    id: pathname,
    pathname,
    route: '/about',
    parentOutputId: 'about',
    groupId: 0,
    body: { ...blob, contentType },
    routeType: 'page',
    response: 'complete',
    compute: 'static',
    initialRevalidate: false,
  };
}

function fixture() {
  return bundleOf(deployableFunction(projectDir()), {
    entrypoints: [{ id: 'about', kind: 'app-page', pathname: '/about' }],
    prerenders: [page('/about', 'text/html'), page('/about.rsc', 'text/x-component')],
  });
}

const NO_ACTIONS = { node: {}, edge: {} };

describe('static assets plan', () => {
  it('accepts a complete page with its client payload', () => {
    expect(staticAssetsPlan(fixture(), NO_ACTIONS)).toStrictEqual([]);
  });

  it('refuses a page with no client payload', () => {
    const bundle = { ...fixture(), prerenders: [page('/about', 'text/html')] };

    expect(staticAssetsPlan(bundle, NO_ACTIONS)).toContain(
      'no complete static page and client payload found for /about',
    );
  });

  it('refuses ISR', () => {
    const bundle = fixture();
    bundle.prerenders[0] = { ...page('/about', 'text/html'), initialRevalidate: 60 };

    expect(staticAssetsPlan(bundle, NO_ACTIONS)).toContain('ISR requires a runtime for /about');
  });

  it('refuses Server Actions and unknown action metadata', () => {
    expect(staticAssetsPlan(fixture(), { node: { action: {} }, edge: {} })).toContain(
      'Next.js Server Actions require a runtime',
    );
    expect(staticAssetsPlan(fixture(), {})).toContain(
      'cannot verify the absence of Next.js Server Actions',
    );
  });

  it('accepts only complete build-time paths of a route without runtime fallback', () => {
    const bundle = fixture();
    const route = '/blog/[slug]';
    const pathname = '/blog/hello';
    bundle.entrypoints.push({ id: 'blog', kind: 'app-page', pathname: route });
    bundle.prerenders.push(
      { ...page(pathname, 'text/html'), route, parentOutputId: 'blog', parentFallbackMode: false },
      {
        ...page(`${pathname}.rsc`, 'text/x-component'),
        route,
        parentOutputId: 'blog',
        parentFallbackMode: false,
      },
    );
    const manifest = {
      dynamicRoutes: { [route]: { fallback: false } },
      routes: { [pathname]: { srcRoute: route } },
    };

    expect(staticAssetsPlan(bundle, NO_ACTIONS, manifest)).toStrictEqual([]);

    const error = `no complete static page and client payload found for ${route}`;

    expect(
      staticAssetsPlan(bundle, NO_ACTIONS, {
        ...manifest,
        dynamicRoutes: { [route]: { fallback: null } },
      }),
    ).toContain(error);
    expect(
      staticAssetsPlan(bundle, NO_ACTIONS, {
        ...manifest,
        routes: { ...manifest.routes, '/blog/missing': { srcRoute: route } },
      }),
    ).toContain(error);
  });

  it('refuses a route that needs on-demand rendering', () => {
    const bundle = fixture();
    bundle.entrypoints.push({ id: 'blog', kind: 'app-page', pathname: '/blog/[slug]' });

    expect(staticAssetsPlan(bundle, NO_ACTIONS)).toContain(
      'no complete static page and client payload found for /blog/[slug]',
    );
  });
});

function prepare(html: string, pathname = '/about') {
  const dir = projectDir();
  const bundle = fixture();
  const body = moduleOf(dir, 'page', 'esm', html).blob;
  const images = imagesConfigFromNextManifest(
    {
      version: 1,
      images: {
        loader: 'default',
        path: '/optimize',
        deviceSizes: [640],
        imageSizes: [],
        formats: [],
        minimumCacheTTL: 60,
        remotePatterns: [],
        dangerouslyAllowSVG: false,
        contentSecurityPolicy: '',
        contentDispositionType: 'attachment',
      },
    },
    '',
  );
  const prerenders = [
    page(pathname, 'text/html', body),
    page(`${pathname}.rsc`, 'text/x-component', body),
  ];
  return prepareStaticAssets(
    { ...bundle, config: { ...bundle.config, images }, prerenders },
    path.join(dir, '.arkor'),
    import.meta.filename,
  );
}

describe('static page packaging', () => {
  it('refuses pages under the private asset prefix', async () => {
    await expect(prepare('page', '/__upwind_static/about')).rejects.toThrow(
      /reserved Static Assets path/u,
    );
  });

  it.each(['/_next/image', '/optimize'])('rejects optimizer URLs at %s', async (optimizer) => {
    await expect(
      prepare(`<img src="${optimizer}?url=%2Fa.png&amp;w=640&amp;q=75"/>`),
    ).rejects.toThrow(/unoptimized/u);
  });

  it('allows unoptimized images and text mentioning the optimizer', async () => {
    await expect(prepare('<img src="/a.png"/><p>/_next/image?url=test</p>')).resolves.toBeDefined();
  });
});
