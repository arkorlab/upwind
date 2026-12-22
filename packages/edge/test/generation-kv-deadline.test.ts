import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  decodeGenerationPack,
  deriveEntry,
  encodeGenerationPack,
  kvGenerationKey,
  MAX_TIERED_RECORD_BYTES,
  policyFromBuild,
} from '@stayingupwind/core/cache';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import {
  DEFAULT_DELIVERY_POLICY,
  DEFAULT_RUNTIME_CACHE_SETTINGS,
} from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { startDocumentRecordPrefetch } from '../src/cache/document-record-prefetch.ts';
import { DocumentRecordSample } from '../src/cache/document-record-sample.ts';
import { startRecordRead } from '../src/cache/document.ts';
import { selectedKv } from '../src/cache/generation-kv.ts';
import { readGeneration } from '../src/cache/generation-loader.ts';
import { acceptTiered } from '../src/cache/tiered-document.ts';
import type { TieredRecordCopy } from '../src/edge-host.ts';
import type { DocumentRecordTiming, EdgeRuntime } from '../src/edge-runtime.ts';
import { createEdgeMemory, memberEntryKey } from '../src/memory/caches.ts';
import { rememberTieredRevision, tieredRevisionOf } from '../src/memory/tiered-revisions.ts';
import { heldBehind } from '../src/preview/storage.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import type { EdgeContext } from '../src/strategies/context.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

const NOW = 100;
const KEY = { scopeId: 'scope-deadline', entryId: 'entry-deadline' };
const RECORD_KEY = kvGenerationKey(KEY.scopeId, KEY.entryId);
const RECORD_HTML = new TextEncoder().encode('<html><body>current generation</body></html>');

async function record(
  revision = 3,
  policy = policyFromBuild({ initialRevalidate: 60, initialExpiration: 600 }),
  shell?: Uint8Array,
) {
  const html = shell ?? RECORD_HTML;
  const postponed = shell === undefined ? undefined : new TextEncoder().encode('resume state');
  const bytes = encodeGenerationPack(
    {
      schemaVersion: 1,
      ...KEY,
      generationId: 'gen_deadline',
      seq: 1,
      revision,
      source: 'runtime',
      kind: 'app-page',
      route: '/',
      pathname: '/',
      cacheTimestamp: NOW,
      producedAt: NOW,
      policy,
      status: 200,
      headers: { 'content-type': 'text/html' },
      tags: [],
      htmlSha256: await sha256Hex(html),
      htmlLength: html.byteLength,
      postponedSha256: postponed === undefined ? null : await sha256Hex(postponed),
      postponedLength: postponed?.byteLength ?? 0,
      artifacts: [],
    },
    html,
    postponed,
  );
  const decoded = decodeGenerationPack(bytes);
  if (decoded.kind !== 'ok') throw new Error('record fixture did not decode');
  if (!(bytes.buffer instanceof ArrayBuffer)) throw new TypeError('record buffer must be owned');
  return { bytes: bytes.buffer, pack: decoded.pack, decoded };
}

async function fixture(
  copies = false,
  overrides: Partial<Pick<EdgeRuntime, 'now' | 'dispatchApp' | 'traceDocumentRecord'>> = {},
) {
  const document = pprDocument();
  const site = await seedSite({ document });
  const settings = {
    ...DEFAULT_RUNTIME_CACHE_SETTINGS,
    generations: 'on' as const,
    holdMs: 5000,
    cacheApiMaxAgeMs: copies ? 1000 : 0,
  };
  const policy = { ...DEFAULT_DELIVERY_POLICY, runtimeCache: settings };
  const manifest = {
    ...site.manifest,
    cache: { keySchemaVersion: 1 as const, scopeId: KEY.scopeId },
    routes: {
      '/': {
        ...site.manifest.routes['/']!,
        cache: { entryId: KEY.entryId, kind: 'app-page' as const, delivery: 'resume' as const },
      },
    },
  };
  const runtime = standaloneRuntime(env, {
    now: () => NOW,
    memory: createEdgeMemory(() => NOW),
    dispatchApp: () => Promise.resolve(htmlResponse(document.suffix)),
    ...overrides,
  });
  // A build shell already in hand must not wait forever for a separate generation lookup.
  runtime.memory.shells.set(
    manifest.routes['/'].shell.sha256,
    document.shell,
    document.shell.byteLength,
  );
  const edge: EdgeContext = {
    env,
    ctx: createExecutionContext(),
    runtime,
    host: standaloneHost(env),
    forwarding: { previewDomain: 'example', previewHost: 'site.example', clientIp: undefined },
    app: site.pointer.app,
    originalUrl: undefined,
    policy,
    cspNonce: false,
    cspNonceMode: 'enforce',
    cspStrictDynamic: false,
    cacheApi: true,
    assetMaxBytes: 1024,
    projectId: 'site',
    manifestId: site.manifestId,
    colo: undefined,
    validated: false,
    demotedRoutes: undefined,
    privateDelivery: false,
    timings: { pointerMs: 0, manifestMs: 0, middlewareMs: undefined },
  };
  const cache = await caches.open(edge.host.names.recordCache);
  vi.spyOn(caches, 'open').mockResolvedValue(cache);
  const match = vi.spyOn(cache, 'match').mockResolvedValue(undefined);
  return { edge, settings, site, manifest, document, match };
}

function serve(
  test: Awaited<ReturnType<typeof fixture>>,
  request = navigation('/'),
  manifest: ProjectManifest = test.manifest,
) {
  return serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx: test.edge.ctx,
      runtime: test.edge.runtime,
      host: test.edge.host,
      pointer: test.site.pointer,
      pointerMs: 0,
      documentRecordHint: test.edge.documentRecordHint,
      privateDelivery: false,
      cspReportingPath: undefined,
    },
    {
      manifestLookup: Promise.resolve({ kind: 'found', value: manifest }),
      policyLookup: Promise.resolve({ kind: 'found', source: 'exact', policy: test.edge.policy }),
    },
  );
}

function holdKv() {
  const pending = Promise.withResolvers<ArrayBuffer | null>();
  const entered = Promise.withResolvers<undefined>();
  const heldGet = () => {
    entered.resolve(undefined);
    return pending.promise;
  };
  // Keep the binding object, viewed through the one overload the record loader calls.
  const records: {
    get(
      key: string,
      options: { type: 'arrayBuffer'; cacheTtl?: number },
    ): Promise<ArrayBuffer | null>;
  } = env.CACHE_STATE;
  const get = vi.spyOn(records, 'get').mockImplementation(heldGet);
  return { pending, entered, get };
}

function settleKv(
  kv: ReturnType<typeof holdKv>,
  answer: 'bytes' | 'none' | 'rejection',
  bytes: ArrayBuffer,
): void {
  if (answer === 'rejection') kv.pending.reject(new Error('regional failure'));
  else kv.pending.resolve(answer === 'bytes' ? bytes : null);
}

async function competingReads() {
  const { edge, settings } = await fixture(false, { now: () => Date.now() });
  const current = await record();
  const ordinary = holdKv();
  const headers = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
  const target = { ...KEY, pathname: '/', revision: current.pack.header.revision };
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const candidate = startDocumentRecordPrefetch(
    { get: () => headers.promise } as unknown as KVNamespace,
    target,
    new AbortController().signal,
  );
  return { edge, settings, current, ordinary, headers, candidate };
}

