import type { Route } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * An answer the middleware gives itself goes out under the headers routing collected ahead of the
 * middleware, as the router collected them: on the path it matched the rules at — a data request's
 * page, a path under the locale it put in front of it — and with the values it filled in from a
 * condition (`docs-router-contract`, "terminates a direct Proxy response before beforeFiles and
 * filesystem routes").
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: vi.fn(() => Promise.resolve(new Response('<!DOCTYPE html>'))),
  };
});

const MIDDLEWARE = '/_middleware';
const BUILD_ID = 'build';

interface Options {
  readonly shouldNormalizeNextData?: boolean;
  readonly i18n?: { readonly defaultLocale: string; readonly locales: string[] };
}

/** The router runs for real, behind a middleware that covers every path. */
function deployment(beforeMiddleware: Route[], options: Options = {}): Store {
  const { shouldNormalizeNextData = false, i18n } = options;
  return {
    manifest: {
      buildId: BUILD_ID,
      config: { basePath: '', ...(i18n !== undefined && { i18n }) },
      routing: {
        beforeMiddleware,
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData,
      },
      entrypoints: [],
    },
    pathnames: [],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
  } as unknown as Store;
}

/** A Proxy that answers every request it runs for itself. */
const proxy = vi.fn<WebHandler>(() =>
  Promise.resolve(Response.json({ denied: true }, { status: 401, headers: { 'x-own': 'proxy' } })),
);

function handle(path: string, headers: Record<string, string> = {}): Promise<Response> {
  const app: AppModule = { entries: { [MIDDLEWARE]: () => ({ handler: proxy }) } };
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${path}`, { headers }),
    waitUntil: () => {
      /* No work is scheduled. */
    },
  });
}

describe('an answer the middleware gives itself', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("carries a rule of a data request's page", async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ sourceRegex: '^/private$', headers: { 'x-private': 'page-rule' } }], {
        shouldNormalizeNextData: true,
      }),
    );

    const response = await handle(`/_next/data/${BUILD_ID}/private.json`);

    expect(response.status).toBe(401);
    expect(response.headers.get('x-private')).toBe('page-rule');
    expect(response.headers.get('x-own')).toBe('proxy');
    expect(invokeNodeHandler).not.toHaveBeenCalled();
  });

  it('carries a rule of the path under the default locale the router put in front of it', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ sourceRegex: '^/en/about$', headers: { 'x-localized': 'en-rule' } }], {
        i18n: { defaultLocale: 'en', locales: ['en', 'fr'] },
      }),
    );

    const response = await handle('/about');

    expect(response.status).toBe(401);
    expect(response.headers.get('x-localized')).toBe('en-rule');
  });

  it('carries the values a rule fills in from what its conditions captured', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([
        {
          sourceRegex: '^(?:/(.*))$',
          has: [{ type: 'header', key: 'x-region', value: '(?<region>eu|us)' }],
          headers: { 'x-selected-region': '$region' },
        },
      ]),
    );

    const response = await handle('/anywhere', { 'x-region': 'eu' });

    expect(response.status).toBe(401);
    expect(response.headers.get('x-selected-region')).toBe('eu');
  });

  it('carries none of the platform marks routing leaves on what it collects', async () => {
    vi.mocked(getStore).mockReturnValue(
      deployment([{ sourceRegex: '^/anywhere$', headers: { 'x-ruled': '1' } }]),
    );

    const response = await handle('/anywhere');

    expect(response.headers.get('x-ruled')).toBe('1');
    expect(
      [...response.headers.keys()].filter((name) => name.startsWith('x-arkor-')),
    ).toStrictEqual([]);
  });
});
