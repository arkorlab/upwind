import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A request for the page an application answers a miss or a failure with, by its own path or by a
 * rewrite that leads to it. `next start` answers it with the status the page stands for
 * (`renderToResponseWithComponentsImpl`), and `/_error` as a path nothing is at; the page's handler,
 * which is all an adapter is given, renders it under a 200.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// The render's own answer is the test's to choose.
vi.mock(import('../src/node-bridge.ts'), () => {
  const render = vi.fn(() => Promise.resolve(new Response('rendered')));
  return { invokeNodeHandler: render };
});

const MIDDLEWARE = '/_middleware';

interface Built {
  /** The pages of the build, by the paths they are written under. */
  readonly pages: readonly string[];
  readonly basePath?: string;
  readonly i18n?: { readonly locales: string[]; readonly defaultLocale: string };
  readonly rewrites?: readonly { readonly from: string; readonly to: string }[];
}

/** The router runs for real; only its immutable deployment bundle is supplied by this test. */
function deployment({ pages, basePath = '', i18n, rewrites = [] }: Built): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath, ...(i18n !== undefined && { i18n }) },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [{ sourceRegex: '^/rewritten$' }],
        beforeFiles: [],
        afterFiles: rewrites.map(({ from, to }) => {
          return {
            sourceRegex: `^${from}$`,
            destination: to,
          };
        }),
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: pages.map((page) => {
        return {
          id: page,
          kind: page.endsWith('/_not-found') ? 'app-page' : 'pages',
          pathname: page,
        };
      }),
    },
    pathnames: [...pages],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    renderedPages: new Set(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

const page: NodeHandler = () => Promise.resolve();

/** The answer to a request for `path`, where the middleware rewrites `/rewritten` as it is told to. */
function answered(
  built: Built,
  path: string,
  rewrite?: { readonly to: string; readonly status: number },
): Promise<Response> {
  vi.mocked(getStore).mockReturnValue(deployment(built));
  const middleware: WebHandler = () => {
    return Promise.resolve(
      new Response(null, {
        status: rewrite?.status ?? 200,
        headers: { 'x-middleware-rewrite': `https://app.test${rewrite?.to ?? '/'}` },
      }),
    );
  };
  const entries: AppModule['entries'] = {
    ...Object.fromEntries(built.pages.map((each) => [each, () => ({ handler: page })])),
    ...(rewrite !== undefined && { [MIDDLEWARE]: () => ({ handler: middleware }) }),
  };
  return handleRequest({
    app: { entries },
    edge: { entries: {} },
    request: new Request(`https://app.test${path}`),
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
}

/** The page `next/dist` rendered last, by the entrypoint it is of. */
function renders(): number {
  return vi.mocked(invokeNodeHandler).mock.calls.length;
}

describe('the pages of an error, asked for by their own paths', () => {
  const pages = ['/', '/404', '/500', '/_error'];

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { path: '/', status: 200 },
    { path: '/404', status: 404 },
    { path: '/500', status: 500 },
    { path: '/_error', status: 404 },
    { path: '/nowhere', status: 404 },
  ])('answers $path with $status', async ({ path, status }) => {
    const response = await answered({ pages }, path);

    expect(response.status).toBe(status);
    await expect(response.text()).resolves.toBe('rendered');
    expect(renders()).toBe(1);
  });

  it("answers the App Router's not-found so as well", async () => {
    const response = await answered({ pages: ['/_not-found'] }, '/_not-found');

    expect(response.status).toBe(404);
  });

  it.each([
    { to: '/404', status: 404 },
    { to: '/500', status: 500 },
    { to: '/_error', status: 404 },
  ])('answers a rewrite of next.config to $to with $status', async ({ to, status }) => {
    const response = await answered({ pages, rewrites: [{ from: '/gone', to }] }, '/gone');

    expect(response.status).toBe(status);
  });

  /** Next.js sets the page's status over the one the rewrite was given. */
  it.each([
    { to: '/404', given: 200, status: 404 },
    { to: '/404', given: 451, status: 404 },
    { to: '/500', given: 200, status: 500 },
    { to: '/500', given: 503, status: 500 },
  ])('answers a middleware rewrite to $to under $given with $status', async (rewrite) => {
    const { to, given, status } = rewrite;
    const response = await answered({ pages }, '/rewritten', { to, status: given });

    expect(response.status).toBe(status);
  });

  it('reads their names behind a base path and a locale', async () => {
    const docs = { basePath: '/docs', pages: ['/docs', '/docs/404', '/docs/500'] };
    const localized = {
      i18n: { locales: ['en', 'ja'], defaultLocale: 'en' },
      pages: ['/en/404', '/ja/404', '/ja/500', '/ja/about/404'],
    };

    await expect(answered(docs, '/docs/404')).resolves.toHaveProperty('status', 404);
    await expect(answered(docs, '/docs/500')).resolves.toHaveProperty('status', 500);
    await expect(answered(localized, '/404')).resolves.toHaveProperty('status', 404);
    await expect(answered(localized, '/ja/404')).resolves.toHaveProperty('status', 404);
    await expect(answered(localized, '/ja/500')).resolves.toHaveProperty('status', 500);
    await expect(answered(localized, '/ja/about/404')).resolves.toHaveProperty('status', 200);
  });
});
