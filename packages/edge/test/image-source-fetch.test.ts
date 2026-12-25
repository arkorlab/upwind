import type { ImagesConfig } from '@stayingupwind/core/images';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import type { IncomingRequest } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { pprDocument, seedSite } from './helpers/site.ts';

/** What an image's source is asked for with, and where it is asked for next. */

/** The hostnames `vitest.config.mts` routes to the edge: the site's own, and its `workers.dev` one. */
const HOST = 'site.example';
const ALIAS = 'site-edge.example.workers.dev';
const CDN = 'https://cdn.example';
const GATED = '/members/[name]';
const INTERNAL_INVALID = '"url" parameter is valid but internal response is invalid';
const UPSTREAM_INVALID = '"url" parameter is valid but upstream response is invalid';
const TIMED_OUT = '"url" parameter is valid but upstream response timed out';
const MAXIMUM_REDIRECTS = 2;
const SOURCE_BUDGET_MS = 7000;
const CONFIG: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  dangerouslyAllowLocalIP: false,
  sizes: [64],
  qualities: [75],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: MAXIMUM_REDIRECTS,
  maximumResponseBody: 1_000_000,
  remotePatterns: [
    { protocol: 'https', hostname: String.raw`^(?:cdn\.example)$`, pathname: '^.*$' },
  ],
  domains: [],
  localPatterns: [{ pathname: '^/images(?:/.*)?$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};
/** What the `fetch` of Next.js's own server sends, as a host asked by `next start` sees it. */
const SENT_BY_NEXT = {
  accept: '*/*',
  'accept-language': '*',
  'sec-fetch-mode': 'cors',
  'user-agent': 'node',
};

/** An image the optimizer passes on as it is, so that an answer says which source it is of. */
function image(name: string): Response {
  return new Response(`GIF89a ${name}`);
}

function redirect(location: string, status = 307): Response {
  return new Response(null, { status, headers: { location } });
}

/** Answers by URL. */
type Answers = Readonly<Record<string, () => Response>>;

/** What is asked for at a URL no answer is of is not there. */
function answerOf(answers: Answers | undefined, { url }: Request): Promise<Response> {
  return Promise.resolve(answers?.[url]?.() ?? new Response('not found', { status: 404 }));
}

interface SiteOptions {
  readonly files?: Readonly<Record<string, string>>;
  /** What the application's Worker answers. */
  readonly app?: Answers;
  /** What its middleware answers, which runs for `/images/guarded/`. */
  readonly middleware?: () => Response;
  readonly internet?: Answers;
  readonly now?: () => number;
}

/** A site that gates `/members/`, and the internet its sources may be on. */
async function served(options: SiteOptions = {}) {
  const site = await seedSite({
    document: pprDocument(),
    images: CONFIG,
    files: options.files,
    gates: { [GATED]: 'members' },
    gatedPathnames: { [GATED]: GATED },
    dynamicRoutes: [
      { sourceRegex: '^/members/(?<name>[^/]+?)(?:/)?$', route: GATED, gated: GATED },
    ],
  });
  const manifest: ProjectManifest = {
    ...site.manifest,
    middleware: { matchers: [{ sourceRegex: '^/images/guarded/' }] },
  };
  const asked: string[] = [];
  const fetched: Request[] = [];
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    ...(options.now !== undefined && { now: options.now }),
    fetchImpl: (input) => {
      const request = new Request(input);
      fetched.push(request);
      return answerOf(options.internet, request);
    },
    dispatchApp: (script, request) => {
      if (script === 'site-middleware') {
        const { middleware } = options;
        return Promise.resolve(
          middleware?.() ?? new Response(null, { headers: { 'x-middleware-next': '1' } }),
        );
      }
      asked.push(request.url);
      return answerOf(options.app, request);
    },
  });
  const get = async (source: string, headers: Readonly<Record<string, string>> = {}) => {
    const query = new URLSearchParams({ url: source, w: '64', q: '75' });
    const request: IncomingRequest = new Request(
      `https://${HOST}/_next/image?${query.toString()}`,
      { headers: { accept: 'image/webp', 'sec-fetch-dest': 'image', ...headers } },
    );
    const ctx = createExecutionContext();
    const response = await serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        ctx,
        runtime,
        host: standaloneHost(env),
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
    return { status: response.status, body };
  };
  return { get, asked, fetched };
}

