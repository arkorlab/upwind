import type { StaticFile } from '@stayingupwind/core/bundle';
import type { ImagesConfig } from '@stayingupwind/core/images';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import type { RoutedInput } from '../src/serve.ts';
import { afterRouting, staticFileResponse } from '../src/static-file.ts';
import { getStore, routerPathnames, type Store } from '../src/store.ts';

/**
 * What a request's routing hands the file it lands on: what that routing came to, and nothing of
 * another's, and the same input the host's word after routing is said for (`afterRouting`).
 *
 * An image's source, asked for by the image's own request: routed as a request of its own, as the
 * edge asks for one (`fetchImageSource`). What the image request's routing came to — its middleware
 * having run, what that middleware set, a status a rewrite named — is not the source's: a source no
 * middleware ran for answered as one a middleware gated is held for no time, and the image made of
 * it with it (`upstreamMaxAge`).
 */

/** A PNG by its signature: what an optimizer takes for an image. */
const PNG = vi.hoisted(() => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// Nothing here renders.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

// The source's file: what it was asked with is the test's to read.
vi.mock(import('../src/static-file.ts'), () => {
  return {
    staticFileResponse: vi.fn(() =>
      Promise.resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } })),
    ),
    afterRouting: vi.fn((_input: RoutedInput, response: Response) => response),
  };
});

const IMAGE_PATH = '/_next/image';
const SOURCE = '/a.png';
/** Where a test has the source's answer say the image is instead. */
const MOVED = '/b.png';
const MIDDLEWARE = '/_middleware';
/** The not-found document the build wrote as a file (`notFound`). */
const NOT_FOUND = '/404';
const IMAGES: ImagesConfig = {
  path: IMAGE_PATH,
  basePath: '',
  sizes: [64],
  qualities: [75],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 4096,
  remotePatterns: [],
  domains: [],
  localPatterns: [{ pathname: '^.*$', search: '' }],
  dangerouslyAllowLocalIP: false,
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};
const FILE: StaticFile = {
  pathname: SOURCE,
  blob: { sha256: 'a'.repeat(64), byteLength: PNG.byteLength, contentType: 'image/png' },
  immutable: false,
};

/** A build whose middleware runs for the optimizer's path alone, and not for its sources. */
function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '', images: IMAGES },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [{ sourceRegex: `^${IMAGE_PATH}$` }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [],
    },
    pathnames: [IMAGE_PATH, SOURCE, MOVED],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map([
      [MOVED, { ...FILE, pathname: MOVED }],
      [NOT_FOUND, { ...FILE, pathname: NOT_FOUND }],
      [SOURCE, FILE],
    ]),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

/** A middleware that lets the request on, setting a header and naming nothing of the source's. */
function letThrough(): { readonly app: AppModule; readonly ran: () => number } {
  let runs = 0;
  const middleware: WebHandler = () => {
    runs += 1;
    return Promise.resolve(
      new Response(null, {
        headers: { 'x-middleware-next': '1', 'cache-control': 'private, max-age=1' },
      }),
    );
  };
  return {
    app: { entries: { [MIDDLEWARE]: () => ({ handler: middleware }) } },
    ran: () => runs,
  };
}

describe('an image’s source, asked for by the image’s own request', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is routed as a request of its own, carrying nothing of the image request’s routing', async () => {
    const { app, ran } = letThrough();

    const response = await handleRequest({
      app,
      edge: { entries: {} },
      request: new Request(
        `https://app.test${IMAGE_PATH}?url=${encodeURIComponent(SOURCE)}&w=64&q=75`,
      ),
      waitUntil: () => {
        // Nothing is scheduled.
      },
    });
    await response.body?.cancel();

    expect(ran()).toBe(1);

    const asked = vi.mocked(staticFileResponse).mock.calls.map(([input]) => {
      return {
        url: input.request.url,
        middlewareRan: input.middlewareRan,
        middlewareHeaders: input.middlewareHeaders,
        rewriteStatus: input.rewriteStatus,
      };
    });

    expect(asked).toStrictEqual([
      {
        url: `https://app.test${SOURCE}`,
        middlewareRan: undefined,
        middlewareHeaders: undefined,
        rewriteStatus: undefined,
      },
    ]);
  });

  it('is asked for where its answer says it is, routed as a request of its own again', async () => {
    const { app, ran } = letThrough();
    vi.mocked(staticFileResponse).mockResolvedValueOnce(
      new Response(null, { status: 307, headers: { location: MOVED } }),
    );

    const response = await handleRequest({
      app,
      edge: { entries: {} },
      request: new Request(
        `https://app.test${IMAGE_PATH}?url=${encodeURIComponent(SOURCE)}&w=64&q=75`,
      ),
      waitUntil: () => {
        // Nothing is scheduled.
      },
    });
    await response.body?.cancel();

    expect(response.status).toBe(200);
    expect(ran()).toBe(1);
    expect(
      vi
        .mocked(staticFileResponse)
        .mock.calls.map(([input]) => [input.request.url, input.middlewareRan]),
    ).toStrictEqual([
      [`https://app.test${SOURCE}`, undefined],
      [`https://app.test${MOVED}`, undefined],
    ]);
  });

  it('says the host’s word over a not-found file for the input it was made for', async () => {
    const { app } = letThrough();

    const response = await handleRequest({
      app,
      edge: { entries: {} },
      request: new Request('https://app.test/missing'),
      waitUntil: () => {
        // Nothing is scheduled.
      },
    });
    await response.body?.cancel();

    const made = vi.mocked(staticFileResponse).mock.calls.map(([input, , file, status]) => {
      return {
        input,
        pathname: file.pathname,
        status,
      };
    });

    expect(made.map(({ pathname, status }) => ({ pathname, status }))).toStrictEqual([
      { pathname: NOT_FOUND, status: 404 },
    ]);
    expect(vi.mocked(afterRouting).mock.calls.map(([input]) => input)).toContain(made[0]?.input);
  });
});

