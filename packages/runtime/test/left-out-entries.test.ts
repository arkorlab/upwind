import type { Prerender } from '@stayingupwind/core/bundle';
import { deriveEntry, MAX_TAGS_PER_ENTRY } from '@stayingupwind/core/cache';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { handleRequest } from '../src/handle.ts';
import { type InvokeInput, invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';
import { fakeAuthority } from './authority.ts';

/**
 * A page the build made that the host could not take in (`CacheHost.leftOut`), one with more tags
 * than an entry carries, say. There is no record of it to age or to be invalidated, so the build's
 * page, left to answer as it does while a record is merely late, would answer for good.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

const SCOPE = 'dpl_leftOutEntriesTest0000';
const T0 = 1_800_000_000_000;
const PAGE = '/many';
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
const BUILT = new TextEncoder().encode('built');
const page: NodeHandler = () => Promise.resolve();
const app: AppModule = { entries: { [PAGE]: () => ({ handler: page }) } };
const built: Prerender = {
  id: PAGE,
  pathname: PAGE,
  route: PAGE,
  parentOutputId: PAGE,
  groupId: 1,
  initialRevalidate: 2,
  body: { sha256: 'built', byteLength: BUILT.byteLength, contentType: 'text/html' },
};

function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '', i18n: null },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [{ id: PAGE, kind: 'app-page', pathname: PAGE }],
    },
    pathnames: [PAGE],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map([[PAGE, { pages: new Map([[PAGE, built]]), patterns: [] }]]),
    prerendersById: new Map([[PAGE, built]]),
    prerendersByPathname: new Map([[PAGE, built]]),
    renderedPages: new Set(),
    readBlob: () => BUILT,
    tryReadBlob: () => BUILT,
  } as unknown as Store;
}

/** The runtime over a host with no record of the page, which it says it left out, or does not. */
async function runtimeOf(leftOut: boolean): Promise<CacheRuntime> {
  const runtime = createCacheRuntime({
    env: ENV,
    now: () => T0,
    fetchImpl: fakeAuthority(SCOPE).fetchImpl,
  });
  if (runtime === undefined) {
    throw new Error('the runtime was not configured');
  }
  const { entryId } = await deriveEntry(SCOPE, { kind: 'app-page', route: PAGE, pathname: PAGE });
  if (leftOut) {
    Object.assign(runtime.host, { leftOut: new Set([entryId]) });
  }
  vi.spyOn(runtime, 'log').mockImplementation(vi.fn());
  return runtime;
}

/** Next.js in minimal mode, for a page of `tags` cache tags: its render numbered, and captured. */
function rendering(tags: number) {
  const cacheTags = Array.from({ length: tags }, (_, index) => `tag-${index}`).join(',');
  const renders = { count: 0 };
  return async (input: InvokeInput): Promise<Response> => {
    type CacheEntryCallback = (entry: unknown, meta: { url: string | undefined }) => unknown;

    renders.count += 1;
    const body = `render ${renders.count}`;
    const onCacheEntry = input.requestMeta['onCacheEntry'] as CacheEntryCallback | undefined;
    if (onCacheEntry === undefined) {
      return new Response(body);
    }
    const value = {
      kind: 'APP_PAGE',
      html: { toUnchunkedString: () => body },
      headers: { 'x-next-cache-tags': cacheTags },
      status: 200,
    };
    await onCacheEntry({ value, cacheControl: { revalidate: 2 } }, { url: input.url });
    return new Response(null);
  };
}

async function ask(cache: CacheRuntime): Promise<string> {
  const behind: Promise<unknown>[] = [];
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${PAGE}`),
    waitUntil: (work) => {
      behind.push(work);
    },
    cache,
    clock: T0,
  });
  const text = await response.text();
  await Promise.all(behind);
  return text;
}

describe('a page of the build’s the host left out', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('is rendered for the request, and again for the next where the render cannot be kept', async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(rendering(MAX_TAGS_PER_ENTRY + 1));
    const runtime = await runtimeOf(true);

    await expect(ask(runtime)).resolves.toMatch(/^render \d+$/u);
    await expect(ask(runtime)).resolves.toMatch(/^render \d+$/u);
    expect(vi.mocked(invokeNodeHandler).mock.calls.length).toBeGreaterThan(1);
  });

  it('is kept from its first render on where that can be', async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(rendering(1));
    const runtime = await runtimeOf(true);

    await expect(ask(runtime)).resolves.toBe('render 1');
    await expect(ask(runtime)).resolves.toBe('render 1');
    expect(vi.mocked(invokeNodeHandler)).toHaveBeenCalledTimes(1);
  });

  it('is the build’s where the host does not say so: its record may only be late', async () => {
    vi.mocked(invokeNodeHandler).mockImplementation(rendering(1));

    await expect(ask(await runtimeOf(false))).resolves.toBe('built');
    expect(vi.mocked(invokeNodeHandler)).not.toHaveBeenCalled();
  });
});
