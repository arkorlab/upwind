import type { ImagesConfig } from '@stayingupwind/core/images';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';

import type { TransformImage } from '../src/edge-runtime.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { pprDocument, seedSite } from './helpers/site.ts';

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
    { protocol: 'https', hostname: String.raw`^(?:cdn\.site\.example)$`, pathname: '^.*$' },
  ],
  domains: [],
  localPatterns: [{ pathname: '^.*$' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};

describe('a TIFF asked of the image optimizer', () => {
  it.each([
    ['little-endian', [0x49, 0x49, 0x2a, 0x00]],
    ['big-endian', [0x4d, 0x4d, 0x00, 0x2a]],
  ])('is served as it is, and the Images service is not asked (%s)', async (_order, mark) => {
    const tiff = new Uint8Array([...mark, 8, 0, 0, 0]);
    const site = await seedSite({ document: pprDocument(), images: CONFIG });
    const transformImage = vi.fn<TransformImage>();
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      fetchImpl: () => Promise.resolve(new Response(tiff)),
      transformImage,
    });
    const source = encodeURIComponent(`https://cdn.site.example/${crypto.randomUUID()}.tiff`);
    const request = new Request<unknown, IncomingRequestCfProperties>(
      `https://site.example/_next/image?url=${source}&w=64&q=75`,
      { headers: { accept: 'image/webp', 'sec-fetch-dest': 'image' } },
    );
    const ctx = createExecutionContext();

    const response = await serveFromPointer({
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime,
      host: standaloneHost(env),
      pointer: site.pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/tiff');
    await expect(response.bytes()).resolves.toStrictEqual(tiff);
    expect(transformImage).not.toHaveBeenCalled();

    await waitOnExecutionContext(ctx);
  });
});
