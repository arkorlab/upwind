import { sha256HexOfText } from '@stayingupwind/core/artifact';
import {
  type ProjectManifest,
  type RouteEntry,
  serializeManifest,
  type StaticFileAssetPrefix,
} from '@stayingupwind/core/manifest';
import {
  NEXT_ROUTER_SEGMENT_PREFETCH_HEADER,
  RSC_HEADER,
  VALIDATION_HEADER,
} from '@stayingupwind/core/request';
import type { EdgePointer } from '@stayingupwind/host/delivery';
import { encodeDocumentManifestBrotli } from '@stayingupwind/host/manifest-brotli';
import { kvBrotliManifestKey, kvManifestKey, r2ManifestKey } from '@stayingupwind/host/storage';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { assert, describe, expect, it, vi } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { manifestStateFromPointer } from '../src/preview/state.ts';
import { requestManifestView, serveFromPointer, startReads } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { standalonePointer } from '../src/standalone/pointer.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

const CREDENTIALS = { cookies: [], headers: [] };
const FLIGHT = { [RSC_HEADER]: '1' };
const SEGMENT = { ...FLIGHT, [NEXT_ROUTER_SEGMENT_PREFETCH_HEADER]: '/tree' };

async function setup(
  files?: Record<string, string>,
  staticFileAssetPrefix?: StaticFileAssetPrefix,
) {
  const page = pprDocument();
  const site = await seedSite({
    document: page,
    segments: { '/tree': 'part' },
    files,
    staticFileAssetPrefix,
  });
  const entry = site.manifest.routes['/'];
  assert(entry?.segments !== undefined);
  const document = { ...entry, preloads: ['</style.css>; rel=preload; as=style'] };
  delete document.segments;
  const segment = { ...entry };
  const flight = { ...entry };
  delete flight.segments;
  const bytes = new Map<string, ArrayBuffer | undefined>();
  async function store(manifest: ProjectManifest) {
    const text = serializeManifest(manifest);
    const id = await sha256HexOfText(text);
    bytes.set(kvManifestKey(id), new Uint8Array(new TextEncoder().encode(text)).buffer);
    return id;
  }
  function withRoute(route: RouteEntry): ProjectManifest {
    return { ...site.manifest, routes: { '/': route } };
  }
  const full = await store(withRoute({ ...entry, preloads: document.preloads }));
  const views = {
    document: await store(withRoute(document)),
    segment: await store(withRoute(segment)),
    flight: await store(withRoute(flight)),
  };
  const pointer = {
    ...site.pointer,
    manifestId: full,
    manifestViews: views,
    selectedPolicy: 'builtin',
  };
  const get = vi.fn((key: string, options: KVNamespaceGetOptions<'arrayBuffer'>) => {
    return key.startsWith('manifest:')
      ? Promise.resolve(bytes.get(key) ?? null)
      : env.EDGE_STATE.get(key, options);
  });
  const bindings = { ...env, EDGE_STATE: { get } as unknown as KVNamespace };
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: () => Promise.resolve(htmlResponse(page.suffix)),
  });
  async function read(request: ReturnType<typeof navigation>, active: EdgePointer = pointer) {
    const ctx = createExecutionContext();
    const { manifestLookup, policyLookup } = startReads({
      request,
      pointer: active,
      url: new URL(request.url),
      env: bindings,
      runtime,
      ctx,
      host: { credentials: CREDENTIALS },
    });
    const [stored] = await Promise.all([manifestLookup, policyLookup]);
    await waitOnExecutionContext(ctx);
    return manifestStateFromPointer({
      runtime,
      pointer: active,
      stored,
      pathname: '/',
      privateDelivery: false,
      cspReportingPath: undefined,
    });
  }
  async function serve(request: ReturnType<typeof navigation>) {
    const ctx = createExecutionContext();
    const response = await serveFromPointer({
      request,
      url: new URL(request.url),
      env: bindings,
      runtime,
      ctx,
      host: standaloneHost(env),
      pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    });
    const body = await response.text();
    await waitOnExecutionContext(ctx);
    return { status: response.status, body };
  }
  const keys = () =>
    get.mock.calls.map(([key]) => key).filter((key) => key.startsWith('manifest:'));
  return {
    bytes,
    read,
    store,
    serve,
    get,
    keys,
    full,
    views,
    pointer,
    manifest: site.manifest,
    runtime,
  };
}

function corruptSidecar(fault: 'missing' | 'truncated' | 'wrong digest'): ArrayBuffer | undefined {
  if (fault === 'missing') return;
  if (fault === 'truncated') return new Uint8Array([0]).buffer;
  const other = encodeDocumentManifestBrotli('other'.repeat(100));
  assert(other !== undefined);
  return new Uint8Array(other).buffer;
}