async function tierFixture() {
  const test = await fixture(true);
  const recordCopy = await record();
  const entered = Promise.withResolvers<undefined>();
  const read = vi.fn((): Promise<TieredRecordCopy | undefined> => {
    entered.resolve(undefined);
    return Promise.resolve({ bytes: recordCopy.bytes, revision: 3, until: NOW + 30_000 });
  });
  const currentPublishedRevision = vi.fn((): Promise<number | undefined> => Promise.resolve(3));
  const fill = vi.fn(() => Promise.resolve());
  const edge = {
    ...test.edge,
    extendedRecordCopies: true,
    host: {
      ...test.edge.host,
      recordCopies: { cacheTagOf: () => 'copy-tag', confirmRevision: () => Promise.resolve(true) },
      tieredRecordCopies: { read, currentPublishedRevision, fill },
    },
  };
  return { ...test, edge, read, currentPublishedRevision, fill, entered, recordCopy };
}

function alterTierCandidate(test: Awaited<ReturnType<typeof tierFixture>>, failure: string): void {
  const current = test.recordCopy;
  if (failure === 'superseded') test.currentPublishedRevision.mockResolvedValueOnce(4);
  else if (failure === 'expired' || failure === 'corrupt') {
    const bytes = new Uint8Array(current.bytes).slice().buffer;
    if (failure === 'corrupt') new Uint8Array(bytes)[bytes.byteLength - 1] = 0;

    test.read.mockImplementationOnce(() => {
      test.entered.resolve(undefined);

      return Promise.resolve({
        bytes,
        revision: 3,
        until: failure === 'expired' ? NOW : NOW + 1000,
      });
    });
  }
}

async function settledPrediction(bytes: ArrayBuffer | null) {
  const prefetch = startDocumentRecordPrefetch(
    {
      get: () => Promise.resolve(bytes === null ? null : new Response(bytes).body),
    } as unknown as KVNamespace,
    { ...KEY, pathname: '/', revision: 2 },
    new AbortController().signal,
  );
  await prefetch.settled;
  return prefetch;
}

async function hintedTierVisit(test: Awaited<ReturnType<typeof tierFixture>>, revision: number) {
  const found = await record(revision);
  return serveHintedTier(test, await settledPrediction(found.bytes), createExecutionContext());
}

function serveNegotiatedApplication(script: string): Promise<Response> {
  const response =
    script === 'negotiation-middleware'
      ? new Response(null, { headers: { 'x-middleware-next': '1', vary: 'Accept' } })
      : htmlResponse('application render');
  return Promise.resolve(response);
}

function negotiatingMiddleware(
  test: Awaited<ReturnType<typeof tierFixture>>,
  dispatchApp: EdgeRuntime['dispatchApp'] = serveNegotiatedApplication,
) {
  const pointer = {
    ...test.site.pointer,
    app: { ...test.site.pointer.app!, middlewareScriptName: 'negotiation-middleware' },
  };
  return {
    ...test,
    site: { ...test.site, pointer },
    manifest: { ...test.manifest, middleware: { matchers: [{ sourceRegex: '^/.*$' }] } },
    edge: {
      ...test.edge,
      runtime: { ...test.edge.runtime, dispatchApp },
    },
  };
}

function serveHintedTier(
  test: Awaited<ReturnType<typeof tierFixture>>,
  prefetch: ReturnType<typeof startDocumentRecordPrefetch>,
  ctx: ExecutionContext,
) {
  const edge = {
    ...test.edge,
    ctx,
    documentRecordHint: { candidate: prefetch, verified: vi.fn() },
  };
  const pointer = { ...test.site.pointer, cacheApiRetention: 'extended' as const };
  return { edge, response: serve({ ...test, edge, site: { ...test.site, pointer } }) };
}

async function slowHintedVisit(other?: Promise<void>) {
  const test = await tierFixture();
  rememberTieredRevision(test.edge.runtime.memory, RECORD_KEY, 3, test.edge.runtime.now);
  const kv = holdKv();
  const ctx = createExecutionContext();
  if (other !== undefined) heldBehind(ctx)(other);
  const prediction = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
  const old = await record(2);
  const prefetch = startDocumentRecordPrefetch(
    { get: () => prediction.promise } as unknown as KVNamespace,
    { ...KEY, pathname: '/', revision: 2 },
    new AbortController().signal,
  );
  const visit = serveHintedTier(test, prefetch, ctx);
  await kv.entered.promise;
  prediction.resolve(new Response(old.bytes).body);
  await prefetch.settled;
  return { test, kv, old, visit, ctx };
}

const TIER_DECISIONS = ['hit', 'verification-failed', 'miss', 'size', 'kv-first'] as const;

async function sampleTierRace(result: (typeof TIER_DECISIONS)[number]) {
  const test = await tierFixture();
  const trace = vi.fn();
  const edge = { ...test.edge, runtime: { ...test.edge.runtime, traceDocumentRecord: trace } };
  const pending = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
  streamReads().mockReturnValue(pending.promise);
  const tier = Promise.withResolvers<Awaited<ReturnType<typeof test.read>>>();
  const original = test.read.getMockImplementation()!;

  test.read.mockImplementationOnce(() => {
    test.entered.resolve(undefined);

    if (result === 'kv-first') return tier.promise;
    if (result === 'miss') return Promise.resolve(undefined);
    if (result === 'size')
      return Promise.resolve({
        bytes: new ArrayBuffer(MAX_TIERED_RECORD_BYTES + 1),
        revision: 3,
        until: NOW + 1000,
      });
    return original();
  });

  if (result === 'verification-failed') test.currentPublishedRevision.mockResolvedValueOnce(4);

  const read = startRecordRead(edge, KEY, test.settings, undefined);
  read.sample!.routed('selected');
  read.tiered!.selected('/', new AbortController().signal, undefined);

  await test.entered.promise;

  if (result === 'hit') await read.load;
  else if (result !== 'kv-first') await vi.waitUntil(() => read.tiered!.signal.aborted);
  pending.resolve(new Response(test.recordCopy.bytes).body);
  await read.load;
  tier.resolve(await original());
  await waitOnExecutionContext(edge.ctx);
  return trace;
}

