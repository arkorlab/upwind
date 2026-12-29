import { afterEach, describe, expect, it, vi } from 'vitest';

import entry from '../src/function.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A delivery to the workflow Function: a host posts one without knowing where the build keeps the
 * Workflow SDK's flow route, and the Function takes it at that route.
 */

vi.mock(import('../src/handle.ts'), () => ({ handleRequest: vi.fn() }));
vi.mock(import('../src/store.ts'), () => ({ getStore: vi.fn() }));
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: vi.fn(),
    changesSomething: (method: string) => method !== 'GET' && method !== 'HEAD',
  };
});
// What the Function entry is bundled beside, which a suite of it does without (`capture-invoke`).
vi.mock(import('../src/environment.ts'), () => ({}));
vi.mock(import('../src/cache/install.ts'), () => ({}));
vi.mock(import('arkor:wasm'), () => ({}));
vi.mock(import('arkor:app'), () => ({ default: { entries: {} } }));
vi.mock(import('arkor:edge'), () => ({ default: { entries: {} } }));
vi.mock(import('arkor:cache-host'), () => {
  const none = vi.fn();
  return { createCacheHost: none, createBundleBlobReader: none };
});

const ROUTE = '/docs/dashboard/.well-known/workflow/v1/flow';

/** What a Function of this kind, whose first route is `ROUTE`, is asked of a request posted to it. */
async function asked(kind: string, url: string): Promise<Request | undefined> {
  vi.stubGlobal('__ARKOR_FUNCTION_KIND__', kind);
  vi.mocked(getStore).mockReturnValue({
    manifest: { entrypoints: [{ pathname: ROUTE }] },
  } as unknown as Store);
  vi.mocked(handleRequest).mockResolvedValue(new Response());
  const request = new Request(url, {
    method: 'POST',
    headers: { 'x-workflow-message-id': 'msg_1' },
    body: '{"runId":"wrun_1"}',
  });
  await entry.fetch(request, undefined, {
    waitUntil: () => {
      // The delivery is answered while the suite waits for it.
    },
  });
  return vi.mocked(handleRequest).mock.lastCall?.[0].request;
}

describe('a delivery to the workflow Function', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is asked of its one route, wherever it was posted, as it was sent', async () => {
    const request = await asked('workflow', 'https://site.example/?__health');

    expect(request?.url).toBe(`https://site.example${ROUTE}?__health`);
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('x-workflow-message-id')).toBe('msg_1');
    await expect(request?.text()).resolves.toBe('{"runId":"wrun_1"}');
  });

  it.each([
    ['of a host that posts to that route', 'workflow', `https://site.example${ROUTE}`],
    ['of a visitor’s, to an app Function', 'app', 'https://site.example/pricing'],
  ])('is no change to a request %s', async (_whose, kind, url) => {
    const request = await asked(kind, url);

    expect(request?.url).toBe(url);
  });
});
