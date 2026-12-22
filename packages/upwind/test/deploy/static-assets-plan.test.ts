import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Prerender } from '@stayingupwind/core/bundle';
import { imagesConfigFromNextManifest } from '@stayingupwind/core/images';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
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

function prepare(html: string, pathname = '/about', files: string[] = []) {
  const dir = projectDir();
  const bundle = fixture();
  const staticFiles = files.map((name) => {
    return {
      pathname: name,
      blob: moduleOf(dir, name, 'esm', name).blob,
      immutable: false,
    };
  });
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
    { ...bundle, config: { ...bundle.config, images }, prerenders, staticFiles },
    path.join(dir, '.arkor'),
    import.meta.filename,
  );
}

describe('static page packaging', () => {
  it('preserves page and error statuses with the real Assets binding', async () => {
    const statuses = new Map([
      ['/404', 404],
      ['/500', 500],
      ['/_next/static/app.css', 200],
      ['/_next/static/app.js', 200],
      ['/sample.txt', 200],
    ]);
    const { worker, uploadFiles } = await prepare('generated', '/posts/a%2Fb%5Cc', [
      ...statuses.keys(),
    ]);
    const directory = await mkdtemp(path.join(tmpdir(), 'upwind-assets-'));
    try {
      for (const asset of uploadFiles) {
        const file = path.join(directory, asset.pathname);
        await mkdir(path.dirname(file), { recursive: true });
        await copyFile(asset.file, file);
      }
      const mf = new Miniflare(
        convertV4MiniflareOptions({
          modules: true,
          script: new TextDecoder().decode(worker),
          compatibilityDate: '2026-12-20',
          assets: {
            directory,
            binding: 'ASSETS',
            routerConfig: { has_user_worker: true },
            run_worker_first: ['/*', '!/_next/static/*'],
            assetConfig: { html_handling: 'none', not_found_handling: '404-page' },
          },
        }),
      );
      try {
        const get = (pathname: string, headers: Record<string, string> = {}) =>
          mf.dispatchFetch(`https://test.invalid${pathname}`, { redirect: 'manual', headers });
        for (const [pathname, status] of statuses) {
          const response = await get(pathname);

          expect(response.status).toBe(status);
          await expect(response.text()).resolves.toBe(pathname);
        }
        const head = await mf.dispatchFetch('https://test.invalid/500', { method: 'HEAD' });

        expect(head.status).toBe(500);
        await expect(head.text()).resolves.toBe('');

        for (const pathname of ['/posts%2Fhello', '/posts%5Chello', '/missing', '/404.html']) {
          const response = await get(pathname);

          expect([response.status, response.headers.get('location')]).toStrictEqual([404, null]);
        }
        const pageResponse = await get('/posts/a%2fb%5cc');
        const rsc = await get('/posts/a%2fb%5cc', { RSC: '1' });

        expect(rsc.headers.get('content-type')).toBe('text/x-component');

        for (const response of [pageResponse, rsc]) {
          expect(response.status).toBe(200);
          await expect(response.text()).resolves.toBe('generated');
        }
      } finally {
        await mf.dispose();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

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