describe('tiered document records', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    { first: 'local', outcome: 'skipped', reason: 'local-hit' },
    { first: 'kv', outcome: 'kv-first', reason: undefined },
  ] as const)(
    'keeps the $first decision when a newer memory record answers',
    async ({ first, outcome, reason }) => {
      const test = await tierFixture();
      const trace = vi.fn<(timing: DocumentRecordTiming) => void>();
      const edge = { ...test.edge, runtime: { ...test.edge.runtime, traceDocumentRecord: trace } };
      const newer = await record(4);
      const kv = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
      const local = Promise.withResolvers<Response | undefined>();
      streamReads().mockReturnValue(kv.promise);

      test.match.mockReturnValueOnce(local.promise);

      const read = startRecordRead(edge, KEY, test.settings, undefined);
      read.sample!.routed('selected');
      read.tiered!.selected('/', new AbortController().signal, undefined);
      const held = { pack: newer.pack, bytes: newer.bytes.byteLength, readAt: NOW };
      edge.runtime.memory.generations.set(RECORD_KEY, held, held.bytes);
      const release = {
        local: () => {
          local.resolve(
            new Response(test.recordCopy.bytes, {
              headers: { 'x-arkor-kept-at': String(NOW), 'x-arkor-revision': '3' },
            }),
          );
        },
        kv: () => {
          kv.resolve(new Response(test.recordCopy.bytes).body);
        },
      };
      release[first]();

      await expect(read.load).resolves.toMatchObject({
        source: 'memory',
        pack: { header: { revision: 4 } },
      });

      release[first === 'kv' ? 'local' : 'kv']();
      await waitOnExecutionContext(edge.ctx);

      expect(test.read).not.toHaveBeenCalled();
      expect(trace).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          source: 'memory',
          tieredOutcome: outcome,
        }),
      );
      expect(trace.mock.calls[0]?.[0]?.tieredSkipReason).toBe(reason);
    },
  );

  it.each(TIER_DECISIONS)('records the sampled tier decision for %s', async (result) => {
    const trace = await sampleTierRace(result);

    expect(trace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        source: result === 'hit' ? 'tiered-cache' : 'kv',
        tieredOutcome: result === 'size' ? 'skipped' : result,
        ...(result === 'size' && { tieredSkipReason: 'size' }),
      }),
    );
  });

  it.each(['extended', 'standard', 'private navigation'])(
    'primes from the actual document delivery only for an eligible %s visit',
    async (mode) => {
      const test = await tierFixture();
      const kv = holdKv();
      const pointer = {
        ...test.site.pointer,
        ...(mode !== 'standard' && { cacheApiRetention: 'extended' as const }),
      };
      const request =
        mode === 'private navigation'
          ? navigation('/', { headers: { cookie: 'signedin=yes' } })
          : navigation('/');
      const response = serve({ ...test, site: { ...test.site, pointer } }, request);
      kv.pending.resolve(test.recordCopy.bytes);
      await response;
      await waitOnExecutionContext(test.edge.ctx);

      expect(test.fill).toHaveBeenCalledTimes(mode === 'extended' ? 1 : 0);
    },
  );

  it('serves a verified published revision after the route and local miss, preserving the concurrent KV read', async () => {
    const test = await tierFixture();
    const kv = holdKv();
    const shell = Promise.withResolvers<undefined>();
    const pending = startRecordRead(test.edge, KEY, test.settings, undefined);
    await kv.entered.promise;

    expect(test.read).not.toHaveBeenCalled();

    pending.tiered!.selected('/', new AbortController().signal, shell.promise);
    await Promise.resolve();

    expect(test.read).not.toHaveBeenCalled();

    shell.resolve(undefined);

    await expect(pending.load).resolves.toMatchObject({
      kind: 'generation',
      source: 'tiered-cache',
    });
    expect(test.currentPublishedRevision).toHaveBeenCalledWith({
      projectId: test.edge.projectId,
      deploymentId: test.edge.app?.deploymentId,
      ...KEY,
    });
    expect(test.edge.runtime.memory.generations.has(RECORD_KEY)).toBe(false);

    kv.pending.resolve((await record(2)).bytes);
    await waitOnExecutionContext(test.edge.ctx);

    expect(test.edge.runtime.memory.generations.has(RECORD_KEY)).toBe(false);

    // Next visit gets the already cached older KV response before its local match answers.
    const edge = { ...test.edge, ctx: createExecutionContext() };
    const old = (await record(2)).bytes;
    kv.get.mockResolvedValueOnce(old);
    const local = Promise.withResolvers<Response | undefined>();

    test.match.mockReturnValueOnce(local.promise);

    const next = startRecordRead(edge, KEY, test.settings, undefined);
    next.tiered!.selected('/', new AbortController().signal, undefined);
    local.resolve(undefined);

    await expect(next.load).resolves.toMatchObject({
      kind: 'generation',
      source: 'tiered-cache',
      pack: { header: { revision: 3 } },
    });

    await waitOnExecutionContext(edge.ctx);

    expect(edge.runtime.memory.generations.has(RECORD_KEY)).toBe(false);
  });

  it('retries a known tier after a regional KV miss, even when the first proof is unavailable', async () => {
    const test = await tierFixture();
    const { memory } = test.edge.runtime;
    rememberTieredRevision(memory, RECORD_KEY, 3, test.edge.runtime.now);
    holdKv().get.mockResolvedValue(null);

    test.currentPublishedRevision.mockResolvedValueOnce(undefined);

    const visit = async () => {
      const edge = { ...test.edge, ctx: createExecutionContext() };
      const pending = startRecordRead(edge, KEY, test.settings, undefined);
      pending.tiered!.selected('/', new AbortController().signal, undefined);
      const load = await pending.load;
      await waitOnExecutionContext(edge.ctx);
      return load;
    };

    await expect(visit()).resolves.toMatchObject({ kind: 'none' });
    expect(memory.kvAnswered.has(RECORD_KEY)).toBe(false);
    await expect(visit()).resolves.toMatchObject({
      kind: 'generation',
      source: 'tiered-cache',
      pack: { header: { revision: 3 } },
    });
    expect(memory.kvAnswered.has(RECORD_KEY)).toBe(false);
    expect(test.currentPublishedRevision).toHaveBeenCalledTimes(2);
  });

  it('lets a tier answer alongside ordinary KV when the selected hint lags behind its last hit', async () => {
    const test = await tierFixture();
    const kv = holdKv();
    const first = startRecordRead(test.edge, KEY, test.settings, undefined);
    first.tiered!.selected('/', new AbortController().signal, undefined);

    await expect(first.load).resolves.toMatchObject({ source: 'tiered-cache' });

    kv.pending.resolve((await record(2)).bytes);
    await waitOnExecutionContext(test.edge.ctx);
    const next = Promise.withResolvers<ArrayBuffer | null>();
    kv.get.mockReturnValueOnce(next.promise);
    const visit = await hintedTierVisit(test, 2);
    const response = await visit.response;

    expect(response.headers.get('x-arkor-edge')).toContain('tiered-cache');
    expect(test.read).toHaveBeenCalledTimes(2);
    expect(kv.get).toHaveBeenCalledTimes(2);

    next.resolve((await record(2)).bytes);
    await waitOnExecutionContext(visit.edge.ctx);
  });

  it('races the tier beside its own native KV after a slow, stale hint', async () => {
    const { test, visit, kv, old, ctx } = await slowHintedVisit();
    const response = await visit.response;

    expect(response.headers.get('x-arkor-edge')).toContain('tiered-cache');
    expect(test.read).toHaveBeenCalledTimes(1);

    kv.pending.resolve(old.bytes);
    await waitOnExecutionContext(ctx);
  });

  it('reserves room for unrelated kept reads after a slow, stale hint', async () => {
    const other = Promise.withResolvers<undefined>();
    const { test, visit, kv, old, ctx } = await slowHintedVisit(other.promise);
    await scheduler.wait(0);
    kv.pending.resolve(old.bytes);
    const response = await visit.response;

    expect(response.headers.get('x-arkor-edge')).toContain('superseded-record');
    expect(test.read).not.toHaveBeenCalled();

    other.resolve(undefined);
    await waitOnExecutionContext(ctx);
  });

  it('serves a healthy cold-isolate hint without primary or tier work', async () => {
    const test = await tierFixture();
    const kv = holdKv();
    const visit = await hintedTierVisit(test, 3);
    const response = await visit.response;

    await expect(response.text()).resolves.toBe(new TextDecoder().decode(RECORD_HTML));

    await waitOnExecutionContext(visit.edge.ctx);

    expect(test.read).not.toHaveBeenCalled();
    expect(test.currentPublishedRevision).not.toHaveBeenCalled();
    expect(test.fill).not.toHaveBeenCalled();
    expect(kv.get).not.toHaveBeenCalled();
  });

  it.each(['en', 'fr'])(
    'reuses the public shell while delivering only this visitor’s %s cookie',
    async (language) => {
      const base = await tierFixture();
      const shell = await record(3, undefined, base.document.shell);
      const cookie = `choice=${language}; Path=/`;
      const headers = {
        'x-middleware-next': '1',
        vary: 'Accept, COOKIE, Accept-Language',
        'cache-control': 'private, no-store',
        'set-cookie': cookie,
        'x-middleware-set-cookie': cookie,
      };
      const test = negotiatingMiddleware(base, (script) => {
        return Promise.resolve(
          script === 'negotiation-middleware'
            ? new Response(null, { headers })
            : htmlResponse(base.document.suffix),
        );
      });
      const kv = holdKv();

      test.read.mockResolvedValueOnce({ bytes: shell.bytes, revision: 3, until: NOW + 1000 });

      const hint = await settledPrediction(base.recordCopy.bytes);
      const visit = serveHintedTier(test, hint, createExecutionContext());
      try {
        const response = await visit.response;

        expect(response.headers.get('x-arkor-edge')).toContain('gen-tiered-cache');
        expect(response.headers.get('set-cookie')).toBe(cookie);
        expect(response.headers.get('cache-control')).toContain('no-store');
        expect(response.headers.get('vary')).toMatch(/accept-language/iu);
        expect(hint.used).toBe(false);
        await expect(response.text()).resolves.toBe(
          base.document.shellText + base.document.suffixText,
        );
      } finally {
        kv.pending.resolve(shell.bytes);
        await waitOnExecutionContext(visit.edge.ctx);
      }
    },
  );

  it('refuses a complete tier response when middleware sets a cookie', async () => {
    const test = negotiatingMiddleware(await tierFixture(), () => {
      return Promise.resolve(
        new Response(null, {
          headers: {
            'x-middleware-next': '1',
            'set-cookie': 'choice=en',
            'cache-control': 'private, no-store',
          },
        }),
      );
    });
    const kv = holdKv();
    const visit = serveHintedTier(test, await settledPrediction(null), createExecutionContext());

    await test.entered.promise;

    kv.pending.resolve(test.recordCopy.bytes);
    const response = await visit.response;

    expect(response.headers.get('x-arkor-edge')).not.toContain('tiered-cache');
    expect(response.headers.get('set-cookie')).toBe('choice=en');

    await response.text();
    await waitOnExecutionContext(visit.edge.ctx);

    expect(test.fill).not.toHaveBeenCalled();
  });

  it.each([
    { vary: 'Accept-Language, User-Agent' },
    { vary: '*' },
    { 'cache-control': 'private, no-store' },
    { 'cache-control': 'private, no-store, no-cache', 'set-cookie': 'unique=1' },
    {
      'x-middleware-override-headers': 'authorization',
      'x-middleware-request-authorization': 'credential',
    },
    { 'x-middleware-rewrite': '/?lang=en' },
  ] satisfies Record<string, string>[])('does not share a refused route %j', async (extra) => {
    const test = negotiatingMiddleware(await tierFixture(), (script) => {
      return Promise.resolve(
        script === 'negotiation-middleware'
          ? new Response(null, { headers: { 'x-middleware-next': '1', ...extra } })
          : htmlResponse('ordinary response'),
      );
    });
    const kv = holdKv();
    const visit = serveHintedTier(test, await settledPrediction(null), createExecutionContext());
    await kv.entered.promise;
    kv.pending.resolve(test.recordCopy.bytes);
    await (await visit.response).text();
    await waitOnExecutionContext(visit.edge.ctx);

    expect(test.read).not.toHaveBeenCalled();
    expect(test.currentPublishedRevision).not.toHaveBeenCalled();
    expect(test.fill).not.toHaveBeenCalled();
  });

  it.each(['missing', 'negotiated'])(
    'lets the first public navigation use the tier after a %s prediction',
    async (kind) => {
      const base = await tierFixture();
      const test = kind === 'negotiated' ? negotiatingMiddleware(base) : base;
      const kv = holdKv();
      const prediction = await settledPrediction(kind === 'missing' ? null : base.recordCopy.bytes);
      const visit = serveHintedTier(test, prediction, createExecutionContext());
      const response = await visit.response;

      expect(response.headers.get('x-arkor-edge')).toContain('gen-tiered-cache');
      expect(prediction.used).toBe(false);
      expect(kv.get).toHaveBeenCalledTimes(1);

      kv.pending.resolve(base.recordCopy.bytes);
      await waitOnExecutionContext(visit.edge.ctx);

      expect(test.fill).not.toHaveBeenCalled();
    },
  );

  it('primes a cold tier after ordinary KV serves the first visit with an unusable hint', async () => {
    const test = await tierFixture();
    const kv = holdKv();
    const proof = Promise.withResolvers<number | undefined>();

    test.currentPublishedRevision.mockReturnValueOnce(proof.promise);

    const prediction = await settledPrediction((await record(1)).bytes);
    const visit = serveHintedTier(test, prediction, createExecutionContext());

    await test.entered.promise;

    kv.pending.resolve(test.recordCopy.bytes);
    const response = await visit.response;

    expect(response.headers.get('x-arkor-edge')).toContain('gen-kv');
    expect(prediction.used).toBe(false);
    expect(test.fill).not.toHaveBeenCalled();

    proof.resolve(3);
    await waitOnExecutionContext(visit.edge.ctx);

    expect(test.fill).toHaveBeenCalledTimes(1);
  });

  it('hands a superseded native answer on without waiting for pending hinted tier proof', async () => {
    const test = await tierFixture();
    const proof = Promise.withResolvers<number | undefined>();

    test.currentPublishedRevision.mockReturnValueOnce(proof.promise);

    rememberTieredRevision(test.edge.runtime.memory, RECORD_KEY, 3, test.edge.runtime.now);

    const kv = holdKv();
    const visit = await hintedTierVisit(test, 2);

    await test.entered.promise;

    kv.pending.resolve((await record(2)).bytes);
    const response = await visit.response;

    expect(response.headers.get('x-arkor-edge')).toContain('superseded-record');

    proof.resolve(3);
    await waitOnExecutionContext(visit.edge.ctx);
  });

  it('keeps the current authority generation when a KV refresh lags behind a tier revision', async () => {
    const test = await fixture(true);
    const kv = holdKv();
    const newer = await record(4);
    const held = {
      pack: newer.pack,
      bytes: newer.bytes.byteLength,
      readAt: NOW,
      authorityConfirmedAt: NOW,
    };
    const { memory } = test.edge.runtime;
    rememberTieredRevision(memory, RECORD_KEY, 3, test.edge.runtime.now);
    memory.generations.set(RECORD_KEY, held, held.bytes);

    const next = readGeneration(test.edge, KEY, test.settings);
    kv.pending.resolve((await record(2)).bytes);

    await expect(next).resolves.toMatchObject({
      source: 'memory',
      pack: { header: { revision: 4 } },
    });

    await waitOnExecutionContext(test.edge.ctx);

    expect(memory.generations.get(RECORD_KEY)).toBe(held);
  });

  it.each(['older', 'absent'])(
    'hands a cookie visit to the application when its KV record is %s after a tier hit',
    async (answer) => {
      const dispatchApp = vi.fn(() => Promise.resolve(htmlResponse('current application render')));
      const test = await fixture(true, { now: () => NOW + 700_000, dispatchApp });

      rememberTieredRevision(test.edge.runtime.memory, RECORD_KEY, 3, test.edge.runtime.now);

      const kv = holdKv();
      const expired = await record(2);
      const response = serve(test, navigation('/', { headers: { cookie: 'analytics=yes' } }));
      kv.pending.resolve(answer === 'older' ? expired.bytes : null);
      const rendered = await response;

      await expect(rendered.text()).resolves.toContain('current application render');
      expect(rendered.headers.get('x-arkor-edge')).toContain('superseded-record');
      expect(dispatchApp).toHaveBeenCalledTimes(1);

      await waitOnExecutionContext(test.edge.ctx);
    },
  );

  it('returns KV while a revision check is pending and never fills from an unserved candidate', async () => {
    const test = await tierFixture();
    const proof = Promise.withResolvers<number | undefined>();

    test.currentPublishedRevision.mockReturnValueOnce(proof.promise);

    const kv = holdKv();
    const pending = startRecordRead(test.edge, KEY, test.settings, undefined);
    pending.tiered!.selected('/', new AbortController().signal, undefined);

    await test.entered.promise;

    kv.pending.resolve(test.recordCopy.bytes);

    await expect(pending.load).resolves.toMatchObject({ kind: 'generation', source: 'kv' });

    proof.resolve(3);
    await waitOnExecutionContext(test.edge.ctx);

    expect(test.fill).not.toHaveBeenCalled();
  });

  it('defers a fill until the losing revision proof and local copy confirmation have finished', async () => {
    const test = await tierFixture();
    const proof = Promise.withResolvers<number | undefined>();
    const confirmation = Promise.withResolvers<boolean>();
    const edge = {
      ...test.edge,
      host: {
        ...test.edge.host,
        recordCopies: {
          ...test.edge.host.recordCopies,
          confirmRevision: () => confirmation.promise,
        },
      },
    };

    test.currentPublishedRevision.mockReturnValueOnce(proof.promise);

    const kv = holdKv();
    const read = startRecordRead(edge, KEY, test.settings, undefined);
    read.tiered!.selected('/', new AbortController().signal, undefined);

    await test.entered.promise;

    kv.pending.resolve(test.recordCopy.bytes);

    await expect(read.load).resolves.toMatchObject({ source: 'kv' });

    read.tiered!.delivered(test.recordCopy.pack);
    await scheduler.wait(0);

    expect(test.fill).not.toHaveBeenCalled();

    proof.resolve(3);
    await scheduler.wait(0);

    expect(test.fill).not.toHaveBeenCalled();

    confirmation.resolve(true);
    await waitOnExecutionContext(edge.ctx);

    expect(test.fill).toHaveBeenCalledTimes(1);
  });

  it('performs no tiered work when copy age is zero', async () => {
    const test = await tierFixture();
    const kv = holdKv();
    const read = startRecordRead(
      test.edge,
      KEY,
      { ...test.settings, cacheApiMaxAgeMs: 0 },
      undefined,
    );

    expect(read.tiered).toBeUndefined();

    kv.pending.resolve(test.recordCopy.bytes);

    await expect(read.load).resolves.toMatchObject({ source: 'kv' });

    await waitOnExecutionContext(test.edge.ctx);

    expect(test.read).not.toHaveBeenCalled();
    expect(test.fill).not.toHaveBeenCalled();
  });

  it('rejects a held generation when a later tier proof lands during adoption', async () => {
    const test = await tierFixture();
    const ahead = await record(4);
    const held = { pack: ahead.pack, bytes: ahead.bytes.byteLength, readAt: NOW };
    const { memory, now } = test.edge.runtime;
    memory.generations.set(RECORD_KEY, held, held.bytes);
    const { decoded } = test.recordCopy;
    vi.spyOn(memory.generations, 'get').mockImplementationOnce(() => {
      queueMicrotask(() => {
        rememberTieredRevision(memory, RECORD_KEY, 5, now);
        memory.generations.delete(RECORD_KEY);
      });
      return held;
    });
    const read = {
      key: KEY,
      recordKey: RECORD_KEY,
      options: {},
      startedAt: NOW,
      copies: true,
      heldRevision: 4,
      heldAtStart: held,
      adopted: { held: undefined },
    };
    const result = await acceptTiered(test.edge, read, {
      decoded,
      bytes: test.recordCopy.bytes,
      until: NOW + 1000,
    });

    expect(result).toBeUndefined();
    expect(tieredRevisionOf(memory, RECORD_KEY)).toBe(5);
  });

  it.each(['absent', 'older'])(
    'keeps the proven revision when a newer hold is evicted and regional KV is %s',
    async (answer) => {
      const test = await tierFixture();
      const newer = await record(4);
      const held = { pack: newer.pack, bytes: newer.bytes.byteLength, readAt: NOW };
      const regional = answer === 'absent' ? null : (await record(2)).bytes;
      const kv = holdKv();
      const proof = Promise.withResolvers<number>();

      test.currentPublishedRevision.mockReturnValueOnce(proof.promise);

      const pointer = { ...test.site.pointer, cacheApiRetention: 'extended' as const };
      const response = serve({ ...test, site: { ...test.site, pointer } });

      await test.entered.promise;

      const { memory } = test.edge.runtime;
      memory.generations.set(RECORD_KEY, held, held.bytes);
      vi.spyOn(memory.generations, 'get').mockImplementationOnce(() => {
        queueMicrotask(() => {
          memory.generations.delete(RECORD_KEY);
          kv.pending.resolve(regional);
        });
        return held;
      });
      proof.resolve(3);

      const rendered = await response;

      expect(rendered.headers.get('x-arkor-edge')).toContain('superseded-record');
      expect(tieredRevisionOf(memory, RECORD_KEY)).toBe(3);

      await waitOnExecutionContext(test.edge.ctx);
    },
  );

  it.each(['superseded', 'expired', 'different route', 'corrupt'])(
    'discards a %s tier result without holding its bytes',
    async (failure) => {
      const test = await tierFixture();
      const kv = holdKv();
      alterTierCandidate(test, failure);
      const pending = startRecordRead(test.edge, KEY, test.settings, undefined);
      const verifying = vi.spyOn(pending.tiered!, 'candidate');
      pending.tiered!.selected(
        failure === 'different route' ? '/another' : '/',
        new AbortController().signal,
        undefined,
      );

      await test.entered.promise;

      await expect(verifying.mock.results[0]!.value).resolves.toBeUndefined();

      kv.pending.resolve((await record(4)).bytes);

      await expect(pending.load).resolves.toMatchObject({
        source: 'kv',
        pack: { header: { revision: 4 } },
      });

      await waitOnExecutionContext(test.edge.ctx);

      expect(tieredRevisionOf(test.edge.runtime.memory, RECORD_KEY)).toBeUndefined();
    },
  );
});