/** A path of the site no other test asks for. */
function fresh(directory = 'images'): string {
  return `/${directory}/${crypto.randomUUID()}.gif`;
}

describe('an image source on the internet', () => {
  it('is asked for as Next.js’s own server asks, wherever a redirect leads, with nothing of the client’s', async () => {
    const path = fresh();
    const site = await served({
      internet: {
        [`${CDN}${path}`]: () => redirect(`https://moved.example${path}`),
        [`https://moved.example${path}`]: () => image(path),
      },
    });

    const answer = await site.get(`${CDN}${path}`, {
      cookie: 'session=visitor',
      'accept-language': 'ja',
      'user-agent': 'a browser',
    });

    expect(answer).toStrictEqual({ status: 200, body: `GIF89a ${path}` });
    expect(
      site.fetched.map(({ url, headers }) => [url, Object.fromEntries(headers)]),
    ).toStrictEqual([
      [`${CDN}${path}`, SENT_BY_NEXT],
      [`https://moved.example${path}`, SENT_BY_NEXT],
    ]);
  });
});

describe('an image source of the application that redirects', () => {
  it.each([301, 302, 303, 307, 308])(
    'leads to another path of it under a %s, whatever the patterns say of that one',
    async (status) => {
      const [first, second] = [fresh(), fresh('drawn')];
      const site = await served({
        app: {
          [`https://${HOST}${first}`]: () => redirect(`${second}?v=2`, status),
          [`https://${HOST}${second}?v=2`]: () => image(second),
        },
      });

      await expect(site.get(first)).resolves.toStrictEqual({
        status: 200,
        body: `GIF89a ${second}`,
      });
      // Kept under the source the request named: asked for again, neither is.
      await expect(site.get(first)).resolves.toMatchObject({ status: 200 });
      expect(site.asked).toStrictEqual([`https://${HOST}${first}`, `https://${HOST}${second}?v=2`]);
    },
  );

  it('leads to a file the build shipped, read from storage', async () => {
    const [first, shipped] = [fresh(), fresh()];
    const site = await served({
      files: { [shipped]: `GIF89a shipped ${shipped}` },
      app: { [`https://${HOST}${first}`]: () => redirect(shipped) },
    });

    await expect(site.get(first)).resolves.toStrictEqual({
      status: 200,
      body: `GIF89a shipped ${shipped}`,
    });
    expect(site.asked).toStrictEqual([`https://${HOST}${first}`]);
  });

  it('leads within the site by a URL of it, at the hostname the URL names', async () => {
    const [first, second] = [fresh(), fresh()];
    const site = await served({
      app: {
        [`https://${HOST}${first}`]: () => redirect(`https://${ALIAS}${second}`),
        [`https://${ALIAS}${second}`]: () => redirect(`${second}?drawn`),
        [`https://${ALIAS}${second}?drawn`]: () => image(second),
      },
    });

    await expect(site.get(first)).resolves.toStrictEqual({
      status: 200,
      body: `GIF89a ${second}`,
    });
    expect(site.fetched).toStrictEqual([]);
  });

  it('is one its proxy redirects as well, a shipped file’s included', async () => {
    const [guarded, shipped] = [fresh('images/guarded'), fresh()];
    const site = await served({
      files: { [guarded]: 'GIF89a guarded', [shipped]: `GIF89a shipped ${shipped}` },
      middleware: () => redirect(`https://${HOST}${shipped}`),
    });

    await expect(site.get(guarded)).resolves.toStrictEqual({
      status: 200,
      body: `GIF89a shipped ${shipped}`,
    });
    expect(site.asked).toStrictEqual([]);
  });

  it('leads out to the internet, to a host no pattern names, within the one count of redirects', async () => {
    const [near, far, last] = [fresh(), fresh(), fresh()];
    const site = await served({
      app: {
        [`https://${HOST}${near}`]: () => redirect(`https://moved.example${near}`),
        [`https://${HOST}${far}`]: () => redirect(`https://moved.example${far}`),
      },
      internet: {
        [`https://moved.example${near}`]: () => redirect(last),
        [`https://moved.example${far}`]: () => redirect(near),
        [`https://moved.example${last}`]: () => image(last),
      },
    });

    await expect(site.get(near)).resolves.toStrictEqual({ status: 200, body: `GIF89a ${last}` });
    expect(Object.fromEntries(site.fetched[0]?.headers ?? [])).toStrictEqual(SENT_BY_NEXT);
    await expect(site.get(far)).resolves.toStrictEqual({ status: 508, body: UPSTREAM_INVALID });
  });

  it('is refused once it has led through as many redirects as the configuration lets one', async () => {
    const path = fresh();
    const site = await served({ app: { [`https://${HOST}${path}`]: () => redirect(path) } });

    await expect(site.get(path)).resolves.toStrictEqual({ status: 508, body: INTERNAL_INVALID });
    expect(site.asked).toHaveLength(MAXIMUM_REDIRECTS + 1);
  });

  it.each([
    ['the optimizer', '/_next/image?url=%2Fa.gif&w=64&q=75', 'cannot be recursive'],
    [
      'the optimizer by the site’s own URL',
      `https://${ALIAS}/_next/image?url=%2Fa.gif&w=64&q=75`,
      'cannot be recursive',
    ],
    ['a host by its scheme’s own', '//cdn.example/a.gif', 'cannot be a protocol-relative URL (//)'],
    ['a path from its own', 'a.gif', 'is invalid'],
    ['off the web', 'ftp://cdn.example/a.gif', 'is invalid'],
    ['a local address', 'http://169.254.169.254/a.gif', 'is not allowed'],
  ])('leads no source to %s', async (_label, location, message) => {
    const path = fresh();
    const site = await served({ app: { [`https://${HOST}${path}`]: () => redirect(location) } });

    await expect(site.get(path)).resolves.toStrictEqual({
      status: 400,
      body: `"url" parameter ${message}`,
    });
    expect(site.asked).toHaveLength(1);
    expect(site.fetched).toStrictEqual([]);
  });

  it('leads no source to a gated route', async () => {
    const path = fresh();
    const site = await served({
      app: { [`https://${HOST}${path}`]: () => redirect('/members/a.gif') },
    });

    await expect(site.get(path)).resolves.toStrictEqual({ status: 400, body: INTERNAL_INVALID });
    expect(site.asked).toStrictEqual([`https://${HOST}${path}`]);
  });

  it('shares the budget of one source with where it leads', async () => {
    const [first, second] = [fresh(), fresh()];
    let now = 0;
    const site = await served({
      now: () => now,
      app: {
        [`https://${HOST}${first}`]: () => {
          now += SOURCE_BUDGET_MS;
          return redirect(second);
        },
        [`https://${HOST}${second}`]: () => image(second),
      },
    });

    await expect(site.get(first)).resolves.toStrictEqual({ status: 504, body: TIMED_OUT });
    expect(site.asked).toStrictEqual([`https://${HOST}${first}`]);
  });
});

describe('an image source the application answers no image for', () => {
  it.each([
    ['its own status', new Response('gone', { status: 410 }), 410],
    ['the status of a failure', new Response('failed', { status: 503 }), 503],
    ['a 500 for a redirect to nowhere', new Response(null, { status: 307 }), 500],
    ['a 500 for a status that is no error', new Response(null, { status: 304 }), 500],
    ['a 400 for an answer with no body', new Response(null, { status: 204 }), 400],
  ])('is refused under %s', async (_label, response, status) => {
    const path = fresh();
    const site = await served({ app: { [`https://${HOST}${path}`]: () => response } });

    await expect(site.get(path)).resolves.toStrictEqual({ status, body: INTERNAL_INVALID });
  });
});
