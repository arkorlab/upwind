import type { Prerender } from '@stayingupwind/core/bundle';
import { policyFromCacheControl } from '@stayingupwind/core/cache';
import { SCOPE_REVISION_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';
import { type FakeAuthority, fakeAuthority } from './authority.ts';

/**
 * A page the build made whole, revalidated since and regenerated, asked for where the Function's
 * read of its record comes later than a document waits for one (`RECORD_DEADLINE_MS`), through the
 * real handlers: the document, the payload a client's router prefetches, and one segment of it.
 *
 * The build's output is what answers a record that came late. Where something in the deployment has
 * been invalidated since it went up, that output may be the one the invalidation replaced — the
 * page before its revalidation, or a whole payload of a page its regeneration made partial, which a
 * client's router takes for the page's own and prefetches nothing more of. There the read still in
 * flight is waited for, for a second in all, and a record that has not come by then is a render
 * of the request; a deployment nothing was invalidated in is answered from the build at once, as it
 * was.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

const SCOPE = 'dpl_lateRecordAfterInvalidation';
const T0 = 1_800_000_000_000;
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
const PAGE = '/static';
const ENTRY = { kind: 'app-page', route: PAGE, pathname: PAGE } as const;
/** Long enough ago that no request is held for it as it comes in (`catchUpWithScope`). */
const LONG_AGO = 1_000_000_000_000;
const INVALIDATED = { [SCOPE_REVISION_HEADER]: `3;${String(LONG_AGO)}` };
const NEVER_INVALIDATED = { [SCOPE_REVISION_HEADER]: '0;-' };
/** Past the 200 ms a document waits for its record, and within the second it waits after one. */
const LATE_MS = 400;
/** Past that second, by far. */
const LATER_MS = 1500;
/** What the longer wait comes to at the most, with room for a slow machine around it. */
const WITHIN_MS = 1800;
const BUILT_PAGE = '<html><body>Build-time content</body></html>';
const BUILT_PAYLOAD = '0:["Build-time content"]';
const REGENERATED_PAGE = '<html><body>Caller: none</body></html>';
const REGENERATED_PAYLOAD = '0:["Static shell, the request left out"]';
const REGENERATED_TREE = '0:{"tree":{"partial":true}}';
const RENDERED = 'rendered for the request';
const encoder = new TextEncoder();
const blobs = new Map([
  ['built-page', encoder.encode(BUILT_PAGE)],
  ['built-payload', encoder.encode(BUILT_PAYLOAD)],
]);
const RSC = {
  header: 'rsc',
  varyHeader: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch',
  prefetchHeader: 'next-router-prefetch',
  prefetchSegmentHeader: 'next-router-segment-prefetch',
  prefetchSegmentSuffix: '.segment.rsc',
  prefetchSegmentDirSuffix: '.segments',
};

function prerender(pathname: string, fields: Partial<Prerender>): Prerender {
  return { id: pathname, pathname, route: PAGE, parentOutputId: PAGE, groupId: 1, ...fields };
}

/** A page the build made whole: its document, and its payload beside it, nothing postponed. */
function deployment(): Store {
  const shell = prerender(PAGE, {
    body: { sha256: 'built-page', byteLength: BUILT_PAGE.length, contentType: 'text/html' },
    initialHeaders: { 'content-type': 'text/html; charset=utf-8' },
  });
  const payload = prerender(`${PAGE}.rsc`, {
    body: {
      sha256: 'built-payload',
      byteLength: BUILT_PAYLOAD.length,
      contentType: 'text/x-component',
    },
  });
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '', cacheComponents: true },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
        rsc: RSC,
      },
      entrypoints: [{ id: PAGE, kind: 'app-page', pathname: PAGE }],
    },
    pathnames: [PAGE],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map([[PAGE, { pages: new Map([[PAGE, shell]]), patterns: [] }]]),
    prerendersById: new Map([
      [PAGE, shell],
      [payload.id, payload],
    ]),
    prerendersByPathname: new Map([
      [PAGE, shell],
      [payload.pathname, payload],
    ]),
    readBlob: (sha256: string) => blobs.get(sha256),
    tryReadBlob: (sha256: string) => blobs.get(sha256),
  } as unknown as Store;
}

const page: NodeHandler = () => Promise.resolve();
const app: AppModule = { entries: { [PAGE]: () => ({ handler: page }) } };

/** How the gateway answers a read of the record: after a while, never, or with a failure. */
type RecordAnswer = 'failure' | 'never' | { readonly afterMs: number };

interface Deployment {
  readonly runtime: CacheRuntime;
  readonly authority: FakeAuthority;
  /** Whether the gateway has answered a read of the record yet. */
  readonly answered: () => boolean;
}

/**
 * The deployment after its page was revalidated and regenerated: the record names the generation
 * the regeneration made, stored with its payload and its route tree, and is read as `answer` says.
 */