describe('a selected prefetch shares the ordinary record deadline', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('serves ordinary KV after a stalled prediction and releases its late stream', async () => {
    const { edge, current, ordinary, headers, candidate } = await competingReads();
    const loading = selectedKv(edge, RECORD_KEY, candidate);
    await vi.advanceTimersByTimeAsync(99);

    expect(ordinary.get).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(ordinary.get).toHaveBeenCalledTimes(1);

    ordinary.pending.resolve(current.bytes);

    await expect(loading).resolves.toStrictEqual({ kind: 'bytes', bytes: current.bytes });
    expect(candidate.signal.aborted).toBe(true);

    const cancel = vi.fn();
    headers.resolve(new ReadableStream({ cancel }));
    await candidate.settled;

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(candidate.used).toBe(false);

    await waitOnExecutionContext(edge.ctx);
  });

  it.each([0, 101])(
    'keeps verified bytes that arrive after %i ms if ordinary KV has not answered',
    async (delay) => {
      const { edge, current, ordinary, headers, candidate } = await competingReads();
      const loading = selectedKv(edge, RECORD_KEY, candidate);
      await vi.advanceTimersByTimeAsync(delay);
      headers.resolve(new Response(current.bytes).body);

      await expect(loading).resolves.toStrictEqual({ kind: 'bytes', bytes: current.bytes });
      expect(candidate.used).toBe(true);
      expect(ordinary.get).toHaveBeenCalledTimes(delay === 0 ? 0 : 1);

      ordinary.pending.resolve(null);
      await waitOnExecutionContext(edge.ctx);
    },
  );

  it('times out both stalled reads at the original 2-second deadline', async () => {
    const { edge, ordinary, headers, candidate } = await competingReads();
    let answer: Awaited<ReturnType<typeof selectedKv>> | undefined;
    const loading = (async () => {
      answer = await selectedKv(edge, RECORD_KEY, candidate);
    })();
    await vi.advanceTimersByTimeAsync(1999);

    expect(ordinary.get).toHaveBeenCalledExactlyOnceWith(RECORD_KEY, {
      type: 'arrayBuffer',
      cacheTtl: 30,
    });
    expect(answer).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    await loading;

    expect(answer).toStrictEqual({
      kind: 'failed',
      detail: 'delivery record read timed out',
    });

    headers.resolve(null);
    ordinary.pending.resolve(null);
    await candidate.settled;
    await waitOnExecutionContext(edge.ctx);
  });

  it.each([
    ['rejected', () => Promise.reject(new Error('KV unavailable'))],
    [
      'thrown',
      () => {
        throw new Error('KV unavailable');
      },
    ],
  ] as const)(
    'keeps a verified positive when the ordinary lookup has %s a transport error',
    async (_kind, fail) => {
      const { edge, current, ordinary, headers, candidate } = await competingReads();
      ordinary.get.mockImplementation(fail);
      const loading = selectedKv(edge, RECORD_KEY, candidate);
      await vi.advanceTimersByTimeAsync(110);

      expect(ordinary.get).toHaveBeenCalledTimes(1);

      headers.resolve(new Response(current.bytes).body);

      await expect(loading).resolves.toStrictEqual({ kind: 'bytes', bytes: current.bytes });
      expect(candidate.used).toBe(true);

      await waitOnExecutionContext(edge.ctx);
    },
  );

  it('discards a digest that finishes after an ordinary absence', async () => {
    const { edge, current, ordinary, headers, candidate } = await competingReads();
    const digest = await crypto.subtle.digest('SHA-256', RECORD_HTML);
    const pending = Promise.withResolvers<ArrayBuffer>();
    const hashing = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(pending.promise);
    headers.resolve(new Response(current.bytes).body);
    await candidate.settled;
    const loading = selectedKv(edge, RECORD_KEY, candidate);
    await vi.advanceTimersByTimeAsync(101);

    expect(hashing).toHaveBeenCalledTimes(1);
    expect(ordinary.get).toHaveBeenCalledExactlyOnceWith(RECORD_KEY, {
      type: 'arrayBuffer',
      cacheTtl: 30,
    });

    ordinary.pending.resolve(null);

    await expect(loading).resolves.toStrictEqual({ kind: 'none' });

    pending.resolve(digest);
    await vi.advanceTimersByTimeAsync(0);

    expect(candidate.used).toBe(false);

    await waitOnExecutionContext(edge.ctx);
  });

  it('releases the losing sampled KV reader and reports only the selected transfer', async () => {
    const trace = vi.fn();
    const { edge, settings, current, ordinary, headers, candidate } = await competingReads();
    ordinary.get.mockRestore();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([42]));
      },
      cancel,
    });
    const native = streamReads().mockResolvedValue(stream);
    const sample = new DocumentRecordSample(edge.runtime.now, trace);
    const loading = readGeneration(edge, KEY, settings, {
      prefetch: candidate,
      documentSample: sample,
    });
    sample.observe(loading);
    sample.routed('selected');
    await vi.advanceTimersByTimeAsync(105);

    expect(native).toHaveBeenCalledExactlyOnceWith(RECORD_KEY, { type: 'stream', cacheTtl: 30 });

    headers.resolve(new Response(current.bytes).body);
    await loading;
    await waitOnExecutionContext(edge.ctx);

    expect(cancel).toHaveBeenCalledExactlyOnceWith('verified document record selected');
    expect(trace).toHaveBeenCalledExactlyOnceWith({
      firstByteMs: 105,
      bodyMs: 0,
      kvMs: 105,
      bytes: current.bytes.byteLength,
      outcome: 'bytes',
      source: 'kv',
      abandoned: false,
    });
  });
});

