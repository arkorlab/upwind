import type { StaticFile } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * A rewrite of `next.config` to a file too large to go with the Function, beside a catch-all page.
 * The Function lists such a file, for the router to find it by its name, and reads its bytes from
 * the host. Not listed, the path went on to the dynamic routes: the catch-all rendered it in the
 * file's place, for any method, or the request was answered 404.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn(() => Promise.resolve(new Response('the catch-all'))) };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

const CATCH_ALL = '/[...slug]';
const MANUAL: StaticFile = {
  pathname: '/manual.pdf',
  blob: { sha256: 'a'.repeat(64), byteLength: 3, contentType: 'application/pdf' },
  immutable: false,
};
const page: NodeHandler = () => Promise.resolve();
const app: AppModule = { entries: { [CATCH_ALL]: () => ({ handler: page }) } };

/** The application, its Function listing the files `listed` and carrying the bytes of none. */
function deployment(listed: readonly StaticFile[]): Store {
  const manifest = {
    buildId: 'build',
    config: { basePath: '', i18n: null },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [
        {
          source: '/latest',
          sourceRegex: '^/latest$',
          destination: '/manual.pdf',
          has: [{ type: 'query', key: 'guide' }],
        },
      ],
      dynamicRoutes: [
        {
          source: CATCH_ALL,
          sourceRegex: '^/(?<nxtPslug>.+?)(?:/)?$',
          destination: `${CATCH_ALL}?nxtPslug=$nxtPslug`,
        },
      ],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: [{ id: CATCH_ALL, kind: 'app-page', pathname: CATCH_ALL }],
    prerenders: [],
    staticFiles: listed,
  };
  return {
    manifest,
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest),
    staticFiles: new Map(listed.map((file) => [file.pathname, file])),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    renderedPages: new Set(),
    tryReadBlob: vi.fn(),
  } as unknown as Store;
}

/** Asks for the file by the rewrite's source, of a host that keeps `bytes` of it. */
function ask(method: string, bytes: Uint8Array | undefined): Promise<Response> {
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request('https://app.test/latest?guide=1', { method }),
    blobs: () => Promise.resolve(bytes),
    waitUntil: () => {
      /* No work is scheduled. */
    },
  });
}

describe('a rewrite to a file the Function does not carry', () => {
  const bytes = new TextEncoder().encode('pdf');

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment([MANUAL]));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is answered with the bytes the host keeps, and by no page', async () => {
    const response = await ask('GET', bytes);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    await expect(response.text()).resolves.toBe('pdf');

    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it('is refused to a method that reads nothing', async () => {
    await expect(ask('POST', bytes)).resolves.toMatchObject({ status: 405 });

    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it('is not found where the host has no bytes of it', async () => {
    const response = await ask('GET', undefined);

    expect(response.status).toBe(404);
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });
});
