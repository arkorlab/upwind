import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * A Proxy's `Link` on a document the edge composes beside the document's own preloads, as Next.js
 * sends them: its router sets the Proxy's before the page renders, and the page appends its own
 * after it (`router-server.ts`, `app-page-runtime.ts`; `proxy-link-header-cache-revalidation`).
 */

const NOW = 1_800_000_000_000;
const PRELOAD = '</_next/static/media/font.woff2>; rel=preload; as="font"; crossorigin=""';
const ALTERNATE =
  '</ru>; rel="alternate"; hreflang="ru", </>; rel="alternate"; hreflang="x-default"';

async function served(middlewareHeaders: Readonly<Record<string, string>>): Promise<Response> {
  const document = pprDocument();
  const site = await seedSite({ document });
  const entry = site.manifest.routes['/'];
  if (entry === undefined) throw new Error('the fixture must have a root route');
  const manifest = {
    ...site.manifest,
    routes: { '/': { ...entry, headers: { ...entry.headers, link: PRELOAD } } },
    middleware: { matchers: [{ sourceRegex: '^/$' }] },
  };
  const runtime = standaloneRuntime(env, {
    now: () => NOW,
    memory: createEdgeMemory(() => NOW),
    dispatchApp: (script) => {
      return Promise.resolve(
        script === 'site-middleware'
          ? new Response(null, { headers: { 'x-middleware-next': '1', ...middlewareHeaders } })
          : htmlResponse(document.suffix),
      );
    },
  });
  const ctx = createExecutionContext();
  const request = navigation('/');
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      runtime,
      ctx,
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
  await response.arrayBuffer();
  await waitOnExecutionContext(ctx);
  return response;
}

describe('a middleware’s Link on a document the edge composes', () => {
  it('goes out ahead of the document’s own preloads, not in their place', async () => {
    const response = await served({ link: ALTERNATE, 'x-robots-tag': 'noindex' });

    expect({
      status: response.status,
      link: response.headers.get('link'),
      robots: response.headers.get('x-robots-tag'),
    }).toStrictEqual({ status: 200, link: `${ALTERNATE}, ${PRELOAD}`, robots: 'noindex' });
  });

  it('leaves the document’s own where the middleware set none', async () => {
    const response = await served({});

    expect(response.headers.get('link')).toBe(PRELOAD);
  });
});
