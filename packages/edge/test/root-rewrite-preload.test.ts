import { deriveEntry, kvGenerationKey } from '@stayingupwind/core/cache';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EdgeRuntime } from '../src/edge-runtime.ts';
import { createEdgeMemory, rewriteSeenKey } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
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
const REDIRECT = 'https://site.example/welcome';

async function fixture(
  { path: source, target } = ROOT,
  record = true,
  traceDocumentRecord?: EdgeRuntime['traceDocumentRecord'],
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
  const manifest = {
    ...site.manifest,
    ...(source === '/' ? { rootRewriteHint: target } : { documentRewriteHint: PREFIX }),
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
  function serve(path = source, init: RequestInit = {}) {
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
    memory,
    memo,
    routes: manifest.routes,
  };
}

describe('a declared document rewrite can start a record read beside middleware', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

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
      expect.objectContaining({ usedForDocument: false, source: 'none' }),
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
