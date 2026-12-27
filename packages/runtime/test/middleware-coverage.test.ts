import type { IncomingMessage, ServerResponse } from 'node:http';

import { resolveRoutes, type Route } from '@next/routing';
import type { MiddlewareMatcher } from '@stayingupwind/core/manifest';
import { matcherLocalesOfConfig, middlewareApplies } from '@stayingupwind/core/paas';
import * as analysis from 'next/dist/build/analysis/get-page-static-info.js';
import type { NextConfigComplete } from 'next/dist/server/config-shared.js';
import { getResolveRoutes } from 'next/dist/server/lib/router-utils/resolve-routes.js';
import { normalizeLocalePath } from 'next/dist/shared/lib/i18n/normalize-locale-path.js';
import { getMiddlewareRouteMatcher } from 'next/dist/shared/lib/router/utils/middleware-route-matcher.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { MIDDLEWARE_ENTRY_ID } from '../src/middleware-invoke.ts';
import { deploymentConfig, getStore, type Store } from '../src/store.ts';

/**
 * Which requests the middleware runs for: every one Next.js's own server runs it for, whose router
 * is asked here rather than copied, and every one `@next/routing` does, which the Function routes a
 * request by. The edge and the Function read the matchers alike.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, deploymentConfig: vi.fn(), getStore: vi.fn() };
});

// The bridge is Cloudflare's alone, and nothing here renders through it.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const BUILD_ID = 'build';
const RAN = 'the middleware ran';

interface AppConfig {
  readonly basePath?: string;
  readonly trailingSlash?: boolean;
  readonly skipProxyUrlNormalize?: boolean;
  readonly i18n?: {
    readonly locales: string[];
    readonly defaultLocale: string;
    readonly domains?: { domain: string; defaultLocale: string }[];
  };
}

/** A `config.matcher` as an application writes it. */
type Sources =
  | string
  | (string | { source: string; locale?: false; missing?: MiddlewareMatcher['missing'] })[];
type Matchers = analysis.ProxyMatcher[];

/** Exported beside what the module declares. */
const { getMiddlewareMatchers } = analysis as unknown as {
  getMiddlewareMatchers: (sources: Sources, config: NextConfigComplete) => Matchers;
};

/** The matchers as `next build` compiles them for the application. */
function compiledFor(config: AppConfig, sources: Sources): Matchers {
  return getMiddlewareMatchers(sources, config as unknown as NextConfigComplete);
}

/** And as its adapter hands them on. */
function handedOn(matchers: Matchers): (MiddlewareMatcher & Route)[] {
  return matchers.map(({ regexp, has, missing }) => {
    return {
      sourceRegex: regexp,
      ...(has !== undefined && { has }),
      ...(missing !== undefined && { missing }),
    };
  });
}

/** Whether Next.js's own server runs it, by its own router. */
async function nextRuns(matchers: Matchers, config: AppConfig, url: URL): Promise<boolean> {
  const ran = vi.fn<() => never>(() => {
    throw new Error(RAN);
  });
  const { i18n = null, basePath = '' } = config;
  const files = {
    buildId: BUILD_ID,
    headers: [],
    redirects: [],
    rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
    onMatchHeaders: [],
    getItem: () => Promise.resolve(null),
    getDynamicRoutes: () => [],
    getMiddlewareMatchers: () => getMiddlewareRouteMatcher(matchers),
    handleLocale: (pathname: string) =>
      i18n === null ? { pathname } : normalizeLocalePath(pathname, i18n.locales),
  } as unknown as Parameters<typeof getResolveRoutes>[0];
  const route = getResolveRoutes(
    files,
    { experimental: {}, ...config, basePath, i18n } as unknown as NextConfigComplete,
    () => '',
    {} as Parameters<typeof getResolveRoutes>[3],
    { initialize: ran } as unknown as Parameters<typeof getResolveRoutes>[4],
    {} as Parameters<typeof getResolveRoutes>[5],
  );
  const request = {
    url: `${url.pathname}${url.search}`,
    method: 'GET',
    headers: { host: url.host },
    socket: {},
  } as unknown as IncomingMessage;
  try {
    // As of an upgrade, which has it read no body.
    await route({ req: request, res: {} as ServerResponse, isUpgradeReq: true } as Parameters<
      typeof route
    >[0]);
  } catch (error) {
    if ((error as Error).message !== RAN) {
      throw error;
    }
  }
  return ran.mock.calls.length > 0;
}