async function regenerated(answer: RecordAnswer): Promise<Deployment> {
  const authority = fakeAuthority(SCOPE);
  await authority.record(
    ENTRY,
    {
      cacheTimestamp: T0 - 1000,
      policy: policyFromCacheControl({ revalidate: 900, expire: 31_536_000 }),
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      tags: [],
      stored: new Map([
        ['rsc', encoder.encode(REGENERATED_PAYLOAD)],
        ['segment:/_tree', encoder.encode(REGENERATED_TREE)],
      ]),
    },
    encoder.encode(REGENERATED_PAGE),
    'runtime',
  );
  let answered = false;
  const fetchImpl = async (request: Request): Promise<Response> => {
    if (!new URL(request.url).pathname.endsWith('/record')) {
      return authority.fetchImpl(request);
    }
    if (answer === 'never') {
      // Until the read is called off, which this suite never waits for.
      return new Promise<Response>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => {
          reject(new Error('called off'));
        });
      });
    }
    if (answer === 'failure') {
      answered = true;
      return Response.json(
        { ok: false, error: { code: 'unavailable', message: 'the gateway failed' } },
        { status: 503 },
      );
    }
    await new Promise((resolve) => {
      setTimeout(resolve, answer.afterMs);
    });
    answered = true;
    return authority.fetchImpl(request);
  };
  const runtime = createCacheRuntime({ env: ENV, now: () => T0, fetchImpl });
  if (runtime === undefined) {
    throw new Error('the runtime was not configured');
  }
  return { runtime, authority, answered: () => answered };
}

async function ask(
  deployed: Deployment,
  headers: Record<string, string>,
): Promise<{ readonly response: Response; readonly tookMs: number; readonly answered: boolean }> {
  const began = performance.now();
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${PAGE}`, { headers }),
    waitUntil: () => {
      // What is left behind the answer is the read's own, and nothing here waits on it.
    },
    cache: deployed.runtime,
    clock: T0,
  });
  return { response, tookMs: performance.now() - began, answered: deployed.answered() };
}

/** A render of the request, a new one each time it is asked for. */
function rendered(): Promise<Response> {
  return Promise.resolve(new Response(RENDERED));
}

const DOCUMENT = { accept: 'text/html' };
const PREFETCH = { rsc: '1', 'next-router-prefetch': '1' };
const TREE = { ...PREFETCH, 'next-router-segment-prefetch': '/_tree' };

describe('a record that came late, where something in the deployment has been invalidated', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
    vi.mocked(invokeNodeHandler).mockImplementation(rendered);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it.each([
    ['document', DOCUMENT, REGENERATED_PAGE],
    ['prefetched payload', PREFETCH, REGENERATED_PAYLOAD],
    ['prefetched route tree', TREE, REGENERATED_TREE],
  ] as const)(
    "is waited for, and the regenerated %s answers rather than the build's",
    async (_what, headers, expected) => {
      const deployed = await regenerated({ afterMs: LATE_MS });

      const { response, tookMs } = await ask(deployed, { ...INVALIDATED, ...headers });

      await expect(response.text()).resolves.toBe(expected);
      expect(response.headers.get('x-nextjs-cache')).not.toBe('MISS');
      expect(tookMs).toBeGreaterThanOrEqual(LATE_MS - 50);
      expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
    },
  );

  it('is waited for where only this isolate knows of the invalidation', async () => {
    const deployed = await regenerated({ afterMs: LATE_MS });
    // This isolate revalidated the path itself; the request says nothing of its scope.
    deployed.runtime.tags.applyLocal(['_N_T_/static'], { staleAt: T0 - 500, hardExpireAt: null });

    const { response } = await ask(deployed, DOCUMENT);

    await expect(response.text()).resolves.toBe(REGENERATED_PAGE);
  });

  it.each([
    ['never answers', 'never'],
    ['fails', 'failure'],
  ] as const)(
    "is a render at a miss, not the build's output, where the gateway %s",
    async (_how, answer) => {
      const deployed = await regenerated(answer);

      for (const headers of [DOCUMENT, PREFETCH]) {
        const { response, tookMs } = await ask(deployed, { ...INVALIDATED, ...headers });

        await expect(response.text()).resolves.toBe(RENDERED);
        expect(response.headers.get('x-nextjs-cache')).toBe('MISS');
        expect(tookMs).toBeLessThan(WITHIN_MS);
      }

      expect(vi.mocked(invokeNodeHandler)).toHaveBeenCalledTimes(2);
    },
  );

  it('waits a second in all for a read later still, then renders', async () => {
    const deployed = await regenerated({ afterMs: LATER_MS });

    const { response, tookMs, answered } = await ask(deployed, { ...INVALIDATED, ...DOCUMENT });

    await expect(response.text()).resolves.toBe(RENDERED);
    expect(answered).toBe(false);
    expect(tookMs).toBeGreaterThanOrEqual(900);
    expect(tookMs).toBeLessThan(WITHIN_MS);
  });
});

describe('a record that came late, in a deployment nothing was invalidated in', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it.each([
    ['says so', NEVER_INVALIDATED],
    ['says nothing of its scope', {}],
  ] as const)(
    'is answered from the build at once, as before, where the request %s',
    async (_how, scope) => {
      const deployed = await regenerated({ afterMs: LATER_MS });

      for (const [headers, expected] of [
        [DOCUMENT, BUILT_PAGE],
        [PREFETCH, BUILT_PAYLOAD],
      ] as const) {
        const { response, answered } = await ask(deployed, { ...scope, ...headers });

        await expect(response.text()).resolves.toBe(expected);
        expect(response.headers.get('x-nextjs-cache')).toBe('HIT');
        // Answered before the read was: nothing waited on it past the deadline it always had.
        expect(answered).toBe(false);
      }

      expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
    },
  );
});

describe('a record that came in time', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is answered as it was, with nothing more asked, invalidated or not', async () => {
    const calls: string[][] = [];
    for (const scope of [INVALIDATED, NEVER_INVALIDATED]) {
      const deployed = await regenerated({ afterMs: 0 });

      const { response } = await ask(deployed, { ...scope, ...DOCUMENT });

      await expect(response.text()).resolves.toBe(REGENERATED_PAGE);

      calls.push(deployed.authority.calls);
    }

    expect(calls[0]).toStrictEqual(calls[1]);
  });
});
