import type { IncomingMessage, ServerResponse } from 'node:http';

import { judgedHeaderRulesOf } from '@stayingupwind/core/bundle';
import { type RoutedPaths, routedPathsOf } from '@stayingupwind/core/manifest';
import type { NextConfigComplete } from 'next/dist/server/config-shared.js';
import { getResolveRoutes } from 'next/dist/server/lib/router-utils/resolve-routes.js';
import { describe, expect, it } from 'vitest';

/**
 * The path a rule of an application with `i18n` is tried on, for each request: as Next.js's own
 * server tries one, whose router is asked here rather than copied.
 */

const HOST = 'acme.test';
/** A domain of the application's with a default locale of its own. */
const FRENCH = 'example.fr';

interface Config {
  readonly basePath?: string;
  readonly assetPrefix?: string;
  readonly trailingSlash?: boolean;
  readonly skipProxyUrlNormalize?: boolean;
  readonly i18n: {
    readonly locales: readonly string[];
    readonly defaultLocale: string;
    readonly domains?: readonly { readonly domain: string; readonly defaultLocale: string }[];
  };
}

const I18N = { locales: ['en', 'fr'], defaultLocale: 'en' };

const CONFIGS: readonly (readonly [string, Config])[] = [
  ['an application at the root', { i18n: I18N }],
  ['one under a base path', { basePath: '/base', i18n: I18N }],
  ['one under two segments', { basePath: '/a/b', i18n: I18N }],
  ['one with trailingSlash', { trailingSlash: true, i18n: I18N }],
  ['one with both', { basePath: '/base', trailingSlash: true, i18n: I18N }],
  [
    'one with trailingSlash whose proxy is handed the URL as it came',
    { basePath: '/base', trailingSlash: true, skipProxyUrlNormalize: true, i18n: I18N },
  ],
  ['one with an asset prefix', { assetPrefix: '/assets', i18n: I18N }],
  [
    'one with an asset prefix beside its base path',
    { basePath: '/base', assetPrefix: '/assets', i18n: I18N },
  ],
  [
    'one whose locales name a region',
    { i18n: { locales: ['en-US', 'en', 'pt-BR'], defaultLocale: 'en-US' } },
  ],
  [
    'one with a domain of its own for a locale',
    {
      basePath: '/base',
      i18n: { ...I18N, domains: [{ domain: `${FRENCH}:3000`, defaultLocale: 'fr' }] },
    },
  ],
];

const NAMES = [
  '',
  '/',
  '/dash',
  '/dash/',
  '/dash/more',
  '/en',
  '/en/',
  '/en/dash',
  '/en/dash/',
  '/EN/dash',
  '/en/en/dash',
  '/en/fr',
  '/fr',
  '/fr/',
  '/fr/dash',
  '/FR/dash/',
  '/fr/en/dash',
  '/en-US',
  '/en-us/dash',
  '/pt-BR/dash',
  '/english',
  '/%65n/dash',
  '/api',
  '/api/hello',
  '/en/api/hello',
  '/_next',
  '/_next/',
  '/_next/static/chunks/a.js',
  '/_next/data/build/en/dash.json',
  '/fr/_next/static/chunks/a.js',
];

const PREFIXES = ['', '/base', '/base/base', '/a/b', '/a', '/assets', '/base/assets', '/basement'];

const PATHS = PREFIXES.flatMap((prefix) => NAMES.map((name) => `${prefix}${name}`)).filter(
  (path) => path !== '',
);

/** The paths Next.js's router tries a rule of `next.config` on, and one `next build` wrote itself. */
async function nextTries(config: Config, path: string, host: string): Promise<RoutedPaths> {
  const tried: Partial<Record<keyof RoutedPaths, string>> = {};
  const recording = (kind: keyof RoutedPaths, internal: boolean) => {
    return {
      internal,
      match: (pathname: string): false => {
        tried[kind] = pathname;
        return false;
      },
    };
  };
  const files = {
    buildId: 'build',
    headers: [recording('routed', false), recording('internal', true)],
    redirects: [],
    rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
    onMatchHeaders: [],
    getItem: () => Promise.resolve(null),
    getDynamicRoutes: () => [],
    getMiddlewareMatchers: () => {
      // It has no middleware.
    },
    handleLocale: (pathname: string) => ({ pathname }),
  } as unknown as Parameters<typeof getResolveRoutes>[0];
  const { basePath = '', assetPrefix = '', ...rest } = config;
  const route = getResolveRoutes(
    files,
    { experimental: {}, basePath, assetPrefix, ...rest } as unknown as NextConfigComplete,
    () => assetPrefix,
    {} as Parameters<typeof getResolveRoutes>[3],
    {} as Parameters<typeof getResolveRoutes>[4],
    {} as Parameters<typeof getResolveRoutes>[5],
  );
  await route({
    req: { url: path, method: 'GET', headers: { host }, socket: {} } as unknown as IncomingMessage,
    res: {} as ServerResponse,
    // As of an upgrade, which has it read no body.
    isUpgradeReq: true,
  } as Parameters<typeof route>[0]);
  return { routed: tried.routed ?? '', internal: tried.internal ?? '' };
}

/** What a manifest of the build says of it, which the edge and the native server read alike. */
function manifestOf(config: Config): ReturnType<typeof judgedHeaderRulesOf> {
  const { basePath = '', assetPrefix = '', trailingSlash = false } = config;
  const nothing = { beforeMiddleware: [], beforeFiles: [], afterFiles: [], onMatch: [] };
  const rewrites =
    assetPrefix === ''
      ? []
      : [
          {
            source: `${assetPrefix}/_next/:path+`,
            sourceRegex: `^${assetPrefix}/_next/(.+?)(?:/)?$`,
            destination: `${basePath}/_next/$1`,
          },
        ];
  return judgedHeaderRulesOf({
    config: { ...config, basePath, assetPrefix, trailingSlash },
    routing: { ...nothing, beforeFiles: rewrites, dynamicRoutes: [], fallback: [] },
  } as unknown as Parameters<typeof judgedHeaderRulesOf>[0]);
}

describe('the path a rule is tried on', () => {
  it.each(CONFIGS)('is the one Next.js tries it on, in %s', async (_name, config) => {
    const manifest = manifestOf(config);
    const byNext: Record<string, RoutedPaths> = {};
    const read: Record<string, RoutedPaths> = {};
    for (const host of [HOST, FRENCH]) {
      for (const path of PATHS) {
        byNext[`${host}${path}`] = await nextTries(config, path, host);
        read[`${host}${path}`] = routedPathsOf(manifest, path, host);
      }
    }

    expect(read).toStrictEqual(byNext);
  });

  /** The two part only where the application has `i18n`. */
  it('is the path itself in an application without i18n', () => {
    expect(routedPathsOf({}, '/dash', HOST)).toStrictEqual({ routed: '/dash', internal: '/dash' });
  });
});
