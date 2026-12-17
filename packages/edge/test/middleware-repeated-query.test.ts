import type { MiddlewareMatcher, ProjectManifest } from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * GHSA-v3w4-h9c5-whmh, at the edge: a page it holds is guarded by a middleware whose matcher asks
 * for a query key. A request that repeats the key is the middleware's to answer wherever any of the
 * values asks for it, and the page is served past it only where every one of them allows that.
 */

const MIDDLEWARE = 'site-middleware';
const HAS: MiddlewareMatcher = {
  sourceRegex: '^/guarded$',
  has: [{ type: 'query', key: 'resource', value: 'private' }],
};
const MISSING: MiddlewareMatcher = {
  sourceRegex: '^/guarded$',
  missing: [{ type: 'query', key: 'resource', value: 'public' }],
};

/** The guarded page asked for with `query`: what is answered, and whether the middleware ran. */
async function asked(matcher: MiddlewareMatcher, query: string) {
  const document = pprDocument();
  const site = await seedSite({ document, pathname: '/guarded' });
  const manifest: ProjectManifest = { ...site.manifest, middleware: { matchers: [matcher] } };
  let ran = false;
  const request = navigation(`/guarded${query}`);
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
          if (script === MIDDLEWARE) {
            ran = true;
            return Promise.resolve(new Response('denied', { status: 401 }));
          }
          return Promise.resolve(htmlResponse(document.suffix));
        },
      }),
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: {
          deploymentId: 'dpl_site',
          scriptName: 'site-app',
          middlewareScriptName: MIDDLEWARE,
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
  await response.text();
  await waitOnExecutionContext(ctx);
  return { ran, status: response.status };
}

describe('a page whose middleware asks for a query key the request repeats', () => {
  it.each([
    { query: '?resource=private&resource=public' },
    { query: '?resource=public&resource=private' },
    { query: '?resource=public&%72esource=private' },
  ])('is the middleware’s to answer: $query', async ({ query }) => {
    for (const matcher of [HAS, MISSING]) {
      await expect(asked(matcher, query)).resolves.toStrictEqual({ ran: true, status: 401 });
    }
  });

  it('is served where every value allows the middleware to be passed over', async () => {
    for (const matcher of [HAS, MISSING]) {
      await expect(asked(matcher, '?resource=public&resource=public')).resolves.toStrictEqual({
        ran: false,
        status: 200,
      });
    }
  });
});
