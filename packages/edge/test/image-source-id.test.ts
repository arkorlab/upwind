import { sha256Hex, sha256HexOfText } from '@stayingupwind/core/artifact';
import type { ImagesConfig } from '@stayingupwind/core/images';
import {
  appRuntimeSchema,
  type MiddlewareMatcher,
  type ProjectManifest,
  type StaticFileEntry,
} from '@stayingupwind/core/manifest';
import { IP_COUNTRY_HEADER, LOG_CORRELATION_HEADER } from '@stayingupwind/core/paas';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { blobObjectKey } from '@stayingupwind/host/storage';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';

import type { DispatchApp } from '../src/edge-runtime.ts';
import { type ImageSource, imageSourceId } from '../src/handlers/image-source.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { pprDocument, seedSite } from './helpers/site.ts';

const CURRENT = 'dpl_site';
const PREVIOUS = 'dpl_previous';
const HOST = 'site.example';
const PROJECT = 'site';

function imageIdentity(deploymentId = CURRENT, host = HOST, projectId = PROJECT) {
  return { projectId, app: { deploymentId }, forwarding: { previewHost: host } };
}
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
  remotePatterns: [],
  domains: [],
  localPatterns: [{ pathname: '^.*$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};

function file(sha256: string): StaticFileEntry {
  return { sha256, byteLength: 32, contentType: 'image/png', immutable: false };
}

function gated(sha256: string, href = '/logo.png'): Extract<ImageSource, { kind: 'blob' }> {
  return { kind: 'blob', file: file(sha256), href, gate: 'middleware' };
}

/** Different PNG signatures' payloads, passed through the test transformer as their own result. */
function png(text: string): Uint8Array {
  return concatBytes([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    encodeUtf8(text),
  ]);
}

async function store(bytes: Uint8Array): Promise<StaticFileEntry> {
  const sha256 = await sha256Hex(bytes);
  await env.ARTIFACTS.put(blobObjectKey(sha256), bytes);
  return { ...file(sha256), byteLength: bytes.byteLength };
}

/** Middleware covers only the file; the optimizer itself remains eligible for the shared cache. */
async function serving(
  matchers: readonly MiddlewareMatcher[] = [{ sourceRegex: '^/gated/' }],
  staticSource = false,
) {
  const prefix = staticSource ? '/_next/static/media/' : '/gated/';
  const path = `${prefix}${crypto.randomUUID()}.png`;
  const target = `${prefix}${crypto.randomUUID()}.png`;
  const site = await seedSite({ document: pprDocument(), images: CONFIG });
  const now = png(`current image ${path}`);
  const before = png(`previous image ${path}`);
  const [own, kept] = await Promise.all([store(now), store(before)]);
  const app = {
    deploymentId: CURRENT,
    scriptName: 'site-app',
    middlewareScriptName: 'site-middleware',
  };
  const current = {
    ...own,
    deploymentId: CURRENT,
    previous: { ...kept, deploymentId: PREVIOUS },
  };
  const manifest: ProjectManifest = {
    ...site.manifest,
    deployment: { ...site.manifest.deployment, dplId: CURRENT },
    middleware: { matchers: [...matchers] },
    staticFiles: {
      [path]: current,
      [target]: own,
    },
  };
  const middleware = vi.fn<DispatchApp>(() =>
    Promise.resolve(new Response(null, { headers: { 'x-middleware-next': '1' } })),
  );
  const transform = vi.fn(async (source: ReadableStream<Uint8Array>) => {
    const bytes = await new Response(source).arrayBuffer();
    return { contentType: 'image/webp', body: new Blob([bytes]).stream() };
  });
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: middleware,
    transformImage: transform,
  });
  const get = async (
    dpl: string,
    country?: string,
    options: {
      readonly projectId?: string;
      readonly transform?: boolean;
      readonly fileStatus?: number;
      readonly targetStatus?: number;
      readonly scheme?: 'http' | 'https';
    } = {},
  ) => {
    const projectId = options.projectId ?? site.pointer.projectId;
    const query = new URLSearchParams({ url: path, w: '64', q: '75', dpl });
    const request = new Request<unknown, IncomingRequestCfProperties>(
      `${options.scheme ?? 'https'}://${HOST}/_next/image?${query.toString()}`,
      {
        headers: {
          accept: 'image/webp',
          'sec-fetch-dest': 'image',
          'cf-connecting-ip': '203.0.113.7',
          'x-visitor-data': 'private',
        },
      },
    );
    if (country !== undefined) {
      Object.defineProperty(request, 'cf', { value: { country } });
    }
    const ctx = createExecutionContext();
    const response = await serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        ctx,
        runtime: options.transform === false ? { ...runtime, transformImage: undefined } : runtime,
        host: standaloneHost(env),
        pointer: { ...site.pointer, projectId, app },
        pointerMs: 0,
        privateDelivery: false,
        cspReportingPath: undefined,
      },
      {
        manifestLookup: Promise.resolve({
          kind: 'found',
          value: {
            ...manifest,
            projectId,
            staticFiles: {
              ...manifest.staticFiles,
              [path]: {
                ...current,
                ...(options.fileStatus !== undefined && { status: options.fileStatus }),
              },
              [target]: {
                ...own,
                ...(options.targetStatus !== undefined && { status: options.targetStatus }),
              },
            },
          },
        }),
        policyLookup: Promise.resolve({
          kind: 'found',
          source: 'exact',
          policy: DEFAULT_DELIVERY_POLICY,
        }),
      },
    );
    const body = new Uint8Array(await response.arrayBuffer());
    await waitOnExecutionContext(ctx);
    return { response, body };
  };
  return { get, now, before, target, middleware, transform };
}