/** The group a matcher asks for a locale with (`getMiddlewareMatchers`). */
const ANY_LOCALE = String.raw`(?:\/((?!_next\/)[^/.]{1,}))`;
const NO_ROUTES = {
  beforeMiddleware: [],
  beforeFiles: [],
  afterFiles: [],
  dynamicRoutes: [],
  onMatch: [],
  fallback: [],
};

/**
 * Whether `@next/routing` runs it, judging the matchers itself. A matcher asks for any segment where
 * a locale belongs, and that router names none in front of an `/api` route or a data request that
 * named none: `/((?!api).*)` covered `/api/keys`, under the locale `api`. It is given the matchers
 * asking for one of the application's.
 */
async function routerRuns(matchers: Matchers, config: AppConfig, url: URL): Promise<boolean> {
  const { i18n } = config;
  const asked = handedOn(matchers).map(({ sourceRegex, ...matcher }) => {
    return {
      ...matcher,
      sourceRegex:
        i18n === undefined
          ? sourceRegex
          : sourceRegex.replace(ANY_LOCALE, () => String.raw`(?:\/(${i18n.locales.join('|')}))`),
    };
  });
  let ran = false;
  await resolveRoutes({
    url,
    headers: new Headers(),
    requestBody: new ReadableStream(),
    buildId: BUILD_ID,
    basePath: config.basePath ?? '',
    ...(config.i18n !== undefined && { i18n: config.i18n }),
    pathnames: [],
    routes: {
      ...NO_ROUTES,
      shouldNormalizeNextData: true,
      middlewareMatchers: asked,
    },
    invokeMiddleware: () => {
      ran = true;
      return Promise.resolve({});
    },
  });
  return ran;
}

/** Whether the application's Function runs it. */
async function functionRuns(
  matchers: Matchers,
  config: AppConfig,
  url: URL,
  headers: Record<string, string> = {},
): Promise<boolean> {
  let ran = false;
  const held = {
    buildId: BUILD_ID,
    config: { basePath: '', i18n: null, ...config },
    routing: {
      ...NO_ROUTES,
      shouldNormalizeNextData: true,
      middlewareMatchers: handedOn(matchers),
    },
    entrypoints: [],
  };
  vi.mocked(getStore).mockReturnValue({
    manifest: held,
    pathnames: [],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
  } as unknown as Store);
  vi.mocked(deploymentConfig).mockReturnValue(
    held.config as unknown as Store['manifest']['config'],
  );
  const answers: AppModule['entries'][string] = () => {
    return {
      handler: () => {
        ran = true;
        return Promise.resolve(new Response('answered'));
      },
    };
  };
  const app: AppModule = { entries: { [MIDDLEWARE_ENTRY_ID]: answers } };
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(url, { headers }),
    waitUntil: () => {
      // Nothing here schedules background work.
    },
  });
  await response.body?.cancel();
  return ran;
}

function edgeRuns(matchers: Matchers, config: AppConfig, url: URL): boolean {
  const locales = matcherLocalesOfConfig({ basePath: '', i18n: null, ...config });
  return middlewareApplies(handedOn(matchers), url, new Headers(), locales);
}

