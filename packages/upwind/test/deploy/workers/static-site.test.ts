import { readFile } from 'node:fs/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { staticSiteVersion } from '../../../src/deploy/cloudflare/static-assets.ts';
import { shippedStaticSite } from '../../../src/deploy/shipped.ts';
import { projectDir } from '../bundle.ts';
import { fileOf, packagedFrom, pageOutputs } from '../static-site.ts';
import { type RunningSite, runStaticSite } from './static-site.ts';

/**
 * A static site as a visitor reaches it: packaged from a build, uploaded as a version, and run with
 * Cloudflare's own asset serving in front of its Worker. What each answer has to be is what `next
 * start` gives of the same build, but for how long a browser may keep a page, which is what the edge
 * says of one.
 */

const DOCUMENT = 'private, no-cache';
const HASHED = 'public, max-age=31536000, immutable';
const REVALIDATED = 'public, max-age=0, must-revalidate';
const NEVER = 'private, no-store';
const HTML = 'text/html; charset=utf-8';
const RSC = 'text/x-component';
const PREFETCH = { rsc: '1', 'next-router-prefetch': '1' };
const TREE = { ...PREFETCH, 'next-router-segment-prefetch': '/_tree' };

describe('a static site', () => {
  let site: RunningSite;
  /** The names of every file sent. */
  let kept: readonly string[];

  beforeAll(async () => {
    const dir = projectDir();
    const { files, headers, table } = await packagedFrom(dir, {
      deploymentId: 'dpl_static',
      buildId: 'build-id',
      entrypoints: [],
      prerenders: [
        ...pageOutputs(dir, '/', { group: 1 }),
        ...pageOutputs(dir, '/about', {
          group: 2,
          headers: { 'x-next-cache-tags': 'secret-tag', link: '</a.css>; rel=preload' },
        }),
        ...pageOutputs(dir, '/gone', { group: 3, status: 404 }),
        ...pageOutputs(dir, '/moved', {
          group: 4,
          status: 307,
          headers: { location: '/about?from=moved' },
        }),
        ...pageOutputs(dir, '/index', { group: 5 }),
        ...pageOutputs(dir, '/docs/a%2Fb', { group: 8 }),
        ...pageOutputs(dir, '/posts/a%2Fb', { group: 6, route: '/posts/[slug]' }),
        ...pageOutputs(dir, '/posts/a b@c', { group: 7, route: '/posts/[slug]' }),
      ],
      staticFiles: [
        fileOf(dir, '/404', HTML),
        fileOf(dir, '/500', HTML),
        fileOf(dir, '/robots.txt'),
        fileOf(dir, '/hello%20world.png', 'image/png'),
        fileOf(dir, '/%E5%86%99%E7%9C%9F.png', 'image/png'),
        fileOf(dir, '/icon%402x.png', 'image/png'),
        fileOf(dir, '/_headers'),
        fileOf(dir, '/_next/static/chunks/a1b2.js', 'text/javascript; charset=utf-8'),
        fileOf(dir, '/_next/static/media/logo@2x.a1b2.png', 'image/png'),
        fileOf(dir, '/_next/static/build-id/_buildManifest.js', 'text/javascript; charset=utf-8'),
      ],
    });
    kept = files.map((file) => file.pathname);
    const version = staticSiteVersion({
      script: await shippedStaticSite(),
      table,
      headers,
      completion: 'jwt',
    });
    const contents = await Promise.all(
      files.map(async (file) => [file.pathname, await readFile(file.file)] as const),
    );
    site = await runStaticSite(version, new Map(contents));
  }, 60_000);

  afterAll(async () => {
    await site.dispose();
  });

  /** What a request is answered with, less the headers every test would have to name. */
  async function ask(target: string, headers: Record<string, string> = {}, method = 'GET') {
    const response = await site.get(target, { headers, method });
    return {
      status: response.status,
      type: response.headers.get('content-type'),
      cache: response.headers.get('cache-control'),
      location: response.headers.get('location'),
      body: await response.text(),
      headers: response.headers,
    };
  }

  describe('a page', () => {
    it.each([
      ['/', '/'],
      ['/about', '/about'],
      ['/about?utm=1', '/about'],
      ['/index', '/index'],
      ['/docs/a%252Fb', '/docs/a%2Fb'],
      ['/posts/a%2Fb', '/posts/a%2Fb'],
      ['/posts/a%2fb', '/posts/a%2Fb'],
      ['/posts/a%20b@c', '/posts/a b@c'],
      ['/posts/a%20b%40c', '/posts/a b@c'],
    ])('is served at %s: as a document, its payload, and its parts', async (target, name) => {
      await expect(ask(target)).resolves.toMatchObject({
        status: 200,
        type: HTML,
        cache: DOCUMENT,
        body: `<h1>${name}</h1>`,
      });
      await expect(ask(target, PREFETCH)).resolves.toMatchObject({
        status: 200,
        type: RSC,
        cache: DOCUMENT,
        body: `payload of ${name}`,
      });
      await expect(ask(target, TREE)).resolves.toMatchObject({
        status: 200,
        type: RSC,
        body: `tree of ${name}`,
      });
    });

    it('marks a part as one, which is all that makes the router keep it', async () => {
      const part = await ask('/about', TREE);
      const payload = await ask('/about', { rsc: '1' });

      expect(part.headers.get('x-nextjs-postponed')).toBe('2');
      expect(payload.headers.get('x-nextjs-postponed')).toBeNull();
      expect(payload.headers.get('x-nextjs-deployment-id')).toBe('dpl_static');
    });

    it('has none of a part it was not built with', async () => {
      const missing = await ask('/about', { ...TREE, 'next-router-segment-prefetch': '/nope' });

      expect(missing).toMatchObject({ status: 404, body: '' });
      expect(missing.headers.get('x-nextjs-postponed')).toBe('2');
    });

    it('goes out with what it was rendered with, and nothing internal', async () => {
      const document = await ask('/about');
      const payload = await ask('/about', { rsc: '1' });

      expect(document.headers.get('link')).toBe('</a.css>; rel=preload');
      expect(payload.headers.get('link')).toBeNull();
      expect(document.headers.get('x-nextjs-stale-time')).toBe('300');
      expect(document.headers.get('vary')).toMatch(/rsc, next-router-state-tree/u);

      for (const { headers } of [document, payload]) {
        expect([...headers.values()].join('\n')).not.toMatch(/secret-tag/u);
        expect(headers.get('x-next-cache-tags')).toBeNull();
      }
    });

    it('that called notFound() serves a 404 document and a 200 router payload', async () => {
      await expect(ask('/gone')).resolves.toMatchObject({ status: 404, body: '<h1>/gone</h1>' });
      await expect(ask('/gone', { rsc: '1' })).resolves.toMatchObject({
        status: 200,
        type: RSC,
        body: 'payload of /gone',
      });
    });

    it('that called redirect() sends a browser on, and a router what tells it to go', async () => {
      await expect(ask('/moved')).resolves.toMatchObject({
        status: 307,
        location: '/about?from=moved',
      });
      await expect(ask('/moved', { rsc: '1' })).resolves.toMatchObject({
        status: 200,
        body: 'payload of /moved',
      });
      await expect(ask('/moved', TREE)).resolves.toMatchObject({ status: 200, location: null });
    });

    it('answers HEAD as GET, without the body, and nothing that would change it', async () => {
      await expect(ask('/about', {}, 'HEAD')).resolves.toMatchObject({
        status: 200,
        type: HTML,
        body: '',
      });

      const refused = await ask('/about', {}, 'POST');

      expect(refused).toMatchObject({ status: 405, cache: NEVER });
      expect(refused.headers.get('allow')).toBe('GET, HEAD');
    });

    it('is not sent again to a browser that has it', async () => {
      for (const headers of [{}, { rsc: '1' }, TREE]) {
        const first = await ask('/about', headers);
        const etag = first.headers.get('etag') ?? '';

        expect(etag).not.toBe('');

        const again = await ask('/about', { ...headers, 'if-none-match': etag });

        expect(again).toMatchObject({ status: 304, cache: DOCUMENT, body: '' });
      }

      const gone = await ask('/gone');

      await expect(
        ask('/gone', { 'if-none-match': gone.headers.get('etag') ?? '' }),
      ).resolves.toMatchObject({ status: 404, body: '<h1>/gone</h1>' });
    });
  });

  describe('a file', () => {
    it.each([
      ['/robots.txt', '/robots.txt'],
      ['/hello%20world.png', '/hello%20world.png'],
      ['/%E5%86%99%E7%9C%9F.png', '/%E5%86%99%E7%9C%9F.png'],
      ['/icon@2x.png', '/icon%402x.png'],
      ['/icon%402x.png', '/icon%402x.png'],
      ['/_headers', '/_headers'],
    ])('is served at %s, however its name is spelled', async (target, name) => {
      await expect(ask(target)).resolves.toMatchObject({
        status: 200,
        cache: REVALIDATED,
        body: `file ${name}`,
      });
    });

    it.each([
      '/_next/static/chunks/a1b2.js',
      '/_next/static/media/logo@2x.a1b2.png',
      '/_next/static/media/logo%402x.a1b2.png',
    ])('is kept for good where its name is a hash: %s', async (target) => {
      await expect(ask(target)).resolves.toMatchObject({ status: 200, cache: HASHED });
    });

    /** Whole or in part is Cloudflare's to say, and it says the same of a file either way. */
    it('is answered for a range as Cloudflare answers for one of a file of its own', async () => {
      const range = { range: 'bytes=0-3' };
      const [own, ours] = [await ask('/robots.txt', range), await ask('/icon@2x.png', range)];

      expect(ours.status).toBe(own.status);
      expect(ours.headers.has('content-range')).toBe(own.headers.has('content-range'));
    });

    it('is asked for again where its name outlives the build', async () => {
      await expect(ask('/_next/static/build-id/_buildManifest.js')).resolves.toMatchObject({
        status: 200,
        cache: REVALIDATED,
      });
    });

    it('is not read by the names the site keeps its pages under', async () => {
      const hidden = kept.filter((name) => name.startsWith('/__upwind_static/'));

      expect(hidden).not.toHaveLength(0);

      for (const name of hidden) {
        await expect(ask(name)).resolves.toMatchObject({ status: 404, body: 'file /404' });
      }
    });

    /** Cloudflare finds a file by its name decoded, and sends such a request on to the name. */
    it('is not read by another spelling of those names', async () => {
      const name = kept.find((file) => file.startsWith('/__upwind_static/')) ?? '';

      for (const spelling of [
        name.replace('static', 'stati%63'),
        name.replace('/__', '/%5F_'),
        name.replace('static/', 'static%2F'),
      ]) {
        const { body, location, status } = await ask(spelling);

        expect({ body, location, status }).toStrictEqual({ body: '', location: name, status: 307 });
      }
    });
  });

  describe('a path with nothing at it', () => {
    it.each([
      '/missing',
      '/docs/a%2Fb',
      '/posts',
      '/posts/a/b',
      '/about.html',
      '/about.rsc',
      '/%',
      '/404.html',
    ])('is the application’s own not-found: %s', async (target) => {
      await expect(ask(target)).resolves.toMatchObject({
        status: 404,
        type: HTML,
        cache: NEVER,
        body: 'file /404',
      });
    });

    it('tells a router only that nothing is there, and it loads the document', async () => {
      await expect(ask('/missing', { rsc: '1' })).resolves.toMatchObject({
        status: 404,
        type: null,
        body: '',
      });

      const part = await ask('/missing', TREE);

      expect(part.status).toBe(404);
      expect(part.headers.get('x-nextjs-postponed')).toBe('2');
    });

    it('is a page of its own where the error documents are asked for by name', async () => {
      await expect(ask('/404')).resolves.toMatchObject({ status: 404, body: 'file /404' });
      await expect(ask('/500')).resolves.toMatchObject({ status: 500, body: 'file /500' });
    });

    it('is no page where a file of the build is missing', async () => {
      await expect(ask('/_next/static/chunks/missing.js')).resolves.toMatchObject({
        status: 404,
        cache: NEVER,
        body: 'Not Found',
      });
    });
  });

  describe('a slash that Next.js takes away', () => {
    it.each([
      ['/about/', '/about'],
      ['/about/?a=1&b=%20', '/about?a=1&b=%20'],
      ['/robots.txt/', '/robots.txt'],
      ['/missing/', '/missing'],
      ['/posts/a%2Fb/', '/posts/a%2Fb'],
      ['//about', '/about'],
      ['/posts//x/', '/posts/x/'],
      ['//other.example/', '/other.example/'],
    ])('sends %s to %s for good', async (target, location) => {
      const response = await fetch(`${site.url.origin}${target}`, { redirect: 'manual' });

      expect([response.status, response.headers.get('location')]).toStrictEqual([308, location]);
    });

    it('is none of the root’s', async () => {
      await expect(ask('/')).resolves.toMatchObject({ status: 200 });
    });
  });
});