describe('a delivery record KV wait has a deadline', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    'serves the public build fallback with copies=%s when KV stalls',
    async (copies) => {
      const test = await fixture(copies);
      const kv = holdKv();
      vi.useFakeTimers();
      let answered = false;
      const response = (async () => {
        const value = await serve(test);
        answered = true;
        return value;
      })();
      try {
        await kv.entered.promise;
        await vi.advanceTimersByTimeAsync(2001);

        expect(answered).toBe(true);

        const value = await response;

        expect(value.status).toBe(200);
        await expect(value.text()).resolves.toBe(
          test.document.shellText + test.document.suffixText,
        );
        expect(value.headers.get('server-timing')).toContain('record-unavailable');
        expect(test.edge.runtime.memory.kvAnswered.get(RECORD_KEY)).toBeUndefined();
      } finally {
        kv.pending.resolve(null);
        await response;
        await waitOnExecutionContext(test.edge.ctx);
      }
    },
  );

  it.each(['bytes', 'none', 'rejection'] as const)(
    'discards a late KV %s without changing newer held state',
    async (late) => {
      const test = await fixture();
      const old = await record();
      const newer = await record(10);
      const kv = holdKv();
      vi.useFakeTimers();
      let load: Awaited<ReturnType<typeof readGeneration>> | undefined;
      const reading = (async () => {
        load = await readGeneration(test.edge, KEY, test.settings);
        return load;
      })();
      try {
        await vi.advanceTimersByTimeAsync(2001);

        expect(load?.kind).toBe('unavailable');

        test.edge.runtime.memory.generations.set(
          RECORD_KEY,
          { pack: newer.pack, readAt: NOW, bytes: newer.bytes.byteLength },
          newer.bytes.byteLength,
        );

        settleKv(kv, late, old.bytes);
        await vi.advanceTimersByTimeAsync(0);

        expect(test.edge.runtime.memory.generations.get(RECORD_KEY)?.pack).toBe(newer.pack);
        expect(test.edge.runtime.memory.kvAnswered.get(RECORD_KEY)).toBeUndefined();
      } finally {
        kv.pending.resolve(null);
        await reading;
      }
    },
  );

  it.each(['bytes', 'none', 'rejection'] as const)(
    'lets a valid copy win before KV and ignores its late %s',
    async (late) => {
      const test = await fixture(true);
      const current = await record();

      test.match.mockResolvedValue(
        new Response(current.bytes, {
          headers: { 'x-arkor-kept-at': String(NOW), 'x-arkor-revision': '3' },
        }),
      );

      const kv = holdKv();
      vi.useFakeTimers();
      const load = await readGeneration(test.edge, KEY, test.settings);

      expect(load.kind === 'generation' && load.source).toBe('cache-api');

      await vi.advanceTimersByTimeAsync(2001);
      await waitOnExecutionContext(test.edge.ctx);

      expect(test.edge.runtime.memory.generations.get(RECORD_KEY)?.pack.header.revision).toBe(3);
      expect(test.edge.runtime.memory.kvAnswered.get(RECORD_KEY)).toBeUndefined();

      settleKv(kv, late, (await record(10)).bytes);
      await vi.advanceTimersByTimeAsync(0);

      expect(test.edge.runtime.memory.generations.get(RECORD_KEY)?.pack.header.revision).toBe(3);
    },
  );

  it.each([
    { answer: 'bytes', expected: 'generation' },
    { answer: 'none', expected: 'none' },
    { answer: 'rejection', expected: 'unavailable' },
  ] as const)('keeps a timely KV $answer and clears its timer', async ({ answer, expected }) => {
    const test = await fixture();
    const current = await record();
    const kv = holdKv();
    vi.useFakeTimers();
    const reading = readGeneration(test.edge, KEY, test.settings);
    settleKv(kv, answer, current.bytes);
    const load = await reading;

    expect(load.kind).toBe(expected);
    expect(kv.get).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('opens the copy after a formerly fast KV stalls, then keeps its answer', async () => {
    const test = await fixture(true);
    const current = await record();

    test.match.mockResolvedValue(
      new Response(current.bytes, {
        headers: { 'x-arkor-kept-at': String(NOW), 'x-arkor-revision': '3' },
      }),
    );

    test.edge.runtime.memory.kvAnswered.set(RECORD_KEY, true);

    const kv = holdKv();
    vi.useFakeTimers();
    const reading = readGeneration(test.edge, KEY, test.settings);
    try {
      await vi.advanceTimersByTimeAsync(1000);

      expect(test.match).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1001);
      const load = await reading;

      expect(load.kind === 'generation' && load.source).toBe('cache-api');
      expect(test.edge.runtime.memory.generations.get(RECORD_KEY)?.pack.header.revision).toBe(3);
    } finally {
      kv.pending.resolve(null);
      await reading;
      await waitOnExecutionContext(test.edge.ctx);
    }
  });

  it('normalizes a synchronous KV binding failure without leaving a timer', async () => {
    const test = await fixture();
    vi.spyOn(env.CACHE_STATE, 'get').mockImplementation(() => {
      throw new Error('binding unavailable');
    });
    vi.useFakeTimers();
    const load = await readGeneration(test.edge, KEY, test.settings);

    expect(load.kind === 'unavailable' && load.detail).toBe('binding unavailable');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settles the owner if deadline failure logging itself throws', async () => {
    const test = await fixture();
    const kv = holdKv();
    const failure = new Error('logging failed');
    vi.spyOn(console, 'warn').mockImplementation(() => {
      throw failure;
    });
    vi.useFakeTimers();
    const handled = (async () => {
      try {
        return await readGeneration(test.edge, KEY, test.settings);
      } catch (error) {
        return error;
      }
    })();
    try {
      await vi.advanceTimersByTimeAsync(2001);

      await expect(handled).resolves.toBe(failure);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      kv.pending.resolve(null);
      await handled;
    }
  });

  it('serves a fresh held generation through the public entry without KV or a deadline timer', async () => {
    const test = await fixture();
    const current = await record();

    test.edge.runtime.memory.generations.set(
      RECORD_KEY,
      { pack: current.pack, readAt: NOW, bytes: current.bytes.byteLength },
      current.bytes.byteLength,
    );

    const get = vi.spyOn(env.CACHE_STATE, 'get');
    vi.useFakeTimers();
    const value = await serve(test);

    await expect(value.text()).resolves.toBe(new TextDecoder().decode(RECORD_HTML));
    expect(get).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    await waitOnExecutionContext(test.edge.ctx);
  });
});

