import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Prerender } from '@stayingupwind/core/bundle';
import { decodeGenerationPack, deriveEntry } from '@stayingupwind/core/cache';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { InvalidatedTags, RequestWrites, withRequestContext } from '../src/cache/context.ts';
import type { CacheHost } from '../src/cache/host.ts';
import { platformRevalidate } from '../src/cache/revalidate.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * `res.revalidate(urlPath)` called for one page by several at a time, against the authority a
 * server keeps its cache by: every call resolves, as each does with `next start`, and none of them
 * to a render that was under way when it was made.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

/** The authority a server keeps its cache by, in as much of it as is used here. */
interface NativeAuthority extends CacheHost {
  readonly close: () => Promise<void>;
}
interface NativeAuthorityModule {
  readonly NativeAuthority: {
    readonly open: (options: {
      readonly directory: string;
      readonly scopeId: string;
      readonly buildId: string;
    }) => Promise<NativeAuthority>;
  };
}
/** Its sources are typed as a program of their own, which this one does not follow them into. */
const AUTHORITY = new URL('../../cache/src/native/authority.ts', import.meta.url).href;

const SCOPE = 'dpl_revalidateTogether000';
const ROUTE = '/posts/[slug]';
const PATH = '/posts/a';
const TAG = 'posts';
const page: NodeHandler = () => Promise.resolve();
const app: AppModule = { entries: { [ROUTE]: () => ({ handler: page }) } };

/** A Pages Router route the build left to its first request. */
function deployment(): Store {
  const prerender: Prerender = {
    id: ROUTE,
    pathname: ROUTE,
    route: ROUTE,
    parentOutputId: ROUTE,
    groupId: 1,
  };
  return {
    manifest: {
      buildId: 'build',
      entrypoints: [{ pathname: ROUTE, kind: 'pages' }],
      config: { basePath: '', i18n: null },
    },
    prerendersByPathname: new Map<string, Prerender>(),
    shellsByRoute: new Map([
      [ROUTE, { pages: new Map(), patterns: [{ pattern: /^\/posts\/[^/]+$/u, prerender }] }],
    ]),
  } as unknown as Store;
}

/** The runtime of an isolate, its cache the authority's. */
function isolateOf(host: NativeAuthority): CacheRuntime {
  const runtime = createCacheRuntime({
    env: {
      ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
      ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
      ARKOR_CACHE_TOKEN: 'test-scope-token',
      NEXT_DEPLOYMENT_ID: SCOPE,
    },
    now: Date.now,
  });
  if (runtime === undefined) throw new Error('the runtime was not configured');
  return { ...runtime, host, log: vi.fn() };
}

/** `res.revalidate(PATH)`, called from a request the isolate answers. */
function revalidate(runtime: CacheRuntime): Promise<void> {
  const context = {
    tables: { app, edge: { entries: {} } },
    runtime,
    request: new Request('https://app.test/api/revalidate'),
    startedAt: Date.now(),
    fetchStarts: new Map<string, number>(),
    waitUntil: () => {
      // What the regeneration hands the runtime is what the call itself waits on.
    },
    run: <T>(work: () => Promise<T>) => work(),
    invalidated: new InvalidatedTags(),
    writes: new RequestWrites(),
  };
  return withRequestContext(context, () => platformRevalidate({ urlPath: PATH }));
}

/** The lease of a render a visitor's request asked for. */
async function visitorsLease(host: NativeAuthority) {
  const lease = await host.startAttempt({
    entry: { kind: 'pages', route: ROUTE, pathname: PATH },
    reason: 'stale',
  });
  if (lease.kind !== 'leased') throw new Error('the lease is another’s');
  return lease;
}

describe('revalidate() called for one page by several at a time', () => {
  let authority: NativeAuthority;
  let directory: string;
  /** What the page says, as its data source stands, and how many renders have read it. */
  const source = { text: 'first', reads: 0 };

  /** A render that takes a while over what it read. */
  async function rendering(): Promise<Response> {
    source.reads += 1;
    const { text } = source;
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    return new Response(`<html>${text}</html>`, {
      headers: {
        'content-type': 'text/html',
        'cache-control': 's-maxage=60',
        'x-next-cache-tags': TAG,
      },
    });
  }

  /** What the cache answers the page with, and how many generations of it there have been. */
  async function kept(): Promise<{ html: string; generations: number }> {
    const { entryId } = await deriveEntry(SCOPE, { kind: 'pages', route: ROUTE, pathname: PATH });
    const record = await vi.waitFor(async () => {
      const bytes = await authority.readRecord(entryId);
      if (bytes === undefined) throw new Error('the page is not kept yet');
      return bytes;
    });
    const decoded = decodeGenerationPack(record);
    if (decoded.kind !== 'ok') throw new Error('the record does not decode');
    return {
      html: new TextDecoder().decode(decoded.pack.html),
      generations: decoded.pack.header.seq,
    };
  }

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-revalidate-together-'));
    const { NativeAuthority } = (await import(AUTHORITY)) as NativeAuthorityModule;
    authority = await NativeAuthority.open({ directory, scopeId: SCOPE, buildId: 'build' });
    Object.assign(source, { text: 'first', reads: 0 });
    vi.mocked(getStore).mockReturnValue(deployment());
    vi.mocked(invokeNodeHandler).mockReset().mockImplementation(rendering);
  });

  afterEach(async () => {
    await authority.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('resolves every call, the later ones to a render begun since they were made', async () => {
    const runtime = isolateOf(authority);
    const first = revalidate(runtime);
    await vi.waitFor(() => {
      expect(source.reads).toBe(1);
    });
    source.text = 'second';

    await Promise.all([first, revalidate(runtime)]);

    await vi.waitFor(async () => {
      await expect(kept()).resolves.toStrictEqual({
        html: '<html>second</html>',
        generations: 2,
      });
    });
  });

  it('shares one more render between the calls that waited, of any isolate', async () => {
    const isolates = [isolateOf(authority), isolateOf(authority), isolateOf(authority)];

    await Promise.all(
      Array.from({ length: 12 }, (_, call) =>
        revalidate(isolates[call % isolates.length] ?? isolateOf(authority)),
      ),
    );

    expect(source.reads).toBe(2);
  });

  it('waits for a render a visitor’s request holds the lease for, and makes its own', async () => {
    const { attemptId, fencingToken } = await visitorsLease(authority);
    const call = revalidate(isolateOf(authority));
    await vi.waitFor(() => {
      expect(getStore).toHaveBeenCalledWith();
    });

    expect(source.reads).toBe(0);

    await authority.fail(attemptId, { fencingToken, outcome: 'skipped' });
    await call;

    expect(source.reads).toBe(1);
  });

  it('renders again where an invalidation overtook what the first render read', async () => {
    vi.mocked(invokeNodeHandler).mockImplementationOnce(async () => {
      const response = await rendering();
      source.text = 'second';
      await authority.invalidate({ tags: [TAG], api: 'updateTag' });
      return response;
    });

    await revalidate(isolateOf(authority));

    expect(source.reads).toBe(2);

    await vi.waitFor(async () => {
      await expect(kept()).resolves.toMatchObject({ html: '<html>second</html>' });
    });
  });
});
