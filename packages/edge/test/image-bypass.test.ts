import type { ImagesConfig } from '@stayingupwind/core/images';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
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
/** What the Images service makes of whatever it is asked to. */
const MADE = new Uint8Array([1, 2, 3]);

/** `source` asked of the optimizer, by a client that takes a WebP, where there is a service to ask. */
async function optimized(source: Uint8Array<ArrayBuffer>) {
  const site = await seedSite({ document: pprDocument(), images: CONFIG });
  const transformImage = vi.fn<TransformImage>(() =>
    Promise.resolve({ contentType: 'image/webp', body: new Blob([MADE]).stream() }),
  );
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    fetchImpl: () => Promise.resolve(new Response(source)),
    transformImage,
  });
  const url = encodeURIComponent(`https://cdn.site.example/${crypto.randomUUID()}`);
  const request = new Request<unknown, IncomingRequestCfProperties>(
    `https://site.example/_next/image?url=${url}&w=64&q=75`,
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
  const bytes = await response.bytes();
  await waitOnExecutionContext(ctx);
  return { response, bytes, transformImage };
}

describe('a TIFF asked of the image optimizer', () => {
  it.each([
    ['little-endian', [0x49, 0x49, 0x2a, 0x00]],
    ['big-endian', [0x4d, 0x4d, 0x00, 0x2a]],
  ])('is served as it is, and the Images service is not asked (%s)', async (_order, mark) => {
    const tiff = new Uint8Array([...mark, 8, 0, 0, 0]);

    const { response, bytes, transformImage } = await optimized(tiff);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/tiff');
    expect(bytes).toStrictEqual(tiff);
    expect(transformImage).not.toHaveBeenCalled();
  });
});

/** A chunk of a PNG, with a CRC that does not add up. */
function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, data.byteLength);
  return concatBytes([length, encodeUtf8(type), data, new Uint8Array(4)]);
}

/** A PNG with `ahead` between its header and its image data. */
function pngOf(...ahead: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = pngChunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]));
  const data = pngChunk('IDAT', new Uint8Array(9));
  return new Uint8Array(concatBytes([signature, header, ...ahead, data]));
}

describe('a PNG asked of the image optimizer', () => {
  it('is served as it is where it is an animation, and the Images service is not asked', async () => {
    const animated = pngOf(pngChunk('acTL', new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0])));

    const { response, bytes, transformImage } = await optimized(animated);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(bytes).toStrictEqual(animated);
    expect(transformImage).not.toHaveBeenCalled();
  });

  it('is transformed where it is a still', async () => {
    const { response, bytes, transformImage } = await optimized(pngOf());

    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(bytes).toStrictEqual(MADE);
    expect(transformImage).toHaveBeenCalledTimes(1);
  });
});
