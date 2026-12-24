import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * A middleware may name the page it rewrites to with a slash after it (`new URL('/news/', url)`).
 * Next.js takes the slash off before it looks for the page, and the edge serves the page it holds.
 */

const PAGE = '/news';

type Slashes = Pick<ProjectManifest, 'routesAsWritten' | 'staticFileTrailingSlash'>;

/** The answer to `/`, which the middleware rewrites to `target`, and what was asked of each script. */
async function rewritten(target: string, slashes: Slashes) {
  const document = pprDocument('the completion');
  const site = await seedSite({ document, pathname: PAGE });
  const manifest: ProjectManifest = {
    ...site.manifest,
    middleware: { matchers: [{ sourceRegex: '^/$' }] },
    ...slashes,
  };
  const request = navigation('/');
  const ctx = createExecutionContext();
  const asked: string[] = [];
  const middleware = new Response(null, {
    headers: { 'x-middleware-rewrite': new URL(target, request.url).href },
  });
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: standaloneRuntime(env, {
        dispatchApp: (script, sent) => {
          asked.push(`${script} ${new URL(sent.url).pathname}`);
          return Promise.resolve(
            script === 'site-middleware' ? middleware : htmlResponse(document.suffix),
          );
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
  return { status: response.status, body, asked, shell: document.shellText };
}

describe('a middleware rewrite to a page written with a slash after it', () => {
  it('is served the page from its shell', async () => {
    const plain = await rewritten(PAGE, { routesAsWritten: true });
    const { status, body, asked, shell } = await rewritten(`${PAGE}/`, { routesAsWritten: true });

    expect(status).toBe(200);
    expect(body).toContain(shell);
    expect(body).toBe(plain.body);
    expect(asked).toStrictEqual(plain.asked);
    expect(asked).toStrictEqual(['site-middleware /', `site-app ${PAGE}`]);
  });

  /**
   * An application that keeps its pages behind the slash, or has no redirect take it off, has the
   * page under both spellings; and a deployment from before its Functions took the slash off routes
   * the path as it is handed one.
   */
  it.each<[string, Slashes]>([
    ['with pages under both spellings', { routesAsWritten: true, staticFileTrailingSlash: true }],
    ['from before', {}],
  ])('is handed on as written for a deployment %s', async (_, slashes) => {
    const { asked } = await rewritten(`${PAGE}/`, slashes);

    expect(asked).toStrictEqual(['site-middleware /', `site-app ${PAGE}/`]);
  });
});
