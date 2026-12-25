import type { ImagesConfig } from '@stayingupwind/core/images';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { EDGE_DEBUG_HEADER } from '@stayingupwind/core/request';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import type { IncomingRequest } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * An application with `i18n`: `next build` writes every rule of `next.config` and every matcher of a
 * middleware behind a locale, and Next.js's router matches a request that names none behind the
 * default one (`resolve-routes.js`, 16.5). A request for a file and one for a page are held to them
 * alike, before the edge sends either.
 */
const LOCALE = String.raw`(?:\/(en|ja))`;
/** What `getMiddlewareMatchers` puts in front of a matcher's source with `i18n`. */
const MATCHER_LOCALE = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))`;
/** `matcher: ['/members.txt', '/pic.png']`, as it is compiled. */
const MATCHERS = [
  { sourceRegex: String.raw`${MATCHER_LOCALE}\/members\.txt(\.json)?[\/#\?]?$` },
  { sourceRegex: String.raw`${MATCHER_LOCALE}\/pic\.png(\.json)?[\/#\?]?$` },
];
/** The default one of a middleware that names none. */
const EVERY_PATH = [{ sourceRegex: '^/.*$' }];
const SESSION = { type: 'cookie' as const, key: 'session' };
const BETA = { type: 'cookie' as const, key: 'beta' };

const IMAGES: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  dangerouslyAllowLocalIP: false,
  sizes: [64],
  qualities: [75],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 1_000_000,
  remotePatterns: [],
  domains: [],
  localPatterns: [{ pathname: '^.*$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};

/** An application that sends a visitor of the root to the locale they prefer, as by default. */
const DETECTING = { matchers: EVERY_PATH, detectsLocale: true as const };

interface Application {
  readonly matchers?: NonNullable<ProjectManifest['middleware']>['matchers'];
  readonly detectsLocale?: true;
}

/** What the site answers, and which of its Workers the edge asked for it. */
async function asked(
  path: string,
  headers: Readonly<Record<string, string>> = {},
  { matchers = MATCHERS, ...detection }: Application = {},
) {
  const document = pprDocument();
  const site = await seedSite({
    document,
    pathname: '/ja/members',
    images: IMAGES,
    files: {
      '/members.txt': 'for members',
      '/pic.png': 'the picture',
      '/report.txt': 'a report',
      '/open.txt': 'for anyone',
    },
    localeRouting: { basePath: '', locales: ['en', 'ja'], defaultLocale: 'en', ...detection },
    reservedRoutes: [
      {
        sourceRegex: String.raw`^${LOCALE}\/members(?:\/)?$`,
        missing: [SESSION],
        beforeFiles: true,
      },
      { sourceRegex: String.raw`^${LOCALE}\/report\.txt(?:\/)?$`, beforeFiles: true },
    ],
    headerRules: [
      {
        sourceRegex: String.raw`^${LOCALE}\/open\.txt(?:\/)?$`,
        has: [BETA],
        headers: { 'X-Beta': 'in $1' },
      },
    ],
  });
  const manifest: ProjectManifest = { ...site.manifest, middleware: { matchers } };
  const dispatched: string[] = [];
  const request: IncomingRequest = path.startsWith('/_next/image')
    ? new Request(`https://site.example${path}`, { headers: { accept: 'image/webp', ...headers } })
    : navigation(path, { headers });
  const ctx = createExecutionContext();
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: standaloneRuntime(env, {
        memory: createEdgeMemory(() => Date.now()),
        dispatchApp: (script) => {
          dispatched.push(script);
          return Promise.resolve(
            script === 'site-middleware'
              ? new Response('sign in', { status: 401 })
              : new Response(document.suffix, { headers: { 'content-type': 'text/html' } }),
          );
        },
        transformImage: () => {
          return Promise.resolve({
            contentType: 'image/webp',
            body: new Blob(['a smaller picture']).stream(),
          });
        },
      }),
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: {
          deploymentId: 'dpl_site',
          scriptName: 'site-app',
          middlewareScriptName: 'site-middleware',
        },
      },
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    },
    {
      manifestLookup: Promise.resolve({ kind: 'found', value: manifest }),
      policyLookup: Promise.resolve({
        kind: 'found',
        source: 'exact',
        policy: DEFAULT_DELIVERY_POLICY,
      }),
    },
  );
  const body = await response.text();
  await waitOnExecutionContext(ctx);
  return { response, body, dispatched, debug: response.headers.get(EDGE_DEBUG_HEADER) ?? '' };
}

describe('a site whose application has i18n', () => {
  it.each([
    { path: '/members.txt', answered: 'sign in' },
    { path: '/pic.png', answered: 'sign in' },
    // What Next.js's optimizer says of a source that is refused, under the refusal's status.
    { path: '/_next/image?url=%2Fpic.png&w=64&q=75', answered: 'internal response is invalid' },
  ])('asks its middleware before it sends $path', async ({ path, answered }) => {
    const { response, body, dispatched } = await asked(path);

    expect(response.status).toBe(401);
    expect(body).toContain(answered);
    expect(dispatched).toStrictEqual(['site-middleware']);
  });

  it('sends a file no matcher and no rule names without asking a Worker', async () => {
    const { response, body, dispatched } = await asked('/open.txt');

    expect(response.status).toBe(200);
    expect(body).toBe('for anyone');
    expect(response.headers.get('x-beta')).toBeNull();
    expect(dispatched).toStrictEqual([]);
  });

  it('sets on a file what a rule with a condition sets there, for a request it holds of', async () => {
    const { response, dispatched } = await asked('/open.txt', { cookie: 'beta=1' });

    expect(response.headers.get('x-beta')).toBe('in en');
    expect(dispatched).toStrictEqual([]);
  });

  it('leaves a file a redirect claims to the Function, which answers the redirect', async () => {
    const { body, dispatched, debug } = await asked('/report.txt');

    expect(body).not.toBe('a report');
    expect(debug).toContain('passthrough');
    expect(dispatched).toStrictEqual(['site-app']);
  });

  it('leaves a page to the Function only for the requests a redirect claims', async () => {
    const signedOut = await asked('/ja/members');
    const signedIn = await asked('/ja/members', { cookie: 'session=1' });

    expect(signedOut.debug).toContain('passthrough');
    expect(signedIn.debug).toContain('shell');
  });

  /** Next.js answers the redirect to it before it runs anything, and the Function does. */
  it.each([
    { path: '/', headers: { 'accept-language': 'ja' }, workers: ['site-app'] },
    { path: '/', headers: { cookie: 'NEXT_LOCALE=ja' }, workers: ['site-app'] },
    { path: '/', headers: { 'accept-language': 'en' }, workers: ['site-middleware'] },
    { path: '/ja', headers: { 'accept-language': 'en' }, workers: ['site-middleware'] },
  ])('asks $workers for $path, sent with $headers', async ({ path, headers, workers }) => {
    const { dispatched } = await asked(path, headers, DETECTING);

    expect(dispatched).toStrictEqual(workers);
  });

  it('asks its middleware for the root where the application detects no locale', async () => {
    const { dispatched } = await asked('/', { 'accept-language': 'ja' }, { matchers: EVERY_PATH });

    expect(dispatched).toStrictEqual(['site-middleware']);
  });
});