// Read the actual KV binding through the overload selected for a sampled document request.
function streamReads() {
  const records: {
    get(
      key: string,
      options: { type: 'stream'; cacheTtl?: number },
    ): Promise<ReadableStream<Uint8Array> | null>;
  } = env.CACHE_STATE;
  return vi.spyOn(records, 'get');
}

function documentRead(test: Awaited<ReturnType<typeof fixture>>, edge = test.edge) {
  const read = startRecordRead(edge, KEY, test.settings, undefined);
  read.sample?.routed('selected');
  return read.load;
}

function setInitialRecord(
  kind: string,
  edge: EdgeContext,
  current: Awaited<ReturnType<typeof record>>,
): void {
  if (kind === 'recent kv') edge.runtime.memory.kvAnswered.set(RECORD_KEY, true);
  else if (kind === 'held')
    edge.runtime.memory.generations.set(
      RECORD_KEY,
      { pack: current.pack, readAt: NOW, bytes: current.bytes.byteLength },
      current.bytes.byteLength,
    );
}

function prepareMemberId(
  edge: EdgeContext,
  id: 'derive' | 'known',
  memo: string,
  entryId: string,
): void {
  if (id === 'known') edge.runtime.memory.memberEntries.set(memo, entryId);
}

describe('sampled foreground document record reads', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('times nonempty bytes through EOF on one KV read and serves the checked record', async () => {
    let time = NOW;
    const trace = vi.fn<(timing: DocumentRecordTiming) => void>();
    const test = await fixture(false, { now: () => time, traceDocumentRecord: trace });
    const current = await record();
    const first = new Uint8Array(current.bytes, 0, 1);
    const rest = new Uint8Array(current.bytes, 1);
    const chunks = [new Uint8Array(), first, rest];
    const get = streamReads().mockResolvedValue(
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            time += 5;
            const chunk = chunks.shift();
            if (chunk === undefined) controller.close();
            else controller.enqueue(chunk);
          },
        },
        { highWaterMark: 0 },
      ),
    );
    const value = await serve(test, navigation('/', { headers: { cookie: 'locale=en' } }));

    await expect(value.text()).resolves.toBe(new TextDecoder().decode(RECORD_HTML));
    expect(get).toHaveBeenCalledExactlyOnceWith(RECORD_KEY, { type: 'stream', cacheTtl: 30 });
    expect(trace).toHaveBeenCalledExactlyOnceWith({
      firstByteMs: 10,
      bodyMs: 10,
      kvMs: 20,
      bytes: current.bytes.byteLength,
      outcome: 'bytes',
      abandoned: false,
      source: 'kv',
    });

    await waitOnExecutionContext(test.edge.ctx);
  });

  it.each([
    { id: 'derive', method: 'GET' },
    { id: 'known', method: 'GET' },
    { id: 'known', method: 'HEAD' },
  ] as const)(
    'honors a host-selected $method lookup for a shell-less member ($id ID)',
    async ({ id, method }) => {
      const trace = vi.fn();
      const test = await fixture(false, { traceDocumentRecord: trace });
      const scopeId = KEY.scopeId;
      const route = '/[slug]';
      const pathname = '/member';
      const { entryId } = await deriveEntry(scopeId, { kind: 'app-page', route, pathname });
      const { pack } = await record();
      const bytes = encodeGenerationPack(
        { ...pack.header, entryId, route, pathname },
        pack.html,
        pack.postponed,
      );
      const recordKey = kvGenerationKey(scopeId, entryId);
      await env.CACHE_STATE.put(recordKey, bytes);
      const manifest: ProjectManifest = {
        ...test.manifest,
        dynamicRoutes: [{ sourceRegex: '^/member$', members: { route, kind: 'app-page' } }],
      };
      const get = vi.spyOn(env.CACHE_STATE, 'get');
      prepareMemberId(test.edge, id, memberEntryKey(scopeId, route, pathname), entryId);
      const request = navigation(pathname, { method, headers: { cookie: 'locale=en' } });
      const value = await serve(test, request, manifest);

      await expect(value.text()).resolves.toBe(
        method === 'HEAD' ? '' : new TextDecoder().decode(RECORD_HTML),
      );
      expect(get).toHaveBeenCalledExactlyOnceWith(recordKey, { type: 'stream', cacheTtl: 30 });
      expect(trace).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          bytes: bytes.byteLength,
          outcome: 'bytes',
          source: 'kv',
          abandoned: false,
        }),
      );

      await waitOnExecutionContext(test.edge.ctx);
    },
  );

  it('waits for a shell-less member miss before handing the document to the Function', async () => {
    let time = NOW;
    const trace = vi.fn();
    const fallback = '<p>rendered the missing member</p>';
    const dispatch = vi.fn(() => Promise.resolve(htmlResponse(fallback)));
    const test = await fixture(false, {
      now: () => time,
      traceDocumentRecord: trace,
      dispatchApp: dispatch,
    });
    const manifest: ProjectManifest = {
      ...test.manifest,
      dynamicRoutes: [
        { sourceRegex: '^/missing$', members: { route: '/[slug]', kind: 'app-page' } },
      ],
    };
    const entered = Promise.withResolvers<undefined>();
    const result = Promise.withResolvers<null>();
    const get = streamReads().mockImplementation(() => {
      entered.resolve(undefined);
      return result.promise;
    });
    const response = serve(test, navigation('/missing'), manifest);
    await entered.promise;
    try {
      expect(dispatch).not.toHaveBeenCalled();
      expect(trace).not.toHaveBeenCalled();
    } finally {
      time += 37;
      result.resolve(null);
    }

    await expect((await response).text()).resolves.toBe(fallback);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledExactlyOnceWith({
      firstByteMs: undefined,
      bodyMs: undefined,
      kvMs: 37,
      bytes: 0,
      outcome: 'none',
      source: 'none',
      abandoned: false,
    });

    await waitOnExecutionContext(test.edge.ctx);
  });

  it.each([false, true])(
    'reports the winning copy while KV is pending (extended: %s)',
    async (extended) => {
      const trace = vi.fn();
      const test = await fixture(true, { traceDocumentRecord: trace, now: () => NOW + 2000 });
      const current = await record(3, policyFromBuild({ initialRevalidate: false }));

      test.match.mockResolvedValue(
        new Response(current.bytes, {
          headers: {
            'x-arkor-kept-at': String(extended ? NOW : NOW + 2000),
            'x-arkor-revision': '3',
            ...(extended && { 'x-upwind-record-confirmed-until': String(NOW + 10_000) }),
          },
        }),
      );

      const pending = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
      streamReads().mockReturnValue(pending.promise);
      const read = await documentRead(
        test,
        extended
          ? { ...test.edge, extendedRecordCopies: true, cacheApiRetention: 'extended' }
          : test.edge,
      );

      expect(read.kind === 'generation' && read.source).toBe('cache-api');
      expect(trace).not.toHaveBeenCalled();

      pending.resolve(null);
      await waitOnExecutionContext(test.edge.ctx);

      expect(trace).toHaveBeenCalledExactlyOnceWith({
        firstByteMs: undefined,
        bodyMs: undefined,
        kvMs: 0,
        bytes: 0,
        outcome: 'none',
        abandoned: false,
        source: 'cache-api',
        ...(extended && {
          usedExtendedRetention: true,
          tieredOutcome: 'skipped',
          tieredSkipReason: 'disabled',
        }),
      });
    },
  );

  it.each(['error', 'timeout'] as const)('bounds a partial stream on %s', async (failure) => {
    const trace = vi.fn();
    const test = await fixture(false, { now: () => Date.now(), traceDocumentRecord: trace });
    const stalled = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const cancel = vi.fn();
    let sent = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          if (sent) {
            stalled.resolve(undefined);
            await release.promise;
            if (failure === 'error') controller.error(new Error('stream failed'));
          } else {
            sent = true;
            controller.enqueue(new Uint8Array([1, 2]));
          }
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const get = streamReads().mockResolvedValue(stream);
    vi.useFakeTimers();
    const loading = documentRead(test);
    await stalled.promise;
    await vi.advanceTimersByTimeAsync(47);
    release.resolve(undefined);
    await vi.advanceTimersByTimeAsync(2001);
    const load = await loading;

    expect(load.kind).toBe('unavailable');
    expect(get).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(failure === 'timeout' ? 1 : 0);
    expect(trace).toHaveBeenCalledExactlyOnceWith({
      firstByteMs: 0,
      bodyMs: undefined,
      kvMs: failure === 'timeout' ? 2000 : 47,
      bytes: 2,
      outcome: failure === 'timeout' ? 'timeout' : 'failed',
      abandoned: false,
      source: 'unavailable',
    });
    expect(test.edge.runtime.memory.generations.get(RECORD_KEY)).toBeUndefined();
  });

  it('releases a stream handle that arrives after the read timed out', async () => {
    const trace = vi.fn();
    const test = await fixture(false, { traceDocumentRecord: trace });
    const cancel = vi.fn();
    const pending = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
    streamReads().mockReturnValue(pending.promise);
    vi.useFakeTimers();
    const loading = documentRead(test);
    await vi.advanceTimersByTimeAsync(2001);
    const load = await loading;

    expect(load.kind).toBe('unavailable');
    expect(trace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outcome: 'timeout', bytes: 0, firstByteMs: undefined }),
    );

    pending.resolve(new ReadableStream({ cancel }));
    await vi.advanceTimersByTimeAsync(0);

    expect(cancel).toHaveBeenCalledExactlyOnceWith('delivery record read timed out');
    expect(trace).toHaveBeenCalledTimes(1);
  });

  it('validates the complete streamed body and isolates a throwing trace sink', async () => {
    const trace = vi.fn(() => {
      throw new Error('observer unavailable');
    });
    const test = await fixture(false, { traceDocumentRecord: trace });
    const current = await record();
    const changed = new Uint8Array(current.bytes);
    changed[changed.byteLength - 1] = 0;
    streamReads().mockResolvedValue(new Response(changed).body);
    const load = await documentRead(test);

    expect(load.kind).toBe('unusable');
    expect(trace).toHaveBeenCalledTimes(1);
    expect(test.edge.runtime.memory.generations.get(RECORD_KEY)).toBeUndefined();
  });

  it.each(['background', 'recent kv', 'held', 'validation'] as const)(
    'keeps a %s read on the normal KV path',
    async (kind) => {
      const trace = vi.fn();
      const test = await fixture(true, { traceDocumentRecord: trace });
      const current = await record();
      setInitialRecord(kind, test.edge, current);
      const kv = holdKv();
      kv.pending.resolve(current.bytes);
      const edge = { ...test.edge, validated: kind === 'validation' };
      const settings = { ...test.settings, holdMs: 0 };
      await (kind === 'background'
        ? readGeneration(edge, KEY, settings)
        : documentRead({ ...test, settings }, edge));

      expect(kv.get).toHaveBeenCalledExactlyOnceWith(RECORD_KEY, {
        type: 'arrayBuffer',
        cacheTtl: 30,
      });
      expect(trace).not.toHaveBeenCalled();

      await waitOnExecutionContext(test.edge.ctx);
    },
  );
});
