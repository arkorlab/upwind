import type { Route } from '@stayingupwind/core/bundle';
import {
  HEADER_RULES_JUDGED_HEADER,
  MIDDLEWARE_DONE_HEADER,
  ORIGINAL_URL_HEADER,
  REDIRECTS_JUDGED_HEADER,
} from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { routingTables } from '../src/routing-tables.ts';
import { getStore, routerPathnames, type Store } from '../src/store.ts';

/**
 * A request the edge ran the middleware for, and asked the redirects of `next.config` before that:
 * it comes as the middleware left it, which Next.js asks no redirect of. An application that
 * redirects `/en/:path*` to `/:path*`, and has its middleware rewrite `/about` to `/en/about`,
 * answered a visitor of `/about` with a redirect to `/about`, for ever.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

vi.mock(import('../src/node-bridge.ts'), () => {
  const answered = vi.fn(() => Promise.resolve(new Response('rendered')));
  return { invokeNodeHandler: answered };
});

const PAGES = ['/en', '/en/about', '/about', '/_not-found'];
const HOST = 'https://app.test';

const BARE_NAMES: Route = {
  sourceRegex: String.raw`^\/en(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  headers: { Location: '/$1' },
  status: 307,
};
/** What `next build` writes itself for an application that keeps its pages behind a slash. */
const WITH_SLASH: Route = {
  sourceRegex: String.raw`^(?:\/((?!\.well-known(?:\/.*)?)(?:[^/]+\/)*[^/\.]+))$`,
  headers: { Location: '/$1/' },
  status: 308,
  priority: true,
};
const EVERY_PATH: Route = { sourceRegex: '^(?:/(.*))$', headers: { 'x-rule': 'of next.config' } };

function deployment(rules: Route[], trailingSlash = false): Store {
  const manifest = {
    buildId: 'build',
    config: {
      basePath: '',
      trailingSlash,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
    },
    routing: {
      beforeMiddleware: rules,
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: PAGES.map((pathname) => ({ id: pathname, kind: 'app-page' as const, pathname })),
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    ...routerPathnames(manifest),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    renderedPages: new Set(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

/** What the edge says beside a request it ran the middleware for, and what it asked before that. */
const RAN = { [MIDDLEWARE_DONE_HEADER]: '1', [ORIGINAL_URL_HEADER]: `${HOST}/first` };
const JUDGED = { ...RAN, [REDIRECTS_JUDGED_HEADER]: '1' };

const page: NodeHandler = () => Promise.resolve();

function handed(path: string, headers: Readonly<Record<string, string>>): Promise<Response> {
  const app: AppModule = {
    entries: Object.fromEntries(PAGES.map((name) => [name, () => ({ handler: page })])),
  };
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${HOST}${path}`, { headers: { ...headers } }),
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
}

describe('a request the edge asked the redirects of before its middleware', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment([EVERY_PATH, BARE_NAMES]));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is rendered at the path the middleware left it at, whatever redirect claims that', async () => {
    const response = await handed('/en/about', JUDGED);

    expect(response.status).toBe(200);
    // The header rules are another matter: the edge says of those apart whether it judged them.
    expect(response.headers.get('x-rule')).toBe('of next.config');
    await expect(response.text()).resolves.toBe('rendered');
  });

  it('is answered under no header rule either where the edge judged those', async () => {
    const response = await handed('/en/about', { ...JUDGED, [HEADER_RULES_JUDGED_HEADER]: '1' });

    expect(response.status).toBe(200);
    expect(response.headers.has('x-rule')).toBe(false);
  });

  /** The page's own path without the slash, which `next build`'s redirect gives a visitor's own. */
  it('is rendered at a path written without the slash its pages are kept behind', async () => {
    vi.mocked(getStore).mockReturnValue(deployment([WITH_SLASH], true));

    const judged = await handed('/en/about', JUDGED);
    const own = await handed('/en/about', {});

    expect(judged.status).toBe(200);
    expect(own.status).toBe(308);
    expect(own.headers.get('location')).toBe('/en/about/');
  });

  /** Next.js takes a slash repeated in the path the client asked for out of it, and of no other. */
  it('is not sent on for a slash the middleware’s path repeats', async () => {
    const judged = await handed('/en//about', JUDGED);
    const own = await handed('/en//about', {});

    expect(judged.status).toBe(404);
    expect(own.status).toBe(308);
    expect(own.headers.get('location')).toBe('/en/about');
  });

  it.each([
    ['an edge that says only that it ran the middleware', RAN],
    ['a visitor', {}],
    // Whoever names the one header without the other is no edge that ran a middleware.
    ['whoever names the redirects alone', { [REDIRECTS_JUDGED_HEADER]: '1' }],
  ])('is redirected as ever where it comes from %s', async (_label, headers) => {
    const response = await handed('/en/about', headers);

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/about');
  });
});

describe('the rules the router is handed', () => {
  const rules = [EVERY_PATH, WITH_SLASH, BARE_NAMES];
  const url = new URL(`${HOST}/en/about`);
  const asked = { skipMiddleware: true, skipHeaderRules: false };

  it.each([
    [asked, rules],
    [{ ...asked, skipHeaderRules: true }, [WITH_SLASH, BARE_NAMES]],
    [{ ...asked, skipRedirects: true }, [EVERY_PATH]],
    [{ skipMiddleware: true, skipHeaderRules: true, skipRedirects: true }, []],
  ])('are, ahead of the middleware, for %o', (left, expected) => {
    const { beforeMiddleware } = routingTables(deployment(rules), url, left);

    expect(beforeMiddleware.map((rule) => rule.sourceRegex)).toStrictEqual(
      expected.map((rule) => rule.sourceRegex),
    );
  });
});