describe('request-specific manifest reads', () => {
  it('reads only the advertised Brotli key for HTML, and reuses the decoded view', async () => {
    const { bytes, keys, read, views, pointer, full } = await setup();
    const raw = bytes.get(kvManifestKey(views.document));
    assert(raw !== undefined);
    const packed = encodeDocumentManifestBrotli(new TextDecoder().decode(raw));
    assert(packed !== undefined);
    const key = kvBrotliManifestKey(views.document);
    bytes.set(key, new Uint8Array(packed).buffer);
    const active = { ...pointer, manifestViews: { ...views, documentEncoding: 'br' as const } };
    const state = await read(navigation('/'), active);

    expect(state.manifestId).toBe(full);
    expect(state.manifest?.routes['/']?.preloads).toBeDefined();

    await read(navigation('/'), active);

    expect(keys()).toStrictEqual([key]);
  });

  it('reads the ordinary KV bytes for Flight when it shares the document digest', async () => {
    const { keys, read, views, pointer } = await setup();
    const state = await read(navigation('/', { headers: FLIGHT }), {
      ...pointer,
      manifestViews: { ...views, flight: views.document, documentEncoding: 'br' },
    });

    expect(state.mode).toBe('edge');
    expect(keys()).toStrictEqual([kvManifestKey(views.document)]);
  });

  it.each(['missing', 'truncated', 'wrong digest'] as const)(
    'recovers the raw KV document when the encoded value is %s',
    async (fault) => {
      const { bytes, keys, read, views, pointer } = await setup();
      const key = kvBrotliManifestKey(views.document);
      const corrupted = corruptSidecar(fault);
      bytes.set(key, corrupted);
      const state = await read(navigation('/'), {
        ...pointer,
        manifestViews: { ...views, documentEncoding: 'br' },
      });

      expect(state.manifest?.routes['/']?.preloads).toBeDefined();
      expect(keys()).toStrictEqual([key, kvManifestKey(views.document)]);
    },
  );

  it.each(['missing', 'truncated', 'wrong digest'] as const)(
    'recovers the durable view when raw KV is absent and the Brotli copy is %s',
    async (fault) => {
      const { bytes, keys, read, views, pointer } = await setup();
      const rawKey = kvManifestKey(views.document);
      const raw = bytes.get(rawKey);
      assert(raw !== undefined);
      bytes.delete(rawKey);
      bytes.set(kvBrotliManifestKey(views.document), corruptSidecar(fault));
      const durableKey = r2ManifestKey(views.document);
      await env.ARTIFACTS.put(durableKey, raw);
      try {
        const state = await read(navigation('/'), {
          ...pointer,
          manifestViews: { ...views, documentEncoding: 'br' },
        });

        expect(state.manifest?.routes['/']?.preloads).toBeDefined();
        expect(keys()).toStrictEqual([kvBrotliManifestKey(views.document), rawKey]);
      } finally {
        await env.ARTIFACTS.delete(durableKey);
      }
    },
  );

  it.each([
    ['document', {}, false, true],
    ['segment', SEGMENT, true, false],
    ['flight', FLIGHT, false, false],
  ] as const)(
    'reads only the %s digest and keeps the canonical serving identity',
    async (kind, headers, segments, preloads) => {
      const { read, keys, views, full } = await setup();
      const state = await read(navigation('/', { headers }));

      expect(state.manifestId).toBe(full);
      expect(state.mode).toBe('edge');
      expect(state.manifest?.routes['/']?.segments !== undefined).toBe(segments);
      expect(state.manifest?.routes['/']?.preloads !== undefined).toBe(preloads);
      expect(keys()).toStrictEqual([kvManifestKey(views[kind])]);
    },
  );

  it('serves a navigation and its shipped scripts and styles with one manifest read', async () => {
    const chunk = '/_next/static/chunks/main.js';
    const css = '/_next/static/css/14ce8a6d.css';
    const { serve, keys, views } = await setup({ [chunk]: 'chunk bytes', [css]: 'style bytes' });
    const html = await serve(navigation('/'));
    const script = await serve(
      navigation(chunk, { headers: { 'sec-fetch-dest': 'script', 'sec-fetch-mode': 'no-cors' } }),
    );
    const style = await serve(
      navigation(css, { headers: { 'sec-fetch-dest': 'style', 'sec-fetch-mode': 'no-cors' } }),
    );

    expect(html.status).toBe(200);
    expect(html.body).toContain('Hello dynamic');
    expect(script).toStrictEqual({ status: 200, body: 'chunk bytes' });
    expect(style).toStrictEqual({ status: 200, body: 'style bytes' });
    expect(keys()).toStrictEqual([kvManifestKey(views.document)]);
  });

  it('reuses a view only for shipped files admitted under a configured prefix or a public path', async () => {
    const chunk = '/site/_next/static/chunks/main.js';
    const resource = '/media/site-icon.svg';
    const prefix = '/assets/v3';
    const { read, serve, keys, views, full } = await setup(
      { [chunk]: 'prefixed chunk', [resource]: 'public image' },
      { basePath: '/site', assetPrefix: prefix },
    );
    const fileRequest = (path: string, destination = 'script') =>
      navigation(path, { headers: { 'sec-fetch-dest': destination, 'sec-fetch-mode': 'no-cors' } });
    await serve(navigation('/'));
    const underBase = await serve(fileRequest(chunk));
    const underPrefix = await serve(fileRequest(`${prefix}/_next/static/chunks/main.js`));
    const image = await serve(fileRequest(resource, 'image'));

    expect(underBase).toStrictEqual({ status: 200, body: 'prefixed chunk' });
    expect(underPrefix).toStrictEqual(underBase);
    expect(image).toStrictEqual({ status: 200, body: 'public image' });
    expect(keys()).toStrictEqual([kvManifestKey(views.document)]);

    await read(fileRequest('/undeclared/_next/static/chunks/main.js'));

    expect(keys()).toStrictEqual([kvManifestKey(views.document), kvManifestKey(full)]);
  });

  it.each([{}, SEGMENT])('reuses a compatible warm representation for Flight', async (headers) => {
    const { read, get } = await setup();
    const warm = await read(navigation('/', { headers }));
    const result = await read(navigation('/', { headers: FLIGHT }));

    expect(result.manifest).toBe(warm.manifest);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reads the segment index after a warm document and reuses a warm canonical for either', async () => {
    const { read, keys, views, full } = await setup();
    await read(navigation('/'));
    await read(navigation('/', { headers: SEGMENT }));
    await read(navigation('/', { method: 'HEAD' }));
    await read(navigation('/'));
    await read(navigation('/', { headers: SEGMENT }));

    expect(keys()).toStrictEqual(
      [views.document, views.segment, full].map((id) => kvManifestKey(id)),
    );
  });

  it.each([
    {
      name: 'missing',
      change: (site: Awaited<ReturnType<typeof setup>>) => {
        site.bytes.delete(kvManifestKey(site.views.document));
        return site.views.document;
      },
    },
    {
      name: 'corrupt',
      change: (site: Awaited<ReturnType<typeof setup>>) => {
        site.bytes.set(kvManifestKey(site.views.document), new Uint8Array([1]).buffer);
        return site.views.document;
      },
    },
    {
      name: 'wrong application',
      change: (site: Awaited<ReturnType<typeof setup>>) => {
        const app = { ...site.manifest.app, scriptName: 'other-worker' };
        return site.store({ ...site.manifest, app });
      },
    },
    {
      name: 'wrong project',
      change: async (site: Awaited<ReturnType<typeof setup>>) =>
        site.store({ ...site.manifest, projectId: 'another' }),
    },
  ])('uses canonical when a view is $name', async ({ change }) => {
    const site = await setup();
    const selected = await change(site);
    const state = await site.read(navigation('/'), {
      ...site.pointer,
      manifestViews: { document: selected },
    });

    expect(state.mode).toBe('edge');
    expect(state.manifest?.routes['/']?.segments).toBeDefined();
    expect(site.keys()).toStrictEqual([kvManifestKey(selected), kvManifestKey(site.full)]);
  });

  it('keeps the canonical path for ambiguous or validation requests and reserved router markers', async () => {
    const { pointer } = await setup();
    for (const request of [
      navigation('/', { method: 'HEAD' }),
      navigation('/', { method: 'POST' }),
      navigation('/', { headers: { [VALIDATION_HEADER]: 'candidate' } }),
      navigation('/', { headers: { ...FLIGHT, [NEXT_ROUTER_SEGMENT_PREFETCH_HEADER]: '' } }),
      navigation('/', { headers: { [NEXT_ROUTER_SEGMENT_PREFETCH_HEADER]: '/tree' } }),
      navigation('/?_rsc=opaque'),
      navigation('/_next/data/build/page.json'),
      navigation('/_next/static/chunks/main.js', { headers: FLIGHT }),
      navigation('/_next/static/chunks/main.js?_rsc=opaque'),
      navigation('/_next/static/chunks/main.js', { headers: { [VALIDATION_HEADER]: 'candidate' } }),
    ]) {
      expect(
        requestManifestView(request, new URL(request.url), pointer, CREDENTIALS),
      ).toBeUndefined();
    }
    const reserved = navigation('/', { headers: SEGMENT });

    expect(
      requestManifestView(reserved, new URL(reserved.url), pointer, {
        cookies: [],
        headers: [RSC_HEADER],
      }),
    ).toBeUndefined();
  });

  it('serves the canonical manifest when a standalone pointer carries an invalid optional hint', async () => {
    const { pointer, runtime, read, full, keys } = await setup();
    const pinned = {
      ...env,
      POINTER: JSON.stringify({ ...pointer, manifestViews: { document: 'invalid' } }),
    };
    const parsed = await standalonePointer(pinned, runtime, createExecutionContext());
    assert(parsed.kind === 'found');

    expect(parsed.value.manifestViews).toBeUndefined();

    const state = await read(navigation('/'), parsed.value);

    expect(state.mode).toBe('edge');
    expect(keys()).toStrictEqual([kvManifestKey(full)]);
  });
});
