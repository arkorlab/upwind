import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  deriveEntry,
  encodeGenerationPack,
  kvGenerationKey,
  policyFromBuild,
} from '@stayingupwind/core/cache';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { recordCopyUrl } from '../src/cache/generation-copy.ts';
import type { EdgeRuntime } from '../src/edge-runtime.ts';
import { createEdgeMemory, rewriteSeenKey } from '../src/memory/caches.ts';
import {
  type DocumentRecordHint,
  type DocumentRecordTarget,
  MAX_PREFETCHED_RECORD_BYTES,
  serveFromPointer,
  startDocumentRecordPrefetch,
} from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { kvShellStrategy } from '../src/strategies/shell-kv.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

const PREFIX = { fromPrefix: '/manual', toPrefix: '/en/manual' };
const ROOT = { path: '/', target: '/guide' };
const NESTED = {
  path: '/manual/getting-started/install',
  target: '/en/manual/getting-started/install',
};
const HINTS = [ROOT, { path: PREFIX.fromPrefix, target: PREFIX.toPrefix }, NESTED];
const SCOPE = 'scope_root_hint';
const CANCELLED_ROUTE = '/cancelled-prediction';
const REDIRECT = 'https://site.example/welcome';

async function fixture(
  { path: source, target } = ROOT,
  record = true,
  traceDocumentRecord?: EdgeRuntime['traceDocumentRecord'],
  documentRewriteHints?: (typeof PREFIX)[],
) {
  const document = pprDocument();
  const site = await seedSite({
    document,
    pathname: target,
    files: { '/guide.txt': 'text guide' },
  });
  const { entryId } = await deriveEntry(SCOPE, {
    kind: 'app-page',
    route: target,
    pathname: target,
  });
  const entry = site.manifest.routes[target]!;
  const prefixHints = documentRewriteHints
    ? { documentRewriteHints }
    : { documentRewriteHint: PREFIX };
  const manifest = {
    ...site.manifest,
    ...(source === '/' ? { rootRewriteHint: target } : prefixHints),
    middleware: { matchers: [{ sourceRegex: '^/.*$' }] },
    cache: { scopeId: SCOPE, keySchemaVersion: 1 as const },
    routes: {
      [target]: {
        ...entry,
        prerenderId: 'guide-document',
        ...(record && {
          cache: { entryId, kind: 'app-page' as const, delivery: 'resume' as const },
        }),
      },
    },
  };
  const middleware = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValue(Response.redirect(REDIRECT, 307));
  const memory = createEdgeMemory(Date.now);
  const runtime = standaloneRuntime(env, {
    memory,
    traceDocumentRecord,
    dispatchApp: (script) =>
      script === 'middleware' ? middleware() : Promise.resolve(htmlResponse(document.suffix)),
  });
  const host = standaloneHost(env);
  const ctx = createExecutionContext();
  function serve(path = source, init: RequestInit = {}, documentRecordHint?: DocumentRecordHint) {
    const request = navigation(path, init);
    return serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        runtime,
        ctx,
        host,
        pointer: {
          ...site.pointer,
          app: { ...site.pointer.app!, middlewareScriptName: 'middleware' },
        },
        documentRecordHint,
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
  }
  const kv: { get(key: string, options: { type: 'arrayBuffer' }): Promise<ArrayBuffer | null> } =
    env.CACHE_STATE;
  const reads = vi.spyOn(kv, 'get').mockResolvedValue(null);
  const shell = vi.spyOn(kvShellStrategy, 'getShell');
  const key = kvGenerationKey(SCOPE, entryId);
  const memo = rewriteSeenKey(site.manifestId, source);
  return {
    serve,
    ctx,
    document,
    reads,
    key,
    shell,
    middleware,
    target: { pathname: target, scopeId: SCOPE, entryId, revision: 1 },
    memory,
    memo,
    routes: manifest.routes,
  };
}