describe('an optimized image source identity', () => {
  it.each([
    [204, 400],
    [205, 400],
    [302, 500],
    [404, 404],
    [500, 500],
  ])(
    'rejects a shipped source with status %s, by %s, even beside an existing healthy image cache entry',
    async (fileStatus, status) => {
      const served = await serving([]);
      const first = await served.get(CURRENT);
      const get = vi.spyOn(env.ARTIFACTS, 'get');
      try {
        const refused = await served.get(CURRENT, undefined, { fileStatus });
        const healthy = await served.get(CURRENT);

        expect(first.response.status).toBe(200);
        expect(refused.response.status).toBe(status);
        expect(new TextDecoder().decode(refused.body)).toContain('internal response is invalid');
        expect(healthy.response.headers.get('x-nextjs-cache')).toBe('HIT');
        expect(served.transform).toHaveBeenCalledTimes(1);
        expect(served.middleware).not.toHaveBeenCalled();
        expect(get).not.toHaveBeenCalled();
      } finally {
        get.mockRestore();
      }
    },
  );

  it.each([404, 500])(
    'rejects a middleware-selected shipped source with status %s, by that status',
    async (targetStatus) => {
      const served = await serving();
      served.middleware.mockResolvedValueOnce(
        new Response(null, {
          headers: { 'x-middleware-rewrite': `https://${HOST}${served.target}` },
        }),
      );
      const get = vi.spyOn(env.ARTIFACTS, 'get');
      try {
        const refused = await served.get(CURRENT, undefined, { targetStatus });

        expect(refused.response.status).toBe(targetStatus);
        expect(served.transform).not.toHaveBeenCalled();
        expect(served.middleware).toHaveBeenCalledTimes(1);
        expect(get).not.toHaveBeenCalled();
      } finally {
        get.mockRestore();
      }
    },
  );

  it('uses a successful middleware rewrite status over the shipped file status', async () => {
    const served = await serving();
    served.middleware.mockResolvedValueOnce(
      new Response(null, {
        status: 201,
        headers: { 'x-middleware-rewrite': `https://${HOST}${served.target}` },
      }),
    );

    const result = await served.get(CURRENT, undefined, { targetStatus: 404 });

    expect(result.response.status).toBe(200);
    expect(result.body).toStrictEqual(served.now);
    expect(served.middleware).toHaveBeenCalledTimes(1);
    expect(served.transform).toHaveBeenCalledTimes(1);
  });

  it('separates cached originals from a subsequently enabled transformer and keeps both warm', async () => {
    const served = await serving([{ sourceRegex: '^/_next/static/media/' }], true);
    const resized = png('resized');
    served.transform.mockImplementation(async (source) => {
      await new Response(source).arrayBuffer();
      return { contentType: 'image/webp', body: new Blob([resized]).stream() };
    });

    const original = await served.get(CURRENT, undefined, { transform: false });
    const transformed = await served.get(CURRENT);
    const transformedHit = await served.get(CURRENT);
    const originalHit = await served.get(CURRENT, undefined, { transform: false });

    expect([original.body, transformed.body, transformedHit.body, originalHit.body]).toStrictEqual([
      served.now,
      resized,
      resized,
      served.now,
    ]);
    expect(transformed.response.headers.get('x-nextjs-cache')).toBe('MISS');
    expect(transformedHit.response.headers.get('x-nextjs-cache')).toBe('HIT');
    expect(originalHit.response.headers.get('x-nextjs-cache')).toBe('HIT');
    expect(served.transform).toHaveBeenCalledTimes(1);
    expect(served.middleware).toHaveBeenCalledTimes(2);
  });

  it('isolates projects sharing a hostname, deployment, gated source and configuration', async () => {
    const served = await serving();
    const one = png('first project');
    const two = png('second project');
    served.middleware
      .mockResolvedValueOnce(new Response(one, { headers: { 'content-type': 'image/png' } }))
      .mockResolvedValueOnce(new Response(two, { headers: { 'content-type': 'image/png' } }));

    const first = await served.get(CURRENT, undefined, { projectId: 'first-project' });
    const other = await served.get(CURRENT, undefined, { projectId: 'second-project' });
    const repeated = await served.get(CURRENT, undefined, { projectId: 'first-project' });

    expect([first.body, other.body, repeated.body]).toStrictEqual([one, two, one]);
    expect(other.response.headers.get('x-nextjs-cache')).toBe('MISS');
    expect(repeated.response.headers.get('x-nextjs-cache')).toBe('HIT');
    expect(served.middleware).toHaveBeenCalledTimes(2);
    expect(served.transform).toHaveBeenCalledTimes(2);
  });

  it.each([
    { kind: 'local', source: { kind: 'local', href: '/dynamic.png' } },
    { kind: 'middleware', source: gated('a'.repeat(64)) },
    { kind: 'reserved', source: { ...gated('a'.repeat(64)), gate: 'reserved' } },
  ] as const)(
    'keeps URL-significant project names apart for a $kind source in the actual cache',
    async ({ source }) => {
      const cache = await caches.open(`project-image-identity-${crypto.randomUUID()}`);
      const keys = await Promise.all(
        ['a/../local:b', 'b', 'a%2Fb', 'a/b', '\u{D800}', '\u{D801}'].map(async (project) => {
          const id = await imageSourceId(source, imageIdentity(CURRENT, HOST, project));
          return new Request(`https://images.test.invalid/${id}/64/75/image/webp`);
        }),
      );

      expect(new Set(keys.map((key) => key.url)).size).toBe(keys.length);

      for (const [index, key] of keys.entries()) {
        await cache.put(
          key,
          new Response(String(index), { headers: { 'cache-control': 'max-age=60' } }),
        );
      }
      for (const [index, key] of keys.entries()) {
        await expect((await cache.match(key))?.text()).resolves.toBe(String(index));
      }
    },
  );

  it('keeps source middleware anonymous before sharing its result between countries', async () => {
    const served = await serving();
    const anonymous = png('anonymous');
    served.middleware.mockImplementation((_script, request) => {
      const bytes = png(request.headers.get(IP_COUNTRY_HEADER) ?? 'anonymous');
      return Promise.resolve(
        new Response(bytes, {
          headers: { 'content-type': 'image/png' },
        }),
      );
    });

    const first = await served.get(CURRENT, 'JP');
    const second = await served.get(CURRENT, 'US');

    expect(first.body).toStrictEqual(anonymous);
    expect(second.body).toStrictEqual(anonymous);
    expect(second.response.headers.get('x-nextjs-cache')).toBe('HIT');
    expect(served.middleware).toHaveBeenCalledTimes(1);
    expect(served.transform).toHaveBeenCalledTimes(1);

    const source = served.middleware.mock.calls[0]?.[1];

    const forwarding = ['x-forwarded-host', 'x-forwarded-proto', 'via'];

    expect(forwarding.map((name) => source?.headers.get(name))).toStrictEqual([
      HOST,
      'https',
      '1.1 arkor-edge',
    ]);

    for (const name of [
      LOG_CORRELATION_HEADER,
      'cf-connecting-ip',
      IP_COUNTRY_HEADER,
      'x-forwarded-for',
      'x-visitor-data',
    ]) {
      expect(source?.headers.has(name)).toBe(false);
    }
  });

  /**
   * A rule that sends plain HTTP on to HTTPS answers no image: asked as the visitor came, a source
   * would be refused for the next visitor over HTTPS too, who is answered by the same result.
   */
  it('asks a source over HTTPS, whichever scheme the visitor who wants it came over', async () => {
    const served = await serving();
    served.middleware.mockImplementation((script) => {
      return Promise.resolve(
        script === 'site-middleware'
          ? new Response(null, {
              headers: { 'x-middleware-rewrite': `https://${HOST}/made/on-demand.png` },
            })
          : new Response(png('made on demand'), { headers: { 'content-type': 'image/png' } }),
      );
    });

    const first = await served.get(CURRENT, undefined, { scheme: 'http' });
    const second = await served.get(CURRENT);
    const asked = served.middleware.mock.calls.map(([script, request]) => {
      return [
        script,
        new URL(request.url).protocol,
        request.headers.get('x-forwarded-proto'),
      ] as const;
    });

    expect(asked).toStrictEqual([
      ['site-middleware', 'https:', 'https'],
      ['site-app', 'https:', 'https'],
    ]);
    expect(first.body).toStrictEqual(png('made on demand'));
    expect(second.body).toStrictEqual(png('made on demand'));
    expect(second.response.headers.get('x-nextjs-cache')).toBe('HIT');
  });

  it.each(['has', 'missing'] as const)(
    'judges a source matcher with a %s country condition as an anonymous source',
    async (condition) => {
      const served = await serving([
        {
          sourceRegex: '^/gated/',
          [condition]: [{ type: 'header', key: IP_COUNTRY_HEADER, value: 'JP' }],
        },
      ]);
      const response = await served.get(CURRENT, 'JP');

      expect(response.response.status).toBe(200);
      expect(response.body).toStrictEqual(served.now);
      expect(served.middleware).toHaveBeenCalledTimes(condition === 'missing' ? 1 : 0);
    },
  );

  it.each([
    { first: 'a/../local:b', second: 'b' },
    { first: String.raw`a\..\local:b`, second: 'b' },
    { first: 'depl\noyment', second: 'deployment' },
    { first: 'depl\royment', second: 'deployment' },
  ])(
    'keeps deployment IDs $first and $second apart in the actual URL cache',
    async ({ first, second }) => {
      const source: ImageSource = { kind: 'local', href: '/dynamic.png' };
      const host = `${crypto.randomUUID()}.example`;
      const key = async (deploymentId: string): Promise<Request> => {
        expect(appRuntimeSchema.validate({ deploymentId, scriptName: 'site-app' })).toBe(true);

        return new Request(
          `https://images.test.invalid/${await imageSourceId(source, imageIdentity(deploymentId, host))}/64/75/image/webp`,
        );
      };
      const [one, two] = await Promise.all([key(first), key(second)]);
      const cache = await caches.open('image-source-url-identity');
      await cache.put(
        one,
        new Response('first image', { headers: { 'cache-control': 'max-age=60' } }),
      );

      expect(one.url).not.toBe(two.url);
      await expect(cache.match(two)).resolves.toBeUndefined();
      await expect((await cache.match(one))?.text()).resolves.toBe('first image');
    },
  );

  it('keeps literal escapes and distinct UTF-16 strings apart without refusing a valid ID', async () => {
    const source: ImageSource = { kind: 'local', href: '/dynamic.png' };
    const deployments = ['a/b', 'a%2Fb', '\u{D800}', '\u{D801}', String.raw`\ud800`, '\u{FFFD}'];
    const ids = await Promise.all(
      deployments.map((id) => imageSourceId(source, imageIdentity(id))),
    );
    const urls = ids.map((id) => new Request(`https://images.test.invalid/${id}`).url);

    expect(new Set(urls).size).toBe(deployments.length);
  });

  it.each(['middleware', 'reserved'] as const)(
    'separates selected file bytes behind a %s gate at the same deployment, host and path',
    async (gate) => {
      const now = { ...gated('a'.repeat(64)), gate };
      const before = { ...gated('b'.repeat(64)), gate };

      const [current, previous] = await Promise.all([
        imageSourceId(now, imageIdentity()),
        imageSourceId(before, imageIdentity()),
      ]);

      expect(previous).not.toBe(current);
      expect(current).toMatch(/^local:site:dpl_site:site\.example:[0-9a-f]{64}$/u);
    },
  );

  it('keeps a gated file separated by deployment, host and path, and reuses the same selected bytes', async () => {
    const source = gated('a'.repeat(64));
    const current = await imageSourceId(source, imageIdentity());
    const otherPath = gated('a'.repeat(64), '/other.png');

    await expect(imageSourceId(source, imageIdentity())).resolves.toBe(current);
    await expect(imageSourceId(source, imageIdentity(PREVIOUS))).resolves.not.toBe(current);
    await expect(imageSourceId(source, imageIdentity(CURRENT, 'other.example'))).resolves.not.toBe(
      current,
    );
    await expect(imageSourceId(otherPath, imageIdentity())).resolves.not.toBe(current);
  });

  it('keeps content-addressed and remote identities while namespacing local images', async () => {
    const sha256 = 'a'.repeat(64);
    const source: ImageSource = {
      kind: 'blob',
      file: file(sha256),
      href: '/logo.png',
      gate: 'none',
    };
    const local = '/draw.png';
    const remote = 'https://cdn.example/logo.png';

    await expect(imageSourceId(source, imageIdentity())).resolves.toBe(`blob:${sha256}`);
    await expect(imageSourceId(source, imageIdentity(PREVIOUS, 'other.example'))).resolves.toBe(
      `blob:${sha256}`,
    );
    await expect(imageSourceId({ kind: 'local', href: local }, imageIdentity())).resolves.toBe(
      `local:${PROJECT}:${CURRENT}:${HOST}:${await sha256HexOfText(local)}`,
    );
    await expect(imageSourceId({ kind: 'remote', href: remote }, imageIdentity())).resolves.toBe(
      `remote:${await sha256HexOfText(remote)}`,
    );
  });

  it.each([CURRENT, PREVIOUS])(
    'keeps both builds in separate optimized entries when %s fills the cache first',
    async (first) => {
      const served = await serving();
      const second = first === CURRENT ? PREVIOUS : CURRENT;
      const expected =
        first === CURRENT ? [served.now, served.before] : [served.before, served.now];

      const filled = await served.get(first);
      const other = await served.get(second);
      const repeated = await served.get(first);

      expect(filled.response.status).toBe(200);
      expect(other.response.status).toBe(200);
      expect(other.response.headers.get('x-nextjs-cache')).toBe('MISS');
      expect(repeated.response.headers.get('x-nextjs-cache')).toBe('HIT');
      expect([filled.body, other.body, repeated.body]).toStrictEqual([
        expected[0],
        expected[1],
        expected[0],
      ]);
      expect(served.transform).toHaveBeenCalledTimes(2);
      expect(served.middleware).toHaveBeenCalledTimes(2);
    },
  );
});
