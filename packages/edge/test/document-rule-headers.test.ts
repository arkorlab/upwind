import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { MIDDLEWARE_ONLY_HEADER } from '@stayingupwind/core/paas';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * What the rules of `next.config` set on a document the edge composes. The application's router sets
 * every one of them on whatever answers the path, and a resume is answered without them, so the edge
 * lays every one but what describes the bytes it sends itself.
 */

const APP = { deploymentId: 'dpl_site', scriptName: 'site-app' };
const DOCUMENT = pprDocument();
const WHOLE = `${DOCUMENT.shellText}${DOCUMENT.suffixText}`;

interface Example {
  readonly rule: Readonly<Record<string, string>>;
  /** Whether the build finished the document, so that no resume follows it. */
  readonly complete: boolean;
  /** What the middleware sets as it lets the request on; none, no middleware. */
  readonly middleware?: Readonly<Record<string, string>>;
}

async function served(example: Example): Promise<Response> {
  const site = await seedSite({
    document: example.complete
      ? { ...DOCUMENT, shell: new TextEncoder().encode(WHOLE), shellText: WHOLE }
      : DOCUMENT,
  });
  const entry = site.manifest.routes['/'];
  if (entry === undefined) throw new Error('the fixture must have a root route');
  const manifest: ProjectManifest = {
    ...site.manifest,
    routes: {
      '/': {
        ...entry,
        ...(example.complete && {
          cache: {
            entryId: 'a'.repeat(64),
            kind: 'app-page' as const,
            delivery: 'complete' as const,
          },
        }),
      },
    },
    headerRules: [{ sourceRegex: '^/.*$', phase: 'beforeMiddleware', headers: example.rule }],
    dynamicRoutes: [],
    ...(example.middleware !== undefined && {
      middleware: { matchers: [{ sourceRegex: '^/.*$' }] },
    }),
  };
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: (_script, request) => {
      return Promise.resolve(
        request.headers.get(MIDDLEWARE_ONLY_HEADER) === '1'
          ? new Response(null, { headers: { 'x-middleware-next': '1', ...example.middleware } })
          : htmlResponse(DOCUMENT.suffix),
      );
    },
  });
  const request = navigation('/');
  const ctx = createExecutionContext();
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      runtime,
      ctx,
      host: standaloneHost(env),
      pointer: { ...site.pointer, app: { ...APP, middlewareScriptName: 'site-middleware' } },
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
  const text = await response.clone().text();
  await waitOnExecutionContext(ctx);

  expect(response.headers.get('x-arkor-edge')).toMatch(/^shell;/u);
  expect(text).toBe(WHOLE);

  return response;
}

describe.each([
  { kind: 'a resume completes', complete: false },
  { kind: 'the build finished', complete: true },
])('the headers of a rule on a document $kind', ({ complete }) => {
  it('go out whatever their name', async () => {
    const { headers } = await served({
      complete,
      rule: {
        'Document-Policy': 'js-profiling',
        'Integrity-Policy': 'blocked-destinations=(script)',
        'Access-Control-Allow-Origin': 'https://partner.example',
        'X-Release': '42',
        Refresh: '30',
        'Permissions-Policy': 'camera=()',
      },
    });

    expect(headers.get('document-policy')).toBe('js-profiling');
    expect(headers.get('integrity-policy')).toBe('blocked-destinations=(script)');
    expect(headers.get('access-control-allow-origin')).toBe('https://partner.example');
    expect(headers.get('x-release')).toBe('42');
    expect(headers.get('refresh')).toBe('30');
    expect(headers.get('permissions-policy')).toBe('camera=()');
  });

  it('say nothing of the bytes, of the hop, or of the edge’s own account', async () => {
    const { headers } = await served({
      complete,
      rule: {
        'Content-Encoding': 'gzip',
        'Content-Length': '1',
        'Content-Range': 'bytes 0-0/1',
        'Accept-Ranges': 'bytes',
        ETag: '"rule"',
        Location: '/elsewhere',
        Connection: 'X-Hop',
        'X-Hop': 'nominated',
        'Transfer-Encoding': 'chunked',
        'X-Arkor-Edge': 'forged',
        'CDN-Cache-Control': 'max-age=60',
      },
    });
    const names = [...headers.keys()];

    for (const name of [
      'content-encoding',
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'location',
      'connection',
      'x-hop',
      'transfer-encoding',
      'cdn-cache-control',
    ]) {
      expect(names).not.toContain(name);
    }

    expect(headers.get('cache-control')).toMatch(/^private, no-(?:cache|store)/u);
  });

  /** A rule's name may hold what the path captured, and a name no header can have fails no page. */
  it('leave off a name no header can have, and nothing beside it', async () => {
    const { headers } = await served({ complete, rule: { 'x-a/b': '1', 'x-kept': '2' } });

    expect(headers.get('x-kept')).toBe('2');
  });

  it('hold a cookie as a Function’s goes out, and the middleware’s beside it', async () => {
    const { headers } = await served({
      complete,
      rule: { 'Set-Cookie': 'rule=1; Path=/; Domain=elsewhere.example' },
      middleware: { 'set-cookie': 'middleware=1; Path=/', 'x-both': 'middleware' },
    });

    expect(headers.getSetCookie()).toStrictEqual(['rule=1; Path=/', 'middleware=1; Path=/']);
    expect(headers.get('x-both')).toBe('middleware');
  });
});