const LOCALES = { locales: ['en', 'fr', 'nl-NL'], defaultLocale: 'en' };
const APPS: Record<string, AppConfig> = {
  'an application without i18n': {},
  'one with i18n': { i18n: LOCALES },
  'one with a base path and i18n': { basePath: '/shop', i18n: LOCALES },
  'one with trailing slashes and i18n': { trailingSlash: true, i18n: LOCALES },
  'one whose middleware is handed the URL as it came': {
    trailingSlash: true,
    skipProxyUrlNormalize: true,
    i18n: LOCALES,
  },
  'one with a domain of its own for a locale': {
    i18n: { ...LOCALES, domains: [{ domain: 'app.example', defaultLocale: 'fr' }] },
  },
};
/** The matchers of Next.js's documentation, and the shapes an application guards itself with. */
const MATCHERS: Record<string, Sources> = {
  'a path and what is under it': '/dashboard/:path*',
  'a path alone': ['/dashboard', '/api/keys'],
  'the root': '/',
  'an API': '/api/:path*',
  'everything but what it excludes': [
    '/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)',
  ],
  'everything but a name with a dot in it': ['/((?!_next|.*\\..*).*)', '/api/(.*)'],
  'a path no locale is put in front of': [{ source: '/fr/dashboard/:path*', locale: false }],
};
const PAGES = [
  '/',
  '/en',
  '/fr',
  '/fr/',
  '/dashboard',
  '/dashboard/',
  '/dashboard/a/b',
  '/DASHBOARD/a',
  '/dashbo%61rd',
  '/dashboard%2Fa',
  '/en/dashboard',
  '/fr/dashboard/a',
  '/FR/dashboard',
  '/nl-nl/dashboard',
  '/de/dashboard',
  '/blog/dashboard',
  '/api',
  '/api/keys',
  '/API/keys',
  '/fr/api/keys',
  '/favicon.ico',
  '/logo.svg',
  '/en/logo.svg',
  '/_next/static/chunks/a.js',
  '/_next/image',
];
const DATA = [
  '/index.json',
  '/en.json',
  '/fr.json',
  '/dashboard.json',
  '/en/dashboard.json',
  '/fr/dashboard/a.json',
  '/en/index/dashboard.json',
  '/index/dashboard.json',
  '/en/about.json',
  '/en/api/keys.json',
];

/**
 * The home page's data: `@next/routing` puts the default locale in front of `/`, and a matcher that
 * takes any path behind a locale covers it there, but in front of no request for its data.
 */
const HOME_DATA = `/_next/data/${BUILD_ID}/index.json`;

describe('the requests the middleware runs for', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe.each(Object.keys(APPS))('in %s', (name) => {
    const config = APPS[name]!;
    const { basePath = '' } = config;
    const paths = [
      ...PAGES.map((path) => (path === '/' ? basePath || '/' : `${basePath}${path}`)),
      ...DATA.map((page) => `${basePath}/_next/data/${BUILD_ID}${page}`),
    ];

    it.each(Object.keys(MATCHERS))('are those either router runs it for: %s', async (matcher) => {
      const matchers = compiledFor(config, MATCHERS[matcher]!);
      const differ = [];
      for (const path of paths) {
        const url = new URL(path, 'https://app.example');
        // A page's data is covered with the page.
        const page = path.endsWith(HOME_DATA) ? new URL(basePath || '/', url) : url;
        const either =
          (await nextRuns(matchers, config, url)) || (await routerRuns(matchers, config, page));
        const ours = await functionRuns(matchers, config, url);
        const edge = edgeRuns(matchers, config, url);
        // The edge hands on a data request it finds uncovered, and the Function judges it.
        const judgedByEdge = !edge && path.includes('/_next/data/') ? ours : edge;
        if (either !== ours || either !== judgedByEdge) {
          differ.push(`${path}: ${JSON.stringify({ either, ours, edge })}`);
        }
      }

      expect(differ).toStrictEqual([]);
    });
  });

  it('are those whose headers meet the conditions of a matcher, read by whole values', async () => {
    const matchers = compiledFor({}, [
      { source: '/plans', missing: [{ type: 'header', key: 'x-plan', value: 'public' }] },
    ]);
    const url = new URL('https://app.example/plans');

    await expect(functionRuns(matchers, {}, url)).resolves.toBe(true);
    await expect(functionRuns(matchers, {}, url, { 'x-plan': 'public' })).resolves.toBe(false);
    await expect(functionRuns(matchers, {}, url, { 'x-plan': 'public-draft' })).resolves.toBe(true);
  });
});