async function packed(
  target: DocumentRecordTarget,
  text = target.revision === 1 ? 'published generation' : `published generation ${target.revision}`,
) {
  const html = new TextEncoder().encode(text);
  return encodeGenerationPack(
    {
      schemaVersion: 1,
      ...target,
      generationId: 'gen_public_page',
      seq: 1,
      source: 'runtime',
      kind: 'app-page',
      route: target.pathname,
      cacheTimestamp: Date.now(),
      producedAt: Date.now(),
      policy: policyFromBuild({ initialRevalidate: false }),
      status: 200,
      headers: {},
      tags: [],
      htmlSha256: await sha256Hex(html),
      htmlLength: html.byteLength,
      postponedSha256: null,
      postponedLength: 0,
      artifacts: [],
    },
    html,
    undefined,
  );
}

function hostHint(target: DocumentRecordTarget, body: ArrayBuffer | null) {
  const candidate = startDocumentRecordPrefetch(
    {
      get: vi.fn(() => Promise.resolve(body === null ? null : new Response(body).body)),
    } as unknown as KVNamespace,
    target,
    new AbortController().signal,
  );
  return { candidate, verified: vi.fn() };
}

async function seedLocalCopy(
  target: DocumentRecordTarget,
  revision = target.revision,
  text?: string,
) {
  const names = standaloneHost(env).names;
  const cache = await caches.open(names.recordCache);
  const url = recordCopyUrl(names.cacheKeyHost, kvGenerationKey(target.scopeId, target.entryId));
  const bytes = await packed({ ...target, revision }, text);
  const keptAt = String(Date.now());
  await cache.put(
    url,
    new Response(new Uint8Array(bytes), {
      headers: {
        'cache-control': 'public, max-age=300',
        'content-length': String(bytes.byteLength),
        'x-arkor-kept-at': keptAt,
        'x-arkor-revision': String(revision),
      },
    }),
  );
  return { cache, url, bytes };
}

async function rejectedHint(target: DocumentRecordTarget, reason: string) {
  if (reason === 'absent') return hostHint(target, null);
  if (reason === 'oversize')
    return hostHint(target, new ArrayBuffer(MAX_PREFETCHED_RECORD_BYTES + 1));
  const bytes = await packed({
    ...target,
    pathname: reason === 'wrong path' ? '/other' : target.pathname,
  });
  if (reason === 'digest') bytes[bytes.byteLength - 1] = 0;
  return hostHint(
    reason === 'old' ? { ...target, revision: 2 } : target,
    new Uint8Array(bytes).buffer,
  );
}

