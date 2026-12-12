import { sha256Hex } from '@stayingupwind/core/artifact';
import { kvGenerationKey } from '@stayingupwind/core/cache';
import { EDGE_DEBUG_HEADER, EDGE_VALIDATED_HEADER } from '@stayingupwind/core/request';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { DEFAULT_DELIVERY_POLICY, type ShellRead } from '@stayingupwind/host/delivery';
import { createExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';

import { handleSegment, type RouterPart, type SegmentInput } from '../src/handlers/segment.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { rememberTieredRevision } from '../src/memory/tiered-revisions.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import type { EdgeContext } from '../src/strategies/context.ts';

const BODY = encodeUtf8('the stored router part');
const CSP = "default-src 'none'";
const ORIGIN = 'https://reader.example';
const CONFIGURED_LINK = '</configured.js>; rel=preload; as=script';
const MIDDLEWARE_LINK = '</middleware.js>; rel=preload; as=script';
const HOP_FIELDS = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-arkor-internal',
];
const PART_CONTENT_TYPES = {
  segment: 'text/x-component',
  payload: 'text/x-component',
  data: 'text/configured',
};
const FORWARDING = {
  previewDomain: 'example.test',
  previewHost: 'customer.example.test',
  clientIp: undefined,
};
type Failure = 'missing' | 'corrupt' | 'unavailable';

async function inputFor(kind: RouterPart = 'segment') {
  const metric = vi.fn();
  const host = standaloneHost(env);
  const runtime = standaloneRuntime(env, {
    now: () => 100,
    memory: createEdgeMemory(() => 100),
  });
  const edge: EdgeContext = {
    env,
    ctx: createExecutionContext(),
    runtime,
    host: { ...host, observer: { ...host.observer, metric } },
    forwarding: FORWARDING,
    app: undefined,
    originalUrl: undefined,
    policy: {
      ...DEFAULT_DELIVERY_POLICY,
      shell: { backend: 'kv', memoryLru: false, cacheApiLayer: false },
    },
    cspNonce: false,
    cspNonceMode: 'enforce',
    cspStrictDynamic: false,
    cacheApi: false,
    assetMaxBytes: 1024,
    projectId: 'site',
    manifestId: 'a'.repeat(64),
    colo: 'NRT',
    validated: false,
    demotedRoutes: undefined,
    privateDelivery: false,
    timings: { pointerMs: 0, manifestMs: 0, middlewareMs: 0 },
  };
  const request = new Request<unknown, IncomingRequestCfProperties>(
    'https://customer.example.test/page',
    { headers: { 'accept-encoding': 'br' } },
  );
  const getShell = vi.fn<() => Promise<ShellRead | undefined>>();
  const input: SegmentInput = {
    request,
    edge,
    pathname: '/page',
    kind,
    segment: {
      artifact: {
        sha256: await sha256Hex(BODY),
        byteLength: BODY.byteLength,
        contentType: kind === 'data' ? 'application/json' : 'text/x-component',
        encoding: 'identity',
      },
    },
    routeHeaders: { 'x-route': 'kept', 'content-type': 'text/document' },
    configured: {
      conditioned: false,
      headers: {
        'access-control-allow-origin': ORIGIN,
        'content-security-policy': CSP,
        link: CONFIGURED_LINK,
        'content-type': 'text/configured',
        'content-encoding': 'gzip',
        'content-length': '123',
        'cache-control': 'public, max-age=600',
        'cdn-cache-control': 'max-age=600',
        'cloudflare-cdn-cache-control': 'max-age=600',
        'set-cookie': 'configured=1; Domain=.example.test; Path=/',
        [EDGE_DEBUG_HEADER]: 'forged-configured',
        [EDGE_VALIDATED_HEADER]: '1',
      },
    },
    strategy: { id: 'kv', getShell },
    middleware: {
      kind: 'continue',
      url: new URL(request.url),
      rewritten: false,
      requestHeaders: request.headers,
      responseHeaders: new Headers({
        'x-middleware-added': 'kept',
        link: MIDDLEWARE_LINK,
        'set-cookie': 'middleware=1; Domain=.example.test; Path=/',
        'surrogate-control': 'max-age=600',
        'content-type': 'text/middleware',
        'content-encoding': 'br',
        'content-length': '456',
        [EDGE_DEBUG_HEADER]: 'forged-middleware',
      }),
      setCookie: undefined,
    },
    middlewareDispatches: 2,
    startedAt: 80,
  };
  return { input, metric, getShell };
}

function withConfiguredHop(input: SegmentInput): SegmentInput {
  return {
    ...input,
    configured: {
      ...input.configured,
      headers: {
        ...input.configured.headers,
        connection: ' X-InTeRnAl , Set-Cookie, not a name, X-Internal ',
        'x-internal': 'rule-only',
        'keep-alive': 'timeout=5',
        'proxy-connection': 'keep-alive',
        te: 'trailers',
        trailer: 'x-internal',
        'transfer-encoding': 'chunked',
        upgrade: 'websocket',
        'x-arkor-internal': 'rule-only',
      },
    },
  };
}

