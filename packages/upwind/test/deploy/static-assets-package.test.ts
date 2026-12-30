import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { imagesConfigFromNextManifest } from '@stayingupwind/core/images';
import { describe, expect, it } from 'vitest';

import type { PreparedStaticSite } from '../../src/deploy/static-assets-package.ts';
import { projectDir } from './bundle.ts';
import { fileOf, packagedFrom, pageOutputs, staticBundle } from './static-site.ts';

const LARGEST_FILE = 26_214_400;
const FREE_FILES = 20_000;
const PAID_FILES = 100_000;

/** A site of `/about` packaged, with whatever the test changes of the build. */
function packaged(
  change: (dir: string) => Partial<DeploymentBundle> = () => ({}),
): Promise<PreparedStaticSite> {
  const dir = projectDir();
  return packagedFrom(dir, change(dir));
}

/** The images configuration of a build whose optimizer is at `/optimize`. */
function imagesAt(optimizer: string): DeploymentBundle['config']['images'] {
  return imagesConfigFromNextManifest(
    {
      version: 1,
      images: {
        loader: 'default',
        path: optimizer,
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
}

function withPage(html: string): Promise<PreparedStaticSite> {
  return packaged((dir) => {
    return {
      config: { ...staticBundle(dir).config, images: imagesAt('/optimize') },
      prerenders: pageOutputs(dir, '/about', { html }),
    };
  });
}

/** A site of so many files: one blob under many names, as the names are what Cloudflare counts. */
function siteOf(count: number): Promise<PreparedStaticSite> {
  return packaged((dir) => {
    const file = fileOf(dir, '/a.txt');
    const many = Array.from({ length: count }, (_, index) => {
      const pathname = `/f/${String(index)}.txt`;
      return { ...file, pathname };
    });
    return { staticFiles: [fileOf(dir, '/404'), ...many] };
  });
}

describe('the files of a static site', () => {
  it('are the build’s, under the paths Cloudflare answers them at as Next.js would', async () => {
    const site = await packaged((dir) => {
      return {
        staticFiles: [
          fileOf(dir, '/404', 'text/html; charset=utf-8'),
          fileOf(dir, '/hello%20world.png'),
          fileOf(dir, '/%E5%86%99%E7%9C%9F.png'),
          fileOf(dir, '/icon%402x.png'),
          fileOf(dir, '/_headers'),
          fileOf(dir, '/_next/static/chunks/a1b2.js'),
          fileOf(dir, '/_next/static/media/logo@2x.png'),
        ],
      };
    });
    const visible = site.files
      .map((file) => file.pathname)
      .filter((name) => !name.startsWith('/__upwind_static/'));

    expect(visible).toStrictEqual([
      '/hello world.png',
      '/写真.png',
      '/_next/static/chunks/a1b2.js',
    ]);
    expect(Object.keys(site.table.files)).toStrictEqual([
      '/404',
      '/icon%402x.png',
      '/_headers',
      '/_next/static/media/logo%402x.png',
    ]);
  });

  it('are each sent once, whatever they are answered as', async () => {
    const site = await packaged((dir) => {
      return {
        prerenders: [
          ...pageOutputs(dir, '/about', { html: 'one' }),
          ...pageOutputs(dir, '/same', { html: 'one', group: 1 }),
        ],
      };
    });

    expect(site.table.pages['/same']?.document).toStrictEqual(site.table.pages['/about']?.document);
    expect(new Set(site.files.map((file) => file.pathname)).size).toBe(site.files.length);
  });

  it.each([
    ['climbs', '/..%2Fsecret.txt', /unsupported Static Assets path/u],
    ['climbs as it is spelled', '/a/%2E%2E/b.txt', /unsupported Static Assets path/u],
    ['holds a backslash', '/a%5Cb.txt', /unsupported Static Assets path/u],
    ['is under the site’s own', '/__upwind_static/a.txt', /reserved Static Assets path/u],
    ['is a page’s', '/about', /conflicting Static Assets route/u],
  ])('are refused where one %s', async (_what, pathname, problem) => {
    await expect(
      packaged((dir) => ({ staticFiles: [fileOf(dir, '/404'), fileOf(dir, pathname)] })),
    ).rejects.toThrow(problem);
  });

  it('are refused where a page is under the site’s own', async () => {
    await expect(
      packaged((dir) => ({ prerenders: pageOutputs(dir, '/__upwind_static/about') })),
    ).rejects.toThrow(/reserved Static Assets path/u);
  });

  it('are refused where the build is not all there', async () => {
    await expect(
      packaged((dir) => {
        const file = fileOf(dir, '/a.txt');
        const blob = { ...file.blob, byteLength: file.blob.byteLength + 1 };
        return { staticFiles: [fileOf(dir, '/404'), { ...file, blob }] };
      }),
    ).rejects.toThrow('missing or incomplete Static Assets file: /a.txt');
  });
});

describe('what Cloudflare takes', () => {
  it('is a file of 25 MiB, and a page of more is named', async () => {
    await expect(
      packaged((dir) => {
        const [document, ...rest] = pageOutputs(dir, '/about');
        if (document?.body === undefined) {
          throw new Error('the page has no document');
        }
        const body = { ...document.body, byteLength: LARGEST_FILE + 1 };
        return { prerenders: [{ ...document, body }, ...rest] };
      }),
    ).rejects.toThrow(/^\/about is 26214401 bytes, and Cloudflare takes files of up to 26214400/u);
  });

  it('is so many files, fewer of them on Workers Free', async () => {
    await expect(siteOf(1)).resolves.toMatchObject({ warnings: [] });
    await expect(siteOf(FREE_FILES)).resolves.toMatchObject({
      warnings: [expect.stringContaining('Workers Free takes up to 20000')],
    });
    await expect(siteOf(PAID_FILES)).rejects.toThrow(/Cloudflare takes up to 100000/u);
  });
});

describe('an image a page asks to have made', () => {
  it.each(['/_next/image', '/optimize'])('is refused at %s', async (optimizer) => {
    const src = `${optimizer}?url=%2Fa.png&amp;w=640&amp;q=75`;

    await expect(withPage(`<img src="${src}"/>`)).rejects.toThrow(
      'Static Assets cannot optimize next/image at /about',
    );
    await expect(withPage(`<img src="/a.png" srcSet="${src} 1x"/>`)).rejects.toThrow(
      /unoptimized/u,
    );
  });

  it('is not one a page only mentions, or has as it is', async () => {
    await expect(
      withPage('<img src="/a.png"/><p>/_next/image?url=test</p>'),
    ).resolves.toBeDefined();
  });
});
