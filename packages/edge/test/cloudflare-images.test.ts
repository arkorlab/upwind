import type { ImagesConfig } from '@stayingupwind/core/images';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { ImageTransformRequest } from '../src/edge-runtime.ts';
import { transformMode } from '../src/handlers/image-source-identity.ts';
import { imagesTransform } from '../src/image-transformers/cloudflare-images.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { pprDocument, seedSite } from './helpers/site.ts';

/** What the binding was asked, call by call. */
interface Asked {
  readonly input: ReadableStream<Uint8Array>[];
  readonly transform: ImageTransform[];
  readonly output: ImageOutputOptions[];
}

/** What the binding says it made, whatever it was asked for: a WebP, as for an AVIF it could not make. */
const MADE_TYPE = 'image/webp';

/** The bytes as one stream of them. */
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/** The binding's chain as far as the transformer drives it, answering with `made` once it has read its input. */
function binding(made: Uint8Array): { images: ImagesBinding; asked: Asked } {
  const asked: Asked = { input: [], transform: [], output: [] };
  const result: ImageTransformationResult = {
    contentType: () => MADE_TYPE,
    image: () => streamOf(made),
    response: () => new Response(made, { headers: { 'content-type': MADE_TYPE } }),
  };
  const handle: ImageTransformer = {
    transform(options) {
      asked.transform.push(options);
      return handle;
    },
    draw() {
      throw new Error('never drawn on');
    },
    async output(options) {
      asked.output.push(options);
      await Promise.all(asked.input.map(async (input) => new Response(input).arrayBuffer()));
      return result;
    },
  };
  const images = {
    input(stream: ReadableStream<Uint8Array>) {
      asked.input.push(stream);
      return handle;
    },
    info: () => Promise.reject(new Error('never asked')),
    text: () => {
      throw new Error('never asked');
    },
  };
  // The hosted images it also carries are never reached by a transformation.
  return { images: images as unknown as ImagesBinding, asked };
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
  remotePatterns: [
    { protocol: 'https', hostname: String.raw`^(?:cdn\.site\.example)$`, pathname: '^.*$' },
  ],
  domains: [],
  localPatterns: [{ pathname: '^.*$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};
const PNG = concatBytes([
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  encodeUtf8('source'),
]);

/**
 * Where an edge already holds the binding's result for one source, from before transformers were
 * named: its cache, and its key for `CONFIG`, 64 wide, at quality 75, as WebP. A change to either is
 * every such entry lost, and each image transformed — and paid for — again.
 */
const KEPT = {
  cache: 'upwind-images-v1',
  key: 'https://images.upwind.invalid/5705c826a3be3822/transform:remote:91e3594f16ef7b3438756bcb40cd9e2a0a3a22a96abff1c6089e78a15cd8cbd1/64/75/image/webp',
};

const REQUEST: ImageTransformRequest = {
  width: 64,
  format: 'image/avif',
  quality: 75,
  sourceType: 'image/png',
};

describe('the image transformer of Cloudflare Images', () => {
  it('is no transformer where no binding is bound', () => {
    expect(imagesTransform(undefined)).toBeUndefined();
  });

  it('asks the binding for one encoding, scaled down and with its frames kept, and serves what it says it made', async () => {
    const made = encodeUtf8('made');
    const { images, asked } = binding(made);
    const transform = imagesTransform(images);
    const source = streamOf(encodeUtf8('source'));

    const result = await transform?.(source, REQUEST, { signal: new AbortController().signal });

    expect(asked.input).toStrictEqual([source]);
    expect(asked.transform).toStrictEqual([{ width: 64, fit: 'scale-down' }]);
    expect(asked.output).toStrictEqual([{ format: 'image/avif', quality: 75, anim: true }]);
    // AVIF is the service's to make where it can: what it made instead is what is served.
    expect(result?.contentType).toBe(MADE_TYPE);
    await expect(new Response(result?.body).arrayBuffer()).resolves.toStrictEqual(made.buffer);
  });

  it('keeps its results under the key they were kept under before transformers were named', () => {
    const transform = imagesTransform(binding(new Uint8Array()).images);

    expect(transform?.id).toBeUndefined();
    expect(transformMode(transform)).toBe('transform');
  });

  it('keeps a result where an edge already holds the one it made before', async () => {
    const site = await seedSite({ document: pprDocument(), images: CONFIG });
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      fetchImpl: () => Promise.resolve(new Response(PNG)),
      dispatchApp: () => Promise.resolve(new Response(PNG)),
    });
    const query = new URLSearchParams({
      url: 'https://cdn.site.example/kept.png',
      w: '64',
      q: '75',
    });
    const request = new Request<unknown, IncomingRequestCfProperties>(
      `https://site.example/_next/image?${query.toString()}`,
      { headers: { accept: 'image/webp', 'sec-fetch-dest': 'image' } },
    );
    const ctx = createExecutionContext();
    const { images } = binding(encodeUtf8('made'));

    const response = await serveFromPointer({
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: { ...runtime, transformImage: imagesTransform(images) },
      host: standaloneHost(env),
      pointer: site.pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    });

    // Made by this request, and kept by it: no entry was there before it.
    expect(response.headers.get('x-nextjs-cache')).toBe('MISS');
    await expect(response.text()).resolves.toBe('made');

    await waitOnExecutionContext(ctx);
    const kept = await (await caches.open(KEPT.cache)).match(KEPT.key);

    expect(kept?.headers.get('content-type')).toBe(MADE_TYPE);
    await expect(kept?.text()).resolves.toBe('made');
  });
});