function failureRead(failure: Failure): Promise<ShellRead | undefined> {
  if (failure === 'missing') return Promise.resolve(undefined);
  if (failure === 'unavailable') return Promise.reject(new Error('storage refused'));
  return Promise.resolve({ bytes: encodeUtf8('corrupt'), source: 'kv', latencyMs: 0 });
}

async function compressed(input: SegmentInput): Promise<SegmentInput> {
  const bytes = encodeUtf8('a compressed rendering');
  return {
    ...input,
    segment: {
      ...input.segment,
      encodings: {
        br: {
          sha256: await sha256Hex(bytes),
          byteLength: bytes.byteLength,
          contentType: 'text/x-component',
          encoding: 'br',
        },
      },
    },
  };
}

describe.each(['segment', 'payload', 'data'] as const)('a failed stored %s', (kind) => {
  it.each(['missing', 'corrupt', 'unavailable'] as const)(
    'accounts for %s storage and preserves application headers under its own 503',
    async (failure) => {
      const { input, metric, getShell } = await inputFor(kind);
      getShell.mockImplementation(() => failureRead(failure));
      const response = await handleSegment(input);

      expect(response.status).toBe(503);
      expect.soft(metric).toHaveBeenCalledTimes(1);
      expect.soft(metric.mock.calls[0]?.[0]).toMatchObject({
        kind,
        outcomeKind: kind,
        shellSource: failure,
        shellStrategy: 'kv',
        shellBytes: 0,
        suffixBytes: 0,
        encoding: 'identity',
        subrequests: 3,
      });
      expect.soft(response.headers.get('content-security-policy')).toBe(CSP);
      expect.soft(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect.soft(response.headers.get('x-route')).toBe('kept');
      expect.soft(response.headers.get('x-middleware-added')).toBe('kept');
      expect.soft(response.headers.get('link')).toBe(MIDDLEWARE_LINK);
      expect
        .soft(response.headers.getSetCookie())
        .toStrictEqual(['configured=1; Path=/', 'middleware=1; Path=/']);
      expect({
        type: response.headers.get('content-type'),
        encoding: response.headers.get('content-encoding'),
        length: response.headers.get('content-length'),
        validated: response.headers.get(EDGE_VALIDATED_HEADER),
        debug: response.headers.get(EDGE_DEBUG_HEADER),
        cache: response.headers.get('cache-control'),
        sharedOverrides: [
          'cdn-cache-control',
          'cloudflare-cdn-cache-control',
          'surrogate-control',
        ].map((name) => response.headers.get(name)),
      }).toStrictEqual({
        type: 'text/html; charset=utf-8',
        encoding: null,
        length: null,
        validated: null,
        debug: `error;reason=${kind}-${failure}`,
        cache: 'private, no-store',
        sharedOverrides: [null, null, null],
      });
      await expect(response.text()).resolves.toContain('Please retry shortly');
      expect(getShell).toHaveBeenCalledTimes(1);
    },
  );
});

/** Next.js 16.5's mark of a document whose prelude went out without its metadata. */
describe('the document’s prelude mark on router parts', () => {
  it.each(['segment', 'payload'] as const)(
    'leaves the mark the route recorded off a stored %s',
    async (kind) => {
      const { input, getShell } = await inputFor(kind);
      getShell.mockResolvedValue({ bytes: BODY, source: 'kv', latencyMs: 0 });
      const response = await handleSegment({
        ...input,
        routeHeaders: { ...input.routeHeaders, 'x-next-prelude-metadata': '0' },
        middleware: undefined,
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('x-route')).toBe('kept');
      expect(response.headers.has('x-next-prelude-metadata')).toBe(false);
    },
  );
});

describe('configured transport fields on router parts', () => {
  it.each(['segment', 'payload', 'data'] as const)(
    'filters the configured hop before answering a stored %s',
    async (kind) => {
      const { input, getShell } = await inputFor(kind);
      getShell.mockResolvedValue({ bytes: BODY, source: 'kv', latencyMs: 0 });
      const response = await handleSegment({ ...withConfiguredHop(input), middleware: undefined });

      expect(response.status).toBe(200);
      expect(HOP_FIELDS.filter((name) => response.headers.has(name))).toStrictEqual([]);
      expect(response.headers.has('x-internal')).toBe(false);
      expect(response.headers.get('link')).toBe(CONFIGURED_LINK);
      expect(response.headers.getSetCookie()).toStrictEqual([]);
      expect({
        policy: response.headers.get('content-security-policy'),
        origin: response.headers.get('access-control-allow-origin'),
        type: response.headers.get('content-type'),
        length: response.headers.get('content-length'),
        encoding: response.headers.get('content-encoding'),
        cache: response.headers.get('cache-control'),
      }).toStrictEqual({
        policy: CSP,
        origin: ORIGIN,
        type: PART_CONTENT_TYPES[kind],
        length: String(BODY.byteLength),
        encoding: null,
        cache: 'public, max-age=600',
      });
      await expect(response.text()).resolves.toBe('the stored router part');
      expect(getShell).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['segment', 'payload', 'data'] as const)(
    'keeps independent middleware fields nominated by the configured %s hop',
    async (kind) => {
      const { input, getShell } = await inputFor(kind);
      input.middleware?.responseHeaders.set('x-internal', 'middleware-only');
      getShell.mockResolvedValue({ bytes: BODY, source: 'kv', latencyMs: 0 });
      const response = await handleSegment(withConfiguredHop(input));

      expect(response.status).toBe(200);
      expect(HOP_FIELDS.filter((name) => response.headers.has(name))).toStrictEqual([]);
      expect(response.headers.get('x-internal')).toBe('middleware-only');
      expect(response.headers.get('link')).toBe(MIDDLEWARE_LINK);
      expect(response.headers.getSetCookie()).toStrictEqual(['middleware=1; Path=/']);
      expect(response.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate');
      await expect(response.text()).resolves.toBe('the stored router part');
      expect(getShell).toHaveBeenCalledTimes(1);
    },
  );

  it('filters configured transport fields on an unavailable part as well', async () => {
    const { input, getShell } = await inputFor();
    getShell.mockResolvedValue(undefined);
    const response = await handleSegment({ ...withConfiguredHop(input), middleware: undefined });

    expect(response.status).toBe(503);
    expect(HOP_FIELDS.filter((name) => response.headers.has(name))).toStrictEqual([]);
    expect(response.headers.has('x-internal')).toBe(false);
    expect(response.headers.getSetCookie()).toStrictEqual([]);
    expect(response.headers.get('content-security-policy')).toBe(CSP);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.text()).resolves.toContain('Please retry shortly');
    expect(getShell).toHaveBeenCalledTimes(1);
  });
});

describe('the ownership of a segment delivery', () => {
  it('counts both failed rendering and identity reads when no fallback can answer', async () => {
    const { input, metric, getShell } = await inputFor();
    getShell.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('identity refused'));
    const response = await handleSegment(await compressed(input));

    expect(response.status).toBe(503);
    expect(metric).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ shellSource: 'unavailable', shellBytes: 0, subrequests: 4 }),
    );
    expect(getShell).toHaveBeenCalledTimes(2);
  });

  it('hands a failed delivery point to detached regeneration once', async () => {
    const { input, metric, getShell } = await inputFor();
    getShell.mockResolvedValue(undefined);
    const record = vi.fn();
    const response = await handleSegment({ ...input, detached: { record } });

    expect(response.status).toBe(503);
    expect(record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ shellSource: 'missing', shellBytes: 0, subrequests: 3 }),
    );
    expect(metric).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'hands the unavailable fallback its completed storage reads, compressed=%s',
    async (encoded) => {
      const { input, metric, getShell } = await inputFor();
      getShell.mockResolvedValue(undefined);
      const fallback = new Response('the Function answered');
      const onUnavailable = vi.fn(() => Promise.resolve(fallback));
      const selected = encoded ? await compressed(input) : input;
      const response = await handleSegment({ ...selected, onUnavailable });

      expect(response).toBe(fallback);
      expect(onUnavailable).toHaveBeenCalledExactlyOnceWith(encoded ? 2 : 1);
      expect(getShell).toHaveBeenCalledTimes(encoded ? 2 : 1);
      expect(metric).not.toHaveBeenCalled();
    },
  );

  it('hands off an already selected record superseded during its artifact read', async () => {
    const { input, metric, getShell } = await inputFor();
    const key = { scopeId: 'scope', entryId: 'entry', revision: 6 };
    const { memory, now } = input.edge.runtime;
    getShell.mockImplementationOnce(() => {
      rememberTieredRevision(memory, kvGenerationKey(key.scopeId, key.entryId), 7, now);
      return Promise.resolve({ bytes: BODY, source: 'kv', latencyMs: 0 });
    });
    const fresh = new Response('current application part');
    const fallback = vi.fn(() => Promise.resolve(fresh));
    const response = await handleSegment({ ...input, selectedRecord: { key, fallback } });

    expect(response).toBe(fresh);
    expect(fallback).toHaveBeenCalledExactlyOnceWith(1);
    expect(metric).not.toHaveBeenCalled();
  });

  it('keeps a successful delivery and its read count', async () => {
    const { input, metric, getShell } = await inputFor();
    getShell.mockResolvedValue({ bytes: BODY, source: 'kv', latencyMs: 0 });
    const response = await handleSegment(input);

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('the stored router part');
    expect(metric).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ shellSource: 'kv', shellBytes: BODY.byteLength, subrequests: 3 }),
    );
  });

  it('keeps an identity fallback and both storage reads', async () => {
    const { input, metric, getShell } = await inputFor();
    getShell.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
      bytes: BODY,
      source: 'kv',
      latencyMs: 0,
    });
    const response = await handleSegment(await compressed(input));

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('the stored router part');
    expect(metric).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        encoding: 'identity',
        shellBytes: BODY.byteLength,
        subrequests: 4,
      }),
    );
  });
});