/**
 * A build whose `next/image` advertises a path of its own (`images.path`), with no middleware: the
 * names its router is handed as the Worker reads them off the manifest (`routerPathnames`).
 */
function advertisingElsewhere(): Store {
  const store = deployment();
  const config = {
    basePath: '',
    trailingSlash: false,
    skipTrailingSlashRedirect: false,
    poweredByHeader: false,
    images: { ...IMAGES, path: '/media/image' },
  };
  const routing = { ...store.manifest.routing, middlewareMatchers: [] };
  return {
    ...store,
    manifest: { ...store.manifest, config, routing },
    ...routerPathnames({
      config,
      entrypoints: [],
      prerenders: [],
      staticFiles: [...store.staticFiles.values()],
    }),
  };
}

const CATCH_ALL = '/[...all]';
const CATCH_ALL_ROUTE = {
  source: CATCH_ALL,
  sourceRegex: '^/(?<nxtPall>.+?)(?:/)?$',
  destination: '/[...all]?nxtPall=$nxtPall',
};

/**
 * The same build with a catch-all route at the root, and no redirect that takes a trailing slash
 * off (`skipTrailingSlashRedirect`): what a path the router is not handed by name lands on.
 */
function caughtUnderSlashes(): Store {
  const store = advertisingElsewhere();
  const config = { ...store.manifest.config, skipTrailingSlashRedirect: true };
  const entrypoints = [{ id: CATCH_ALL, kind: 'app-route' as const, pathname: CATCH_ALL }];
  const routing = { ...store.manifest.routing, dynamicRoutes: [CATCH_ALL_ROUTE] };
  return {
    ...store,
    manifest: { ...store.manifest, config, entrypoints, routing },
    dynamicRoutes: [CATCH_ALL_ROUTE],
    ...routerPathnames({
      config,
      entrypoints,
      prerenders: [],
      staticFiles: [...store.staticFiles.values()],
    }),
  };
}

describe('the optimizer of a build whose next/image advertises a path of its own', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(advertisingElsewhere());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  /**
   * `images.path` changes only the URL `next/image` advertises: Next.js keeps answering
   * `/_next/image` itself, and the deployment answers the advertised path as well. Routed to
   * neither, `/_next/image` answered the not-found document (`docs-route-selection`).
   */
  it.each([
    ['Next.js’s own path', IMAGE_PATH],
    ['the path images.path advertises', '/media/image'],
  ])('answers at %s with the source it names', async (_, path) => {
    const response = await handleRequest({
      app: { entries: {} },
      edge: { entries: {} },
      request: new Request(`https://app.test${path}?url=${encodeURIComponent(SOURCE)}&w=64&q=75`),
      waitUntil: () => {
        // Nothing is scheduled.
      },
    });
    await response.body?.cancel();
    const files = vi.mocked(staticFileResponse).mock.calls.map((call) => call[2].pathname);

    expect(response.status).toBe(200);
    expect(files).toStrictEqual([SOURCE]);
  });

  /**
   * Next.js finds its optimizer by either spelling of one trailing slash, whatever the method, and
   * so does the Function, ahead of a catch-all that also matches it. The optimizer refuses a method
   * other than a read itself (`imageFallback`).
   */
  it.each([
    ['POST', `${IMAGE_PATH}/`, 405],
    ['POST', IMAGE_PATH, 405],
    ['POST', '/media/image/', 405],
    ['GET', `${IMAGE_PATH}/`, 200],
    ['GET', '/media/image/', 200],
  ])('answers a %s to %s as the optimizer, not as a catch-all', async (method, path, status) => {
    vi.mocked(getStore).mockReturnValue(caughtUnderSlashes());
    const caught = vi.fn(() => Promise.resolve(new Response('caught')));

    const response = await handleRequest({
      app: { entries: { [CATCH_ALL]: () => ({ handler: caught }) } },
      edge: { entries: {} },
      request: new Request(`https://app.test${path}?url=${encodeURIComponent(SOURCE)}&w=64&q=75`, {
        method,
      }),
      waitUntil: () => {
        // Nothing is scheduled.
      },
    });
    await response.body?.cancel();
    const files = vi.mocked(staticFileResponse).mock.calls.map((call) => call[2].pathname);

    expect(caught).not.toHaveBeenCalled();
    expect(response.status).toBe(status);
    expect(files).toStrictEqual(status === 200 ? [SOURCE] : []);
  });
});
