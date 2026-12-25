import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { NEXT_RESUME_HEADER } from '@stayingupwind/core/request';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import type { IncomingRequest } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite, type Site } from './helpers/site.ts';

/**
 * The scheme a visitor came over, as the application is told it. Cloudflare hands a Worker plain
 * HTTP as it hands it HTTPS, so an application that sends the one on to the other — by a rule of
 * `next.config` on `x-forwarded-proto`, or in its middleware — has to be told which it was.
 */

const MIDDLEWARE = 'site-middleware';
const SCHEMES = ['http', 'https'] as const;
type Scheme = (typeof SCHEMES)[number];

/** A navigation of a visitor who came over `scheme`. */
function visit(scheme: Scheme, path: string): IncomingRequest {
  const request = navigation(path);
  const url = new URL(request.url);
  url.protocol = scheme;
  return new Request(url, request);
}

/** What a Function was asked, as far as the scheme goes: its URL, and the header that names it. */
interface Asked {
  readonly script: string;
  readonly url: string;
  readonly proto: string | null;
  readonly resumed: boolean;
}

async function served(
  site: Site,
  request: IncomingRequest,
  answer: () => Response,
  manifest: ProjectManifest = site.manifest,
): Promise<{ readonly response: Response; readonly body: string; readonly asked: Asked[] }> {
  const asked: Asked[] = [];
  const ctx = createExecutionContext();
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: standaloneRuntime(env, {
        memory: createEdgeMemory(() => Date.now()),
        dispatchApp: (script, { url, headers }) => {
          asked.push({
            script,
            url,
            proto: headers.get('x-forwarded-proto'),
            resumed: headers.has(NEXT_RESUME_HEADER),
          });
          return Promise.resolve(
            script === MIDDLEWARE
              ? new Response(null, { headers: { 'x-middleware-next': '1' } })
              : answer(),
          );
        },
      }),
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: { ...site.pointer.app!, middlewareScriptName: MIDDLEWARE },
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
  return { response, body, asked };
}

describe('the scheme a visitor came over', () => {
  it.each(SCHEMES)(
    'is what the middleware and the application are asked under: %s',
    async (scheme) => {
      const site = await seedSite({ document: pprDocument() });
      const { asked } = await served(
        site,
        visit(scheme, '/api/start?a=1'),
        () => new Response('ok'),
        {
          ...site.manifest,
          middleware: { matchers: [{ sourceRegex: '^/.*$' }] },
        },
      );
      const url = `${scheme}://site.example/api/start?a=1`;

      expect(asked).toStrictEqual([
        { script: MIDDLEWARE, url, proto: scheme, resumed: false },
        { script: 'site-app', url, proto: scheme, resumed: false },
      ]);
    },
  );

  it.each(SCHEMES)('is what a stored shell is resumed under: %s', async (scheme) => {
    const document = pprDocument();
    const site = await seedSite({ document });
    const { body, asked } = await served(site, visit(scheme, '/'), () =>
      htmlResponse(document.suffix),
    );

    expect(body).toContain('Hello dynamic');
    expect(asked).toStrictEqual([
      { script: 'site-app', url: `${scheme}://site.example/`, proto: scheme, resumed: true },
    ]);
  });

  /** The header a client sends under the name says nothing: it is the URL's scheme that is told. */
  it.each([
    { scheme: 'http', claimed: 'https', redirected: true },
    { scheme: 'https', claimed: 'http', redirected: false },
  ] as const)(
    'decides a rule of next.config on x-forwarded-proto, whatever the client claims: $scheme',
    async ({ scheme, claimed, redirected }) => {
      const document = pprDocument();
      const site = await seedSite({
        document,
        reservedRoutes: [
          {
            sourceRegex: '^/.*$',
            beforeFiles: true,
            has: [{ type: 'header', key: 'x-forwarded-proto', value: '^http$' }],
          },
        ],
      });
      const request = visit(scheme, '/');
      request.headers.set('x-forwarded-proto', claimed);
      const { response, asked } = await served(site, request, () => {
        return redirected
          ? new Response(null, { status: 308, headers: { location: 'https://site.example/' } })
          : htmlResponse(document.suffix);
      });

      expect(response.status).toBe(redirected ? 308 : 200);
      expect(asked.map(({ proto, resumed }) => ({ proto, resumed }))).toStrictEqual([
        { proto: scheme, resumed: !redirected },
      ]);
    },
  );
});
