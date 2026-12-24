import type { ImagesConfig } from '@stayingupwind/core/images';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EdgeHost } from '../src/edge-host.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import type { IncomingRequest } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { pprDocument, seedSite } from './helpers/site.ts';

/**
 * An image source named by a URL of the site itself, as an application writes one whose URLs are
 * built on its public address: what `next start` fetches from itself over the network is a path of
 * the application here, answered from wherever a source named by its path is.
 */

/** The hostnames `vitest.config.mts` routes to the edge: the site's own, and its `workers.dev` one. */
const HOST = 'site.example';
const ALIAS = 'site-edge.example.workers.dev';
const GATED = '/members/[name]';
const RECURSIVE = '"url" parameter cannot be recursive';
const NOT_ALLOWED = '"url" parameter is not allowed';
const UPSTREAM_INVALID = '"url" parameter is valid but upstream response is invalid';
const INTERNAL_INVALID = '"url" parameter is valid but internal response is invalid';
const CONFIG: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  dangerouslyAllowLocalIP: false,
  sizes: [64],
  qualities: [75],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 1_000_000,
  remotePatterns: [
    {
      hostname: String.raw`^(?:site\.example|site-edge\.example\.workers\.dev)$`,
      pathname: '^.*$',
    },
  ],
  domains: [],
  // None of these paths is a source by its path alone: it is the URL's pattern that allows one.
  localPatterns: [{ pathname: '^/elsewhere$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};

interface SiteOptions {
  readonly host?: Partial<EdgeHost>;
  readonly images?: Partial<ImagesConfig>;
  /** What answers anywhere but at the site. */
  readonly elsewhere?: () => Response;
}

/** A site that ships one image, runs a proxy over `/guarded/`, gates `/members/` and draws the rest. */
async function served(options: SiteOptions = {}) {
  const id = crypto.randomUUID();
  const shipped = `/${id}.gif`;
  const guarded = `/guarded/${id}.gif`;
  const site = await seedSite({
    document: pprDocument(),
    images: { ...CONFIG, ...options.images },
    files: { [shipped]: `GIF89a shipped ${id}`, [guarded]: `GIF89a guarded ${id}` },
    gates: { [GATED]: 'members' },
    gatedPathnames: { [GATED]: GATED },
    dynamicRoutes: [
      { sourceRegex: '^/members/(?<name>[^/]+?)(?:/)?$', route: GATED, gated: GATED },
    ],
  });
  const manifest: ProjectManifest = {
    ...site.manifest,
    middleware: { matchers: [{ sourceRegex: '^/guarded/' }] },
  };
  const asked: { readonly script: string; readonly url: string }[] = [];
  const fetched: string[] = [];
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    fetchImpl: (request) => {
      fetched.push(new Request(request).url);
      return Promise.resolve(options.elsewhere?.() ?? new Response('GIF89a another host'));
    },
    dispatchApp: (script, request) => {
      asked.push({ script, url: request.url });
      return Promise.resolve(
        script === 'site-middleware'
          ? new Response(null, { headers: { 'x-middleware-next': '1' } })
          : new Response(`GIF89a drawn for ${request.url}`),
      );
    },
  });
  const get = async (source: string, origin = `https://${HOST}`) => {
    const query = new URLSearchParams({ url: source, w: '64', q: '75' });
    const request: IncomingRequest = new Request(`${origin}/_next/image?${query.toString()}`, {
      headers: { accept: 'image/webp', 'sec-fetch-dest': 'image' },
    });
    const ctx = createExecutionContext();
    const response = await serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        ctx,
        runtime,
        host: { ...standaloneHost(env), ...options.host },
        pointer: {
          ...site.pointer,
          app: {
            deploymentId: 'dpl_site',
            scriptName: 'site-app',
            middlewareScriptName: 'site-middleware',
          },
        },
        pointerMs: 0,
        privateDelivery: false,
        cspReportingPath: undefined,
      },
      {
        manifestLookup: Promise.resolve({ kind: 'found', value: manifest }),
        policyLookup: Promise.resolve({
          kind: 'found',
          source: 'exact',
          policy: DEFAULT_DELIVERY_POLICY,
        }),
      },
    );
    const body = new TextDecoder().decode(await response.arrayBuffer());
    await waitOnExecutionContext(ctx);
    return { status: response.status, body, cache: response.headers.get('x-nextjs-cache') };
  };
  return { id, shipped, guarded, get, asked, fetched };
}

