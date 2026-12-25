import type { ImagesConfig } from '@stayingupwind/core/images';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  FetchImpl,
  ImageTransformOptions,
  ImageTransformRequest,
  ImageTransformResult,
  TransformImage,
} from '../src/edge-runtime.ts';
import { transformMode } from '../src/handlers/image-source-identity.ts';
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
  localPatterns: [{ pathname: '^.*$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};
const PNG = concatBytes([
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  encodeUtf8('source'),
]);
/** A source of each type a transformer is handed, as its first bytes say it is (`detectImageType`). */
const SOURCES: readonly (readonly [string, Uint8Array])[] = [
  ['image/jpeg', concatBytes([new Uint8Array([0xff, 0xd8, 0xff]), encodeUtf8('source')])],
  ['image/png', PNG],
  ['image/gif', encodeUtf8('GIF89a source')],
  ['image/webp', concatBytes([encodeUtf8('RIFF'), new Uint8Array(4), encodeUtf8('WEBP source')])],
  [
    'image/avif',
    concatBytes([new Uint8Array([0, 0, 0, 16]), encodeUtf8('ftypavif'), new Uint8Array(4)]),
  ],
];
const OPTIMIZED = encodeUtf8('optimized');
/** How long a transformer has to answer, as a source has to yield its first bytes. */
const IMAGE_BUDGET_MS = 20_000;

/** One call of a transformer, as it was handed it. */
interface Call {
  readonly source: ReadableStream<Uint8Array>;
  readonly request: ImageTransformRequest;
  readonly options: ImageTransformOptions;
}

/** A transformer whose calls are recorded and whose answer each test decides. */
function transformer(
  answer: (call: Call) => Promise<ImageTransformResult>,
  id?: string,
): { readonly transform: TransformImage; readonly calls: Call[] } {
  const calls: Call[] = [];
  const transform: TransformImage = Object.assign(
    async (
      source: ReadableStream<Uint8Array>,
      request: ImageTransformRequest,
      options: ImageTransformOptions,
    ) => {
      const call = { source, request, options };
      calls.push(call);
      return answer(call);
    },
    { id },
  );
  return { transform, calls };
}

/** What every transformer here makes, as the one stream of it a transformer answers with. */
function optimizedBody(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(OPTIMIZED);
      controller.close();
    },
  });
}

/** A transformation of whatever it is handed, read whole first, as a real one reads its source. */
async function optimized({ source }: Call): Promise<ImageTransformResult> {
  await new Response(source).arrayBuffer();
  return { contentType: 'image/webp', body: optimizedBody() };
}

/** A transformer of no use but its name. */
function named(id: string | undefined): TransformImage {
  return Object.assign(() => Promise.reject(new Error('never asked')), { id });
}

/** What an answer says of itself, as a test reads it. */
function answerOf(response: Response) {
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    cacheControl: response.headers.get('cache-control'),
  };
}

/** The source served in place of a transformation that failed: for the shortest lifetime allowed. */
const SOURCE_STANDS_IN = {
  status: 200,
  contentType: 'image/png',
  cacheControl: 'public, max-age=60, must-revalidate',
};

function never<T>(): Promise<T> {
  return new Promise<T>(() => {
    // A transformer that never answers, and hears of nothing but its signal.
  });
}

function remote(): string {
  return `https://cdn.site.example/${crypto.randomUUID()}.png`;
}

async function serving(transform: TransformImage | undefined, bytes: Uint8Array = PNG) {
  const site = await seedSite({ document: pprDocument(), images: CONFIG });
  const fetchSource = vi.fn<FetchImpl>(() => Promise.resolve(new Response(bytes)));
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    fetchImpl: fetchSource,
    dispatchApp: (_script, request) => fetchSource(request),
  });
  const begin = (source: string, signal = new AbortController().signal) => {
    const query = new URLSearchParams({ url: source, w: '64', q: '75' });
    const request = new Request<unknown, IncomingRequestCfProperties>(
      `https://site.example/_next/image?${query.toString()}`,
      { headers: { accept: 'image/webp', 'sec-fetch-dest': 'image' }, signal },
    );
    const ctx = createExecutionContext();
    const response = serveFromPointer({
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: { ...runtime, transformImage: transform },
      host: standaloneHost(env),
      pointer: site.pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    });
    void response.catch(() => {
      // A request a test abandons is not an unhandled rejection once its assertion has failed.
    });
    return { response, ctx };
  };
  return { begin, fetchSource };
}

