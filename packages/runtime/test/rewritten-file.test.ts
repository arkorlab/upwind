import type { StaticFile } from '@stayingupwind/core/bundle';
import {
  HEADER_RULES_AFTER_HEADER,
  HEADER_RULES_JUDGED_HEADER,
  HEADER_RULES_LEFT_HEADER,
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_ETAG_HEADER,
} from '@stayingupwind/core/paas';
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
function ask(
  method: string,
  bytes: Uint8Array | undefined,
  headers: HeadersInit = {},
): Promise<Response> {
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request('https://app.test/latest?guide=1', { method, headers }),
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

  it.each([
    [{ 'if-match': '"edition"' }, 200, 'pdf'],
    [{ 'if-none-match': '"edition"' }, 304, ''],
    [{ 'if-range': '"edition"', range: 'bytes=1-' }, 206, 'df'],
    [{ 'if-range': '"old"', range: 'bytes=1-' }, 200, 'pdf'],
  ] as const)('uses the ETag the edge middleware set for %o', async (conditions, status, body) => {
    const response = await ask('GET', bytes, {
      [MIDDLEWARE_DONE_HEADER]: '1',
      [MIDDLEWARE_ETAG_HEADER]: '1',
      etag: '"edition"',
      ...conditions,
    });
    expect(response.status).toBe(status);
    expect(response.headers.get('etag')).toBe('"edition"');
    await expect(response.text()).resolves.toBe(body);
  });

  it.each([{ [MIDDLEWARE_DONE_HEADER]: '1' }, { [MIDDLEWARE_ETAG_HEADER]: '1' }])(
    'does not take a request ETag as the response tag with only %o',
    async (marker) => {
      const response = await ask('GET', bytes, {
        ...marker,
        etag: '"edition"',
        'if-match': '"edition"',
      });
      expect(response.status).toBe(412);
      expect(response.headers.get('etag')).toBe(`"${MANUAL.blob.sha256}"`);
    },
  );

  it.each([
    [{ range: 'bytes=3-' }, 416, 'cache-control', 'private, no-store'],
    [{ 'if-match': '"old"' }, 412, 'cache-control', 'private, no-store'],
    [{ range: 'bytes=1-' }, 206, '', 'public, max-age=0, must-revalidate'],
    [{ 'if-match': '*' }, 200, '', 'public, max-age=0, must-revalidate'],
  ] as const)(
    'keeps only a refusal’s cache policy over deferred rules for %o',
    async (conditions, status, later, policy) => {
      const response = await ask('GET', bytes, {
        [MIDDLEWARE_DONE_HEADER]: '1',
        [HEADER_RULES_JUDGED_HEADER]: '1',
        ...conditions,
      });
      expect(response.status).toBe(status);
      expect(response.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
      expect(response.headers.get(HEADER_RULES_AFTER_HEADER)).toBe(later);
      expect(response.headers.get('cache-control')).toBe(policy);
    },
  );

  it.each([
    [{ 'x-edition': 'new' }, 'x-edition,cache-control'],
    [{ 'x-edition': 'new', 'cache-control': 'public, max-age=60' }, 'cache-control,x-edition'],
  ] as const)('preserves the later fields beside the refusal with %o', async (headers, later) => {
    const store = deployment([MANUAL]);
    store.manifest.routing.onMatch = [{ sourceRegex: '^/manual[.]pdf$', headers }];
    vi.mocked(getStore).mockReturnValue(store);
    const response = await ask('GET', bytes, {
      [MIDDLEWARE_DONE_HEADER]: '1',
      [HEADER_RULES_JUDGED_HEADER]: '1',
      range: 'bytes=3-',
    });
    expect(response.status).toBe(416);
    expect(response.headers.get(HEADER_RULES_AFTER_HEADER)).toBe(later);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-edition')).toBe('new');
  });

  it('is not found where the host has no bytes of it', async () => {
    const response = await ask('GET', undefined);

    expect(response.status).toBe(404);
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });
});
