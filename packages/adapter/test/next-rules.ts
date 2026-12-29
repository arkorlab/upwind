import { mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { resolveRoutes, type ResolveRoutesResult } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { modifyRouteRegex } from 'next/dist/lib/redirect-status.js';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match.js';
import {
  matchHas,
  prepareDestination,
} from 'next/dist/shared/lib/router/utils/prepare-destination.js';
import { normalizeRepeatedSlashes } from 'next/dist/shared/lib/utils.js';

import { routingRoutes } from '../../runtime/src/routing-routes.ts';
import { rulesAsMatched, rulesAsRead } from '../src/routing-rules.ts';

/**
 * The rules of `next.config` in a build made here as `build-complete.ts` makes one, what the router
 * the runtime is built on comes to with them, and what Next.js's own functions come to with the same
 * rule and the same request.
 */

export type Condition = NonNullable<Route['has']>[number];

/** A rule as `next.config` writes it. */
export interface Written {
  readonly source: string;
  readonly destination?: string;
  readonly has?: readonly Condition[];
  readonly headers?: readonly { readonly key: string; readonly value: string }[];
  readonly permanent?: boolean;
  readonly statusCode?: number;
  readonly internal?: true;
}

interface Converted {
  readonly src: string;
  readonly dest?: string;
  readonly headers?: Record<string, string>;
  readonly status?: number;
}

type Convert = (rules: Written[], more?: unknown) => Converted[];

const projectDir = path.resolve(import.meta.dirname, '..');
const { convertHeaders, convertRedirects, convertRewrites } = createRequire(import.meta.url)(
  'next/dist/compiled/@vercel/routing-utils',
) as { convertHeaders: Convert; convertRedirects: Convert; convertRewrites: Convert };

/** One rule as an adapter is handed it (`buildRewriteItem` and its like, in `build-complete.ts`). */
export function handed(kind: 'headers' | 'redirects' | 'rewrites', rule: Written): Route {
  const copy = structuredClone(rule);
  const [converted] = {
    headers: () => convertHeaders([copy]),
    redirects: () => convertRedirects([copy], 307),
    rewrites: () => convertRewrites([copy], ['nextInternalLocale']),
  }[kind]();
  const { src, dest, headers, status }: Converted = converted ?? { src: '' };
  return {
    source: rule.source,
    sourceRegex: rule.internal === true ? src : modifyRouteRegex(src),
    ...(rule.has !== undefined && { has: [...rule.has] }),
    ...(kind === 'rewrites' && dest !== undefined && { destination: dest }),
    ...(kind !== 'rewrites' && { headers: headers ?? {} }),
    ...(kind === 'redirects' && status !== undefined && { status }),
    ...(kind === 'redirects' && rule.internal === true && { priority: true }),
  };
}

export interface Rules {
  readonly headers?: readonly Written[];
  readonly redirects?: readonly Written[];
  readonly rewrites?: readonly Written[];
}

interface Tables {
  readonly beforeMiddleware: Route[];
  readonly beforeFiles: Route[];
  readonly afterFiles: Route[];
  readonly fallback: Route[];
}

/** The settings of `next.config` a build of rules reads. */
export interface Settings {
  readonly basePath?: string;
  readonly caseSensitiveRoutes?: true;
  readonly trailingSlash?: true;
  readonly skipTrailingSlashRedirect?: true;
}

/** The tables of a build of these rules, as the bundle holds them. */
export async function tablesOf(rules: Rules, settings: Settings = {}): Promise<Tables> {
  const { basePath = '', caseSensitiveRoutes, trailingSlash, skipTrailingSlashRedirect } = settings;
  const experimental = { caseSensitiveRoutes };
  const config = { basePath, experimental, trailingSlash, skipTrailingSlashRedirect };
  const { headers = [], redirects = [], rewrites = [] } = rules;
  const distDir = await mkdtemp(path.join(tmpdir(), 'upwind-routing-rules-'));
  await writeFile(
    path.join(distDir, 'routes-manifest.json'),
    JSON.stringify({
      headers,
      redirects: redirects.map((rule) => ({ statusCode: 307, ...rule })),
      rewrites: { beforeFiles: rewrites, afterFiles: [], fallback: [] },
    }),
  );
  const routing = {
    beforeMiddleware: [
      ...headers.map((rule) => handed('headers', rule)),
      ...redirects.map((rule) => handed('redirects', rule)),
    ],
    beforeFiles: rewrites.map((rule) => handed('rewrites', rule)),
    afterFiles: [],
    fallback: [],
    onMatch: [],
  };
  const ctx = { config, distDir, projectDir } as unknown as Parameters<typeof rulesAsRead>[1];
  const read = await rulesAsRead(routing as unknown as Parameters<typeof rulesAsMatched>[0], ctx);
  return rulesAsMatched(read, ctx);
}

export interface Asked {
  readonly path: string;
  readonly host?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export function urlOf(asked: Asked): URL {
  return new URL(asked.path, `https://${asked.host ?? 'www.example.com'}`);
}

/** What the router comes to for a request under these rules. */
export async function routed(
  rules: Rules,
  asked: Asked,
  settings: Settings = {},
): Promise<ResolveRoutesResult> {
  const { basePath = '' } = settings;
  const tables = await tablesOf(rules, settings);
  return resolveRoutes({
    url: urlOf(asked),
    buildId: 'build',
    basePath,
    headers: new Headers(asked.headers),
    requestBody: new ReadableStream(),
    pathnames: ['/', '/page', '/dyn/[id]'],
    routes: {
      beforeMiddleware: routingRoutes(tables.beforeMiddleware),
      middlewareMatchers: [],
      beforeFiles: routingRoutes(tables.beforeFiles),
      afterFiles: [],
      dynamicRoutes: [
        { sourceRegex: '^/dyn/(?<nxtPid>[^/]+?)(?:/)?$', destination: '/dyn/[id]?nxtPid=$nxtPid' },
      ],
      onMatch: [],
      fallback: [],
    },
    invokeMiddleware: () => Promise.resolve({}),
  });
}

/** Where a rule sends a request, as Next.js's own server reads the two. */
export interface Sent {
  readonly pathname: string;
  readonly query: Readonly<Record<string, unknown>>;
}

/** Where `next start` sends a request by a rule, which holds for it. */
export function sentByNext(rule: Written, asked: Asked, redirect: boolean): Sent {
  const url = urlOf(asked);
  const query = Object.fromEntries(url.searchParams);
  const params = getPathMatch(rule.source, {
    strict: true,
    removeUnnamedParams: true,
    // As `buildCustomRoute` does for a rule of `next.config`'s own (`router-utils/filesystem.ts`).
    regexModifier: (regex) => modifyRouteRegex(regex, redirect ? ['/_next'] : undefined),
    sensitive: false,
  })(url.pathname);
  const cookies = Object.fromEntries(
    (asked.headers?.['cookie'] ?? '').split('; ').map((pair) => pair.split('=')),
  ) as Record<string, string>;
  const conditions = matchHas({ headers: { ...asked.headers, host: url.host }, cookies }, query, [
    ...(rule.has ?? []),
  ] as unknown as Parameters<typeof matchHas>[2]);
  if (params === false || conditions === false) {
    throw new Error('the rule does not hold for the request');
  }
  const { parsedDestination } = prepareDestination({
    appendParamsToQuery: !redirect,
    destination: rule.destination ?? '',
    params: { ...params, ...conditions },
    query,
  });
  const { pathname } = parsedDestination;
  return {
    pathname: redirect ? normalizeRepeatedSlashes(pathname) : pathname,
    query: parsedDestination.query,
  };
}

/** A query's values as a URL says them. */
export function queryOf(
  query: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(query ?? {}).map(([name, value]) => [name, String(value)]),
  );
}