describe('the image transformer the edge optimizes with', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(SOURCES)(
    'is handed the source with what is asked of it, and the type the edge read it to be (%s)',
    async (sourceType, bytes) => {
      const { transform, calls } = transformer(optimized);
      const served = await serving(transform, bytes);

      const run = served.begin(remote());
      const response = await run.response;

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
      await expect(response.text()).resolves.toBe('optimized');
      expect(calls.map(({ request }) => request)).toStrictEqual([
        { width: 64, format: 'image/webp', quality: 75, sourceType },
      ]);
      // A transformation served is not one the edge stopped waiting for.
      expect(calls[0]?.options.signal.aborted).toBe(false);

      await waitOnExecutionContext(run.ctx);
    },
  );

  it('has its signal aborted, and its source cut, when its client leaves', async () => {
    const { transform, calls } = transformer(() => never());
    const served = await serving(transform);
    const client = new AbortController();

    const run = served.begin(remote(), client.signal);
    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    const left = new Error('client left');
    client.abort(left);
    const response = await run.response;

    expect(response.status).toBe(502);
    expect(calls[0]?.options.signal.aborted).toBe(true);
    expect(calls[0]?.options.signal.reason).toBe(left);
    await expect(new Response(calls[0]?.source).arrayBuffer()).rejects.toThrow('client left');
    // Nobody remains to serve the source to.
    expect(served.fetchSource).toHaveBeenCalledTimes(1);

    await waitOnExecutionContext(run.ctx);
  });

  it('has its signal aborted when it fails, and the source stands in', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The failure's warning is the edge's to write; this test reads what it serves.
    });
    const failed = new Error('transformer failed');
    const { transform, calls } = transformer(() => Promise.reject(failed));
    const served = await serving(transform);

    const run = served.begin(remote());
    const response = await run.response;

    expect(calls[0]?.options.signal.aborted).toBe(true);
    expect(calls[0]?.options.signal.reason).toBe(failed);
    expect(answerOf(response)).toStrictEqual(SOURCE_STANDS_IN);
    await expect(response.arrayBuffer()).resolves.toStrictEqual(PNG.buffer);
    expect(served.fetchSource).toHaveBeenCalledTimes(2);

    await waitOnExecutionContext(run.ctx);
  });

  /** The warning of a transformation past its budget: the edge's own deadline, whatever else threw. */
  const pastItsBudget: unknown = expect.objectContaining({
    message: 'image transformation failed',
    detail: 'image transformation timed out',
  });

  // Where a Worker's compatibility date is before 2026-09-15 (`spec_compliant_dispatch_exceptions`),
  // as this suite's is, what a listener throws comes out of `abort` itself, and the edge writes it
  // down: a later date reports it as the runtime's own instead, and this case no longer passes.
  it.each([
    [
      'hears of that',
      () => {
        // Heard, and nothing more.
      },
      [pastItsBudget],
    ],
    [
      'throws as it hears of that',
      () => {
        throw new Error('a listener that throws');
      },
      [
        expect.objectContaining({
          message: 'image transformer threw as its signal was aborted',
          detail: 'a listener that throws',
        }),
        pastItsBudget,
      ],
    ],
  ])(
    'lets go of a transformation past its budget whose signal %s, and the source stands in',
    async (_listener, listener, warnings) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Read below.
      });
      const late = Promise.withResolvers<ImageTransformResult>();
      const cancel = vi.fn();
      const { transform, calls } = transformer(({ options }) => {
        options.signal.addEventListener('abort', listener);
        return late.promise;
      });
      const served = await serving(transform);
      vi.useFakeTimers();

      const run = served.begin(remote());
      await vi.waitFor(() => {
        expect(calls).toHaveLength(1);
      });
      await vi.advanceTimersByTimeAsync(IMAGE_BUDGET_MS + 1);
      const response = await run.response;

      expect(calls[0]?.options.signal.aborted).toBe(true);
      expect(answerOf(response)).toStrictEqual(SOURCE_STANDS_IN);
      await expect(response.arrayBuffer()).resolves.toStrictEqual(PNG.buffer);
      expect(served.fetchSource).toHaveBeenCalledTimes(2);
      // Its source was cut, and what it answers late is let go of unread.
      await expect(new Response(calls[0]?.source).arrayBuffer()).rejects.toThrow(
        'image transformation timed out',
      );

      late.resolve({ contentType: 'image/webp', body: new ReadableStream<Uint8Array>({ cancel }) });
      await vi.waitFor(() => {
        expect(cancel).toHaveBeenCalledWith('image transformation past its budget');
      });

      // The edge's own failure is what it acted on, the listener's no more than written down.
      expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toStrictEqual(
        warnings,
      );

      await waitOnExecutionContext(run.ctx);
    },
  );

  it.each(['text/html', 'image/svg+xml', 'image/tiff', 'text/html; charset=image/webp', ''])(
    'serves the source in place of a result it says is %j, and lets that result and its source go',
    async (contentType) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Read below.
      });
      const cancel = vi.fn();
      // It answers before it has read its source, as one that hands the source on may.
      const { transform, calls } = transformer(() =>
        Promise.resolve({ contentType, body: new ReadableStream<Uint8Array>({ cancel }) }),
      );
      const served = await serving(transform);

      const run = served.begin(remote());
      const response = await run.response;

      expect(answerOf(response)).toStrictEqual(SOURCE_STANDS_IN);
      await expect(response.arrayBuffer()).resolves.toStrictEqual(PNG.buffer);
      expect(calls).toHaveLength(1);
      expect(cancel).toHaveBeenCalledWith('image transformation of a type not served');
      await expect(new Response(calls[0]?.source).arrayBuffer()).rejects.toThrow(
        'image transformation answered with a type the optimizer does not serve',
      );
      expect(served.fetchSource).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toStrictEqual([
        expect.objectContaining({
          message: 'image transformation failed',
          detail: 'image transformation answered with a type the optimizer does not serve',
        }),
      ]);

      await waitOnExecutionContext(run.ctx);
    },
  );

  it.each([
    ['image/avif', 'image/avif'],
    ['image/webp', 'image/webp'],
    ['image/png', 'image/png'],
    ['image/jpeg', 'image/jpeg'],
    ['image/gif', 'image/gif'],
    // A media type's case and its parameters say nothing of the format.
    ['IMAGE/AVIF', 'image/avif'],
    ['image/webp; charset=binary', 'image/webp'],
    [' image/png ', 'image/png'],
  ])(
    'serves a result it says is %j as %s, whatever format it was asked for',
    async (contentType, servedAs) => {
      const { transform } = transformer(async ({ source }) => {
        await new Response(source).arrayBuffer();
        return { contentType, body: optimizedBody() };
      });
      const served = await serving(transform);

      const run = served.begin(remote());
      const response = await run.response;

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(servedAs);
      await expect(response.text()).resolves.toBe('optimized');
      expect(served.fetchSource).toHaveBeenCalledTimes(1);

      await waitOnExecutionContext(run.ctx);
    },
  );

  it('keeps the results of transformers that name themselves apart from each other', async () => {
    const source = remote();
    const one = transformer(optimized, 'one');
    const again = transformer(optimized, 'one');
    const two = transformer(optimized, 'two');
    const unnamed = transformer(optimized);
    const outcomes: (string | null)[] = [];
    for (const { transform } of [one, again, two, unnamed]) {
      const served = await serving(transform);
      const run = served.begin(source);
      const response = await run.response;
      await response.arrayBuffer();
      await waitOnExecutionContext(run.ctx);
      outcomes.push(response.headers.get('x-nextjs-cache'));
    }

    expect(outcomes).toStrictEqual(['MISS', 'HIT', 'MISS', 'MISS']);
    expect([one, again, two, unnamed].map(({ calls }) => calls.length)).toStrictEqual([1, 0, 1, 1]);
  });
});

describe('the part of an image cache key that says how the image was made', () => {
  it('names no transformer, an unnamed one and a named one apart', () => {
    expect(transformMode(undefined)).toBe('original');
    expect(transformMode(named(undefined))).toBe('transform');
    expect(transformMode(named('one'))).toBe('transform.one');
  });

  it("takes an id that is no string for none, as an RPC stub's every property is a stub", () => {
    // What a host hands over when it hands an RPC method on as it is.
    const stub = Object.assign(() => Promise.reject(new Error('never asked')), {
      id: () => Promise.resolve(),
    });

    expect(transformMode(stub as unknown as TransformImage)).toBe('transform');
  });

  it.each([
    ['a/b:c d', 'transform.a%2Fb%3Ac%20d'],
    ['\u{D800}', 'transform.%5Cud800'],
  ])('encodes the name %j, so that none ends its part of the key or adds another', (id, mode) => {
    expect(transformMode(named(id))).toBe(mode);
  });
});