describe('an image source at a URL of the site itself', () => {
  it.each(['https:', 'http:'])(
    'is the file the build shipped there, asked of nobody (%s)',
    async (scheme) => {
      const site = await served();

      const image = await site.get(`${scheme}//${HOST}${site.shipped}?v=2`);

      expect(image).toMatchObject({ status: 200, body: `GIF89a shipped ${site.id}` });
      expect(site.asked).toStrictEqual([]);
      expect(site.fetched).toStrictEqual([]);
    },
  );

  it('is asked of the application where the build shipped no file, its query with it', async () => {
    const site = await served();
    const url = `https://${HOST}/draw/${site.id}?width=2`;

    const image = await site.get(url);

    expect(image).toMatchObject({ status: 200, body: `GIF89a drawn for ${url}` });
    expect(site.asked).toStrictEqual([{ script: 'site-app', url }]);
    expect(site.fetched).toStrictEqual([]);
  });

  it('passes the proxy that covers its path', async () => {
    const site = await served();

    const image = await site.get(`https://${HOST}${site.guarded}`);

    expect(image).toMatchObject({ status: 200, body: `GIF89a guarded ${site.id}` });
    expect(site.asked).toStrictEqual([
      { script: 'site-middleware', url: `https://${HOST}${site.guarded}` },
    ]);
  });

  it('is refused where its path is a gated route’s, as the path alone is', async () => {
    const site = await served();

    const image = await site.get(`https://${HOST}/members/${site.id}.gif`);

    expect(image).toMatchObject({ status: 400, body: INTERNAL_INVALID });
    expect(site.asked).toStrictEqual([]);
    expect(site.fetched).toStrictEqual([]);
  });

  /** However deep the URL nests, and however its path is written: the optimizer never asks itself. */
  it.each([
    `https://${HOST}/_next/image?url=%2Fa.gif&w=64&q=75`,
    `http://${HOST.toUpperCase()}./_next%2Fimage?url=%2Fa.gif&w=64&q=75`,
    `https://${ALIAS}/_next/image/?url=%2Fa.gif&w=64&q=75`,
  ])('is refused where it is the optimizer’s own: %s', async (url) => {
    const site = await served();

    await expect(site.get(url)).resolves.toMatchObject({ status: 400, body: RECURSIVE });
    expect(site.asked).toStrictEqual([]);
    expect(site.fetched).toStrictEqual([]);
  });

  it('is refused where no pattern of the configuration allows its host', async () => {
    const site = await served();

    await expect(site.get(`https://${HOST}.other.example${site.shipped}`)).resolves.toMatchObject({
      status: 400,
      body: NOT_ALLOWED,
    });
  });

  /** What answers there may be another server; and the edge fetches nothing from its own hostname. */
  it.each([`https://${HOST}:8443/a.gif`, `https://${HOST}//other.example/a.gif`])(
    'is neither the application’s nor fetched at an address the edge cannot tell: %s',
    async (url) => {
      const site = await served();

      await expect(site.get(url)).resolves.toMatchObject({ status: 400, body: UPSTREAM_INVALID });
      expect(site.asked).toStrictEqual([]);
      expect(site.fetched).toStrictEqual([]);
    },
  );

  it('is the site’s at the port the request came in on', async () => {
    const site = await served();
    const origin = `https://${HOST}:8787`;

    await expect(site.get(`${origin}${site.shipped}`, origin)).resolves.toMatchObject({
      status: 200,
      body: `GIF89a shipped ${site.id}`,
    });
  });

  describe('on a machine of its own, as a preview’s edge is', () => {
    const LOCAL = ['localhost', '127.0.0.1', '192.168.0.5'];
    const ORIGIN = 'http://localhost:8787';
    /** As the preview's host names itself, whose application allows any URL of the machine. */
    const machine = {
      host: { ownHostnames: LOCAL, siteHostnames: LOCAL },
      images: { dangerouslyAllowLocalIP: true, remotePatterns: [], domains: LOCAL },
    };

    it.each(LOCAL)('is another server’s at another port, and fetched from it: %s', async (host) => {
      const site = await served(machine);
      const url = `http://${host}:9000/${site.id}.gif`;

      await expect(site.get(url, ORIGIN)).resolves.toMatchObject({
        status: 200,
        body: 'GIF89a another host',
      });
      expect(site.fetched).toStrictEqual([url]);
    });

    it('is not fetched from the edge’s own port, by whichever name a redirect leads there', async () => {
      const site = await served({
        ...machine,
        elsewhere: () => Response.redirect('http://127.0.0.1:8787/a.gif'),
      });
      const url = `http://localhost:9000/${site.id}.gif`;

      await expect(site.get(url, ORIGIN)).resolves.toMatchObject({
        status: 400,
        body: UPSTREAM_INVALID,
      });
      expect(site.fetched).toStrictEqual([url]);
    });

    it('is fetched from no port where the configuration allows no local address', async () => {
      const images = { ...machine.images, dangerouslyAllowLocalIP: false };
      const site = await served({ ...machine, images });

      await expect(site.get(`http://localhost:9000/${site.id}.gif`, ORIGIN)).resolves.toMatchObject(
        { status: 400, body: NOT_ALLOWED },
      );
      expect(site.fetched).toStrictEqual([]);
    });
  });

  /** A middleware may answer each hostname of a site otherwise, and so may a route. */
  it('is asked for at the hostname it names, and kept under that one', async () => {
    const site = await served();
    const path = `/draw/${site.id}`;

    const other = await site.get(`https://${ALIAS}${path}`);
    const own = await site.get(`https://${HOST}${path}`);
    const again = await site.get(`https://${ALIAS}${path}`, `https://${ALIAS}`);

    expect(other).toMatchObject({
      body: `GIF89a drawn for https://${ALIAS}${path}`,
      cache: 'MISS',
    });
    expect(own).toMatchObject({ body: `GIF89a drawn for https://${HOST}${path}`, cache: 'MISS' });
    expect(again).toMatchObject({ body: other.body, cache: 'HIT' });
    expect(site.asked).toHaveLength(2);
  });

  /** On a host of many sites another's hostname is the host's own, and not this site's. */
  it('is refused at another hostname of the host that is not said to be the site’s', async () => {
    const site = await served({ host: { siteHostnames: undefined } });

    const other = await site.get(`https://${ALIAS}${site.shipped}`);
    const own = await site.get(`https://${HOST}${site.shipped}`);

    expect(other).toMatchObject({ status: 400, body: UPSTREAM_INVALID });
    expect(own).toMatchObject({ status: 200, body: `GIF89a shipped ${site.id}` });
    expect(site.fetched).toStrictEqual([]);
  });
});
