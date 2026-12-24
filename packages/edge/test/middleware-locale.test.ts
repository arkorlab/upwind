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
 * A page the edge holds, in an application with `i18n`, guarded by a middleware. Next.js compiles
 * its matcher to ask for a locale and puts the default one in front of a path that names none:
 * tried on the path as it came, the matcher held for no such request, and the page was served with
 * the middleware never run.
 */

const MIDDLEWARE = 'site-middleware';
/** `matcher: '/members/:path*'`, as Next.js 16.5 compiles it for an application with `i18n`. */
const MEMBERS: MiddlewareMatcher = {
  sourceRegex: String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))\/members(?:\/((?:[^\/#\?]+?)(?:\/(?:[^\/#\?]+?))*))?(\.json|\.rsc|\.segments\/.+\.segment\.rsc)?[\/#\?]?$`,
};
type Locales = Pick<ProjectManifest, 'spelledPrefix' | 'staticFileLocales'>;
/** What every manifest of an application with `i18n` has said of its locales since 0.4.0. */
const LOCALES: Locales = {
  staticFileLocales: { basePath: '', locales: ['en'] },
  spelledPrefix: { basePath: '', locales: ['en', 'fr'] },
};

/** The page at `pathname`, asked for: what is answered, and whether the middleware ran. */
async function asked(pathname: string, locales: Locales = LOCALES) {
  const document = pprDocument();
  const site = await seedSite({ document, pathname });
  const manifest: ProjectManifest = {
    ...site.manifest,
    ...locales,
    middleware: { matchers: [MEMBERS] },
  };
  let ran = false;
  const request = navigation(pathname);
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

describe('a page whose middleware asks for a locale in front of its path', () => {
  it.each(['/members', '/members/team', '/fr/members'])(
    'is the middleware’s to answer: %s',
    async (pathname) => {
      await expect(asked(pathname)).resolves.toStrictEqual({ ran: true, status: 401 });
    },
  );

  it.each(['/about', '/fr/about', '/guides/members'])(
    'is served without it where the matcher covers no such page: %s',
    async (pathname) => {
      await expect(asked(pathname)).resolves.toStrictEqual({ ran: false, status: 200 });
    },
  );

  it('is tried on the path as it came in an application without i18n', async () => {
    await expect(asked('/members', {})).resolves.toStrictEqual({ ran: false, status: 200 });
    await expect(asked('/any/members', {})).resolves.toStrictEqual({ ran: true, status: 401 });
  });
});