describe('a declared document rewrite can start a record read beside middleware', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([true, false])(
    'selects the longest prefix regardless of order (reverse=%s)',
    async (reverse) => {
      const specific = { fromPrefix: '/manual/getting-started', toPrefix: '/intro' };
      const hints = reverse ? [specific, PREFIX] : [PREFIX, specific];
      const test = await fixture(
        { path: NESTED.path, target: '/intro/install' },
        true,
        undefined,
        hints,
      );
      const decision = Promise.withResolvers<Response>();

      test.middleware.mockReturnValue(decision.promise);

      const serving = test.serve();
      try {
        await vi.waitFor(() => {
          expect(test.reads).toHaveBeenCalledWith(test.key, expect.anything());
        });
      } finally {
        decision.resolve(Response.redirect(REDIRECT, 307));
      }
      const response = await serving;

      expect(response.status).toBe(307);
      expect(test.reads).toHaveBeenCalledTimes(1);
      expect(test.shell).not.toHaveBeenCalled();

      await waitOnExecutionContext(test.ctx);
    },
  );

  it('uses one bounded KV read only after middleware confirms the previously served public route', async () => {
    const test = await fixture(ROOT);
    const bytes = await packed(test.target);
    const hint = hostHint(test.target, new Uint8Array(bytes).buffer);
    await hint.candidate.settled;
    const decision = Promise.withResolvers<Response>();

    test.middleware.mockReturnValue(decision.promise);

    const serving = test.serve(ROOT.path, {}, hint);
    await vi.waitFor(() => {
      expect(test.middleware).toHaveBeenCalledTimes(1);
    });

    expect(test.memory.kvAnswered.get(test.key)).toBeUndefined();
    expect(test.memory.generations.get(test.key)).toBeUndefined();
    expect(hint.candidate.used).toBe(false);

    decision.resolve(new Response(null, { headers: { 'x-middleware-rewrite': ROOT.target } }));
    const response = await serving;

    await expect(response.text()).resolves.toBe('published generation');
    expect(test.reads).not.toHaveBeenCalled();
    expect(hint.verified).toHaveBeenCalledExactlyOnceWith(test.target, bytes.byteLength);
    expect(hint.candidate.used).toBe(true);

    await waitOnExecutionContext(test.ctx);
  });

  it('does not adopt bytes when middleware redirects the navigation', async () => {
    const test = await fixture(ROOT);
    const bytes = await packed(test.target);
    const hint = hostHint(test.target, new Uint8Array(bytes).buffer);
    const local = await seedLocalCopy(test.target);
    await hint.candidate.settled;
    const response = await test.serve(ROOT.path, {}, hint);

    expect(response.status).toBe(307);

    await waitOnExecutionContext(test.ctx);

    expect(test.reads).not.toHaveBeenCalled();
    expect(hint.candidate.used).toBe(false);
    expect(hint.verified).not.toHaveBeenCalled();
    expect(test.memory.kvAnswered.get(test.key)).toBeUndefined();
    expect(test.memory.generations.get(test.key)).toBeUndefined();

    const copy = await local.cache.match(local.url);

    await expect(copy?.arrayBuffer()).resolves.toStrictEqual(new Uint8Array(local.bytes).buffer);
  });

  it('races the local copy while preserving the admitted KV read after the response', async () => {
    const test = await fixture(ROOT);
    const { bytes } = await seedLocalCopy(test.target);
    const delayed = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
    const candidate = startDocumentRecordPrefetch(
      { get: () => delayed.promise } as unknown as KVNamespace,
      test.target,
      new AbortController().signal,
    );
    const hint = { candidate, verified: vi.fn() };

    test.middleware.mockResolvedValue(
      new Response(null, { headers: { 'x-middleware-rewrite': ROOT.target } }),
    );

    try {
      const response = await test.serve(ROOT.path, {}, hint);

      await expect(response.text()).resolves.toBe('published generation');
      expect(candidate.claimed).toBe(true);
      expect(candidate.used).toBe(false);
      expect(test.reads).not.toHaveBeenCalled();
    } finally {
      delayed.resolve(new Response(new Uint8Array(bytes)).body);
    }

    await waitOnExecutionContext(test.ctx);

    expect(candidate.used).toBe(true);
    expect(test.reads).not.toHaveBeenCalled();
  });

  it('serves a newer oversized regional copy while the previously small KV record is lagging', async () => {
    const test = await fixture(ROOT);
    const largePage = 'x'.repeat(300 * 1024);
    const newer = await seedLocalCopy(test.target, 2, largePage);
    const older = await packed(test.target);
    const delayed = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
    const candidate = startDocumentRecordPrefetch(
      { get: () => delayed.promise } as unknown as KVNamespace,
      test.target,
      new AbortController().signal,
    );
    const hint = { candidate, verified: vi.fn() };
    const middleware = Promise.withResolvers<Response>();

    test.middleware.mockReturnValue(middleware.promise);

    const serving = test.serve(ROOT.path, {}, hint);

    try {
      await vi.waitFor(() => {
        expect(test.middleware).toHaveBeenCalledTimes(1);
      });

      expect(test.memory.generations.get(test.key)).toBeUndefined();

      middleware.resolve(new Response(null, { headers: { 'x-middleware-rewrite': ROOT.target } }));
      const response = await serving;

      await expect(response.text()).resolves.toBe(largePage);
      expect(candidate.used).toBe(false);
    } finally {
      middleware.resolve(Response.redirect(REDIRECT, 307));
      delayed.resolve(new Response(new Uint8Array(older)).body);
    }

    await waitOnExecutionContext(test.ctx);

    expect(candidate.used).toBe(true);
    expect(test.memory.generations.get(test.key)?.pack.header.revision).toBe(2);
    expect(test.reads).not.toHaveBeenCalled();

    const retained = await newer.cache.match(newer.url);

    expect(retained?.headers.get('x-arkor-revision')).toBe('2');
  });

  it('drops local bytes older than the previously observed revision', async () => {
    const test = await fixture(ROOT);
    const target = { ...test.target, revision: 2 };
    await seedLocalCopy(target, 1);
    const delayed = Promise.withResolvers<ReadableStream<Uint8Array> | null>();
    const candidate = startDocumentRecordPrefetch(
      { get: () => delayed.promise } as unknown as KVNamespace,
      target,
      new AbortController().signal,
    );
    const hint = { candidate, verified: vi.fn() };
    const bytes = await packed(target);

    test.middleware.mockResolvedValue(
      new Response(null, { headers: { 'x-middleware-rewrite': ROOT.target } }),
    );

    const serving = test.serve(ROOT.path, {}, hint);
    try {
      await vi.waitFor(() => {
        expect(candidate.claimed).toBe(true);
      });
    } finally {
      delayed.resolve(new Response(new Uint8Array(bytes)).body);
    }
    const response = await serving;

    await expect(response.text()).resolves.toBe('published generation 2');
    expect(candidate.used).toBe(true);
    expect(test.reads).not.toHaveBeenCalled();

    await waitOnExecutionContext(test.ctx);
  });

  it.each([
    {
      path: ROOT.path,
      responseHeaders: {
        'x-middleware-rewrite': CANCELLED_ROUTE,
        'set-cookie': 'locale=en; Path=/',
      },
    },
    {
      path: ROOT.path,
      responseHeaders: { 'x-middleware-rewrite': `${CANCELLED_ROUTE}?source=middleware` },
    },
    {
      path: `${ROOT.path}?source=original`,
      responseHeaders: { 'x-middleware-rewrite': CANCELLED_ROUTE },
    },
  ] satisfies { path: string; responseHeaders: Record<string, string> }[])(
    'releases a refused hint before the fallback response for $path with $responseHeaders',
    async ({ path, responseHeaders }) => {
      const test = await fixture({ path: ROOT.path, target: CANCELLED_ROUTE });
      const cancelled = vi.fn();
      const stream = new ReadableStream<Uint8Array>({ cancel: cancelled });
      const candidate = startDocumentRecordPrefetch(
        { get: () => Promise.resolve(stream) } as unknown as KVNamespace,
        test.target,
        new AbortController().signal,
      );
      const hint = { candidate, verified: vi.fn() };
      const canonical = Promise.withResolvers<ArrayBuffer | null>();

      test.reads.mockReturnValue(canonical.promise);

      test.middleware.mockResolvedValue(new Response(null, { headers: responseHeaders }));

      const serving = test.serve(path, {}, hint);
      try {
        await vi.waitFor(() => {
          expect(test.reads).toHaveBeenCalledTimes(1);
        });

        expect(cancelled).toHaveBeenCalledTimes(1);
        expect(candidate.claimed).toBe(false);
        expect(hint.verified).not.toHaveBeenCalled();
      } finally {
        canonical.resolve(null);
      }
      const response = await serving;

      await expect(response.text()).resolves.toBe(
        test.document.shellText + test.document.suffixText,
      );

      await waitOnExecutionContext(test.ctx);
    },
  );

  it.each(['absent', 'oversize', 'old', 'wrong path', 'digest'] as const)(
    'lets the regular lookup answer a %s candidate',
    async (reason) => {
      const test = await fixture(ROOT);
      const hint = await rejectedHint(test.target, reason);
      await hint.candidate.settled;

      test.middleware.mockResolvedValue(
        new Response(null, { headers: { 'x-middleware-rewrite': ROOT.target } }),
      );

      const response = await test.serve(ROOT.path, {}, hint);

      await expect(response.text()).resolves.toBe(
        test.document.shellText + test.document.suffixText,
      );
      expect(hint.candidate.used).toBe(false);
      expect(test.reads).toHaveBeenCalledTimes(1);

      await waitOnExecutionContext(test.ctx);
    },
  );

  it('marks a completed prediction abandoned when middleware later redirects', async () => {
    const trace = vi.fn();
    const test = await fixture(NESTED, true, trace);
    const decision = Promise.withResolvers<Response>();

    test.middleware.mockReturnValue(decision.promise);

    const request = test.serve();
    try {
      await vi.waitFor(() => {
        expect(test.reads).toHaveBeenCalledWith(test.key, { type: 'stream', cacheTtl: 30 });
      });

      expect(trace).not.toHaveBeenCalled();
    } finally {
      decision.resolve(Response.redirect(REDIRECT, 307));
    }
    const response = await request;
    await waitOnExecutionContext(test.ctx);

    expect(response.status).toBe(307);
    expect(trace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ abandoned: true, source: 'none' }),
    );
  });

  it.each([...HINTS, { path: '/manual/caf%C3%A9', target: '/en/manual/café' }])(
    'reuses the record lookup when middleware rewrites $path to $target',
    async (hint) => {
      const test = await fixture(hint);
      const written = new URL(hint.target, REDIRECT).pathname;
      const decision = Promise.withResolvers<Response>();

      test.middleware.mockReturnValue(decision.promise);

      const request = test.serve();
      try {
        await vi.waitFor(() => {
          expect(test.reads).toHaveBeenCalledWith(test.key, expect.anything());
        });

        expect(test.shell).not.toHaveBeenCalled();
      } finally {
        decision.resolve(new Response(null, { headers: { 'x-middleware-rewrite': written } }));
      }
      const response = await request;

      await expect(response.text()).resolves.toBe(
        test.document.shellText + test.document.suffixText,
      );
      expect(test.reads).toHaveBeenCalledTimes(1);
      expect(test.middleware).toHaveBeenCalledTimes(1);
      expect(test.memory.rewritesSeen.get(test.memo)).toMatchObject({
        kind: 'served',
        route: hint.target,
        pathname: written,
      });

      await waitOnExecutionContext(test.ctx);
    },
  );

  it.each(HINTS)(
    'returns redirects for $path during a pending read and tries the hint once',
    async (hint) => {
      const test = await fixture(hint);
      const pending = Promise.withResolvers<ArrayBuffer | null>();

      test.reads.mockReturnValue(pending.promise);

      test.middleware.mockResolvedValue(
        new Response(null, {
          status: 307,
          headers: { location: REDIRECT, 'set-cookie': 'locale=ja; Path=/' },
        }),
      );

      try {
        const responses = await Promise.all([test.serve(), test.serve()]);

        expect(
          responses.map((response) => [response.status, response.headers.get('location')]),
        ).toStrictEqual([
          [307, REDIRECT],
          [307, REDIRECT],
        ]);
        expect(responses[0].headers.get('set-cookie')).toContain('locale=ja');
        expect(test.reads).toHaveBeenCalledTimes(1);
        expect(test.shell).not.toHaveBeenCalled();
        expect(test.memory.rewritesSeen.get(test.memo)).toStrictEqual({ kind: 'hint-attempted' });
      } finally {
        pending.resolve(null);
        await waitOnExecutionContext(test.ctx);
      }
    },
  );

  it.each(HINTS)(
    'serves the file middleware selects in place of $target and remembers it',
    async (hint) => {
      const test = await fixture(hint);

      test.middleware.mockResolvedValue(
        new Response(null, {
          headers: {
            'x-middleware-rewrite': '/guide.txt',
            'set-cookie': 'language=manual; Path=/',
          },
        }),
      );

      const response = await test.serve();

      await expect(response.text()).resolves.toBe('text guide');
      expect(response.headers.get('set-cookie')).toContain('language=manual');
      expect(test.reads).toHaveBeenCalledTimes(1);
      expect(test.shell).not.toHaveBeenCalled();
      expect(test.memory.rewritesSeen.get(test.memo)).toStrictEqual({ kind: 'unserved' });

      await waitOnExecutionContext(test.ctx);
    },
  );

  it.each([
    { path: '/', init: { method: 'HEAD' } },
    { path: '/', init: { headers: { 'sec-purpose': 'prefetch;prerender' } } },
    { path: '/', init: { headers: { purpose: 'prefetch' } } },
    { path: '/', init: { headers: { 'x-moz': 'prefetch' } } },
    { path: '/other', init: {} },
  ] satisfies { path: string; init: RequestInit }[])(
    'leaves the hint for a root navigation after $path $init',
    async ({ path, init }) => {
      const test = await fixture();

      await test.serve(path, init);

      expect(test.reads).not.toHaveBeenCalled();
      expect(test.memory.rewritesSeen.get(test.memo)).toBeUndefined();

      await test.serve();

      expect(test.reads).toHaveBeenCalledTimes(1);

      await waitOnExecutionContext(test.ctx);
    },
  );

  it.each([
    { headers: { cookie: 'locale=ja' } },
    { headers: { authorization: 'Bearer token' } },
    { headers: { 'proxy-authorization': 'Basic secret' } },
    { headers: { rsc: '1' } },
    { headers: { purpose: 'prefetch' } },
    { method: 'HEAD' },
  ] satisfies RequestInit[])(
    'leaves the prefix hint unclaimed for $headers $method',
    async (init) => {
      const test = await fixture(NESTED);

      await test.serve(NESTED.path, init);

      expect(test.reads).not.toHaveBeenCalled();
      expect(test.memory.rewritesSeen.get(test.memo)).toBeUndefined();

      await waitOnExecutionContext(test.ctx);
    },
  );

  it.each([
    { path: '/manuals', target: '/en/manuals' },
    { path: '/manual/section', target: '/en/manual/[section]' },
    { path: '/manual/[section]', target: '/en/manual/[section]' },
    { path: '/manual/a%2Fb', target: '/en/manual/a%2Fb' },
  ])('skips a prefix guess from $path to $target', async (hint) => {
    const test = await fixture(hint);

    await test.serve();

    expect(test.reads).not.toHaveBeenCalled();
    expect(test.memory.rewritesSeen.get(test.memo)).toBeUndefined();

    await waitOnExecutionContext(test.ctx);
  });

  it('leaves a miskeyed concrete route out of the prefix hint', async () => {
    const target = '/en/manual/café';
    const test = await fixture({ path: '/manual/caf%C3%A9', target });

    test.routes[target] = { ...test.routes[target]!, pathname: '/en/manual/other' };

    await test.serve();

    expect(test.reads).not.toHaveBeenCalled();
    expect(test.memory.rewritesSeen.get(test.memo)).toBeUndefined();

    await waitOnExecutionContext(test.ctx);
  });

  it('prefers a previously observed destination for the same source path', async () => {
    const test = await fixture(NESTED);
    const pathname = '/ja/manual/getting-started/install';
    const entry = test.routes[NESTED.target]!;
    const { entryId } = await deriveEntry(SCOPE, { kind: 'app-page', route: pathname, pathname });

    test.routes[pathname] = { ...entry, pathname, cache: { ...entry.cache!, entryId } };

    test.memory.rewritesSeen.set(test.memo, { kind: 'served', route: pathname, pathname });

    await test.serve();

    expect(test.reads).toHaveBeenCalledExactlyOnceWith(
      kvGenerationKey(SCOPE, entryId),
      expect.anything(),
    );
    expect(test.shell).not.toHaveBeenCalled();

    await waitOnExecutionContext(test.ctx);
  });

  it('falls back to the confirmed page when a guessed record cannot be read', async () => {
    const test = await fixture(NESTED);

    test.reads.mockRejectedValue(new Error('KV unavailable'));

    test.middleware.mockResolvedValue(
      new Response(null, { headers: { 'x-middleware-rewrite': NESTED.target } }),
    );

    const response = await test.serve();

    await expect(response.text()).resolves.toBe(test.document.shellText + test.document.suffixText);
    expect(test.reads).toHaveBeenCalledTimes(1);

    await waitOnExecutionContext(test.ctx);
  });

  it('starts no shell read for a target without a generation entry', async () => {
    const test = await fixture(ROOT, false);

    await test.serve();

    expect(test.memory.rewritesSeen.get(test.memo)).toBeUndefined();
    expect(test.reads).not.toHaveBeenCalled();
    expect(test.shell).not.toHaveBeenCalled();

    await waitOnExecutionContext(test.ctx);
  });
});
