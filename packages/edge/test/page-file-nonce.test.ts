import type { HeaderRule, ProjectManifest } from '@stayingupwind/core/manifest';
import { EDGE_DEBUG_HEADER } from '@stayingupwind/core/request';
import { DEFAULT_DELIVERY_POLICY, type EdgePointer } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * A page Next.js wrote as a file — one of the Pages Router that asks for no data, an error page —
 * in a project that handed CSP nonces over: its scripts are the build's, so the edge names them, as
 * it does those of a prerendered document. HTML of `public/` is whoever's wrote it.
 */

const CSP = 'content-security-policy';
const REPORT_ONLY = 'content-security-policy-report-only';
const HTML = 'text/html; charset=utf-8';
const POLICY = "script-src 'self'";
const NONCE = /'nonce-([\w+/]{22}==)'/u;
const PAGE =
  '<!DOCTYPE html><html><head><script src="/_next/static/chunks/main.js" defer=""></script></head>' +
  '<body><h1>About</h1><script id="__NEXT_DATA__" type="application/json">{}</script></body></html>';
const SCRIPTS = 2;

interface Visit {
  readonly init?: RequestInit;
  readonly pointer?: Partial<EdgePointer>;
  readonly rules?: Readonly<Record<string, string>>;
  /** What the middleware answers with, where the application has one. */
  readonly middleware?: Readonly<Record<string, string>>;
}

interface Visited {
  readonly response: Response;
  readonly body: string;
  /** The nonce the enforcing policy names. */
  readonly nonce: string | undefined;
}

const TEXT_FILE = '/notes.txt';
/** Names rewrites answer: one with a page, and one with HTML of `public/`. */
const PAGE_ALIAS = '/who';
const HTML_ALIAS = '/welcome';

/**
 * The application's files, those that are HTML typed as the adapter types them, and those a rewrite
 * names described as a deploy describes them.
 */
function typed(manifest: ProjectManifest): ProjectManifest {
  const staticFiles = { ...manifest.staticFiles };
  for (const [name, file] of Object.entries(staticFiles)) {
    staticFiles[name] = name === TEXT_FILE ? file : { ...file, contentType: HTML };
  }
  const page = staticFiles[PAGE_ALIAS];
  const html = staticFiles[HTML_ALIAS];
  if (page !== undefined && html !== undefined) {
    staticFiles[PAGE_ALIAS] = { ...page, status: 200, page: true };
    staticFiles[HTML_ALIAS] = { ...html, status: 200 };
  }
  return { ...manifest, staticFiles };
}

async function visited(path: string, options: Visit = {}): Promise<Visited> {
  const everywhere: HeaderRule = {
    sourceRegex: '^/.*$',
    headers: options.rules ?? { [CSP]: POLICY },
  };
  const site = await seedSite({
    document: pprDocument(),
    files: {
      '/404': PAGE,
      '/about': PAGE,
      '/docs/v1.0': PAGE,
      '/embed.html': PAGE,
      [PAGE_ALIAS]: PAGE,
      [HTML_ALIAS]: PAGE,
      [TEXT_FILE]: PAGE,
    },
    headerRules: [everywhere],
  });
  const { middleware } = options;
  const manifest: ProjectManifest = {
    ...typed(site.manifest),
    ...(middleware !== undefined && { middleware: { matchers: [{ sourceRegex: '^/.*$' }] } }),
  };
  const decided = { 'x-middleware-next': '1', ...middleware };
  const request = navigation(path, options.init);
  const ctx = createExecutionContext();
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: standaloneRuntime(env, {
        memory: createEdgeMemory(() => Date.now()),
        dispatchApp: () => Promise.resolve(new Response(null, { headers: decided })),
      }),
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        cspNonce: true,
        cspNonceMode: 'enforce',
        ...(middleware !== undefined && {
          app: {
            deploymentId: 'dpl_site',
            scriptName: 'site-app',
            middlewareScriptName: 'site-middleware',
          },
        }),
        ...options.pointer,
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
  const [, nonce] = NONCE.exec(response.headers.get(CSP) ?? '') ?? [];
  return { response, body, nonce };
}

/** How many elements of `html` carry `nonce`. */
function named(html: string, nonce: string | undefined): number {
  return html.split(` nonce="${nonce}"`).length - 1;
}

describe('a page Next.js wrote as a file, in a project that handed nonces over', () => {
  it.each([
    ['/about', 200],
    ['/docs/v1.0', 200],
    [PAGE_ALIAS, 200],
    ['/404', 404],
  ])('goes out with a nonce of its own on each script: %s', async (path, status) => {
    const { response, body, nonce } = await visited(path);
    const again = await visited(path);

    expect(response.status).toBe(status);
    expect(response.headers.get(CSP)).toBe(`script-src 'self' 'nonce-${nonce}'`);
    expect(named(body, nonce)).toBe(SCRIPTS);
    expect(body.replaceAll(` nonce="${nonce}"`, '')).toBe(PAGE);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toMatch(/^static;src=r2;.*;csp=nonce$/u);
    expect(again.nonce).not.toBe(nonce);
  });

  /** They name the bytes in storage, and a browser that kept a page kept another answer's nonce. */
  it('says nothing of the stored bytes, and answers no request for a part of them', async () => {
    const stored = await visited('/about', { pointer: { cspNonce: false } });
    const etag = stored.response.headers.get('etag') ?? '';
    const conditional = await visited('/about', { init: { headers: { 'if-none-match': etag } } });
    const ranged = await visited('/about', { init: { headers: { range: 'bytes=0-9' } } });

    expect(etag).not.toBe('');

    for (const { response, body, nonce } of [conditional, ranged]) {
      expect(response.status).toBe(200);
      expect(named(body, nonce)).toBe(SCRIPTS);
      expect(
        ['etag', 'content-length', 'last-modified'].map((name) => response.headers.get(name)),
      ).toStrictEqual([null, null, null]);
    }
  });

  it('is one visitor’s, and a HEAD of it nobody’s, whatever a rule says of keeping it', async () => {
    const rules = { [CSP]: POLICY, 'cache-control': 'public, max-age=60' };
    const page = await visited('/about', { rules });
    const head = await visited('/about', { rules, init: { method: 'HEAD' } });

    expect(page.response.headers.get('cache-control')).toBe('private, max-age=60');
    expect(head.response.headers.get('cache-control')).toBe('private, no-store');
    expect([head.body, head.nonce]).toStrictEqual(['', expect.any(String)]);
  });

  it('tries the policy the project asked to try', async () => {
    const { response, body } = await visited('/about', {
      pointer: { cspNonceMode: 'report-only', cspStrictDynamic: true },
    });
    const tried = response.headers.get(REPORT_ONLY);
    const [, nonce] = NONCE.exec(tried ?? '') ?? [];

    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(tried).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    expect(named(body, nonce)).toBe(SCRIPTS);
  });

  /** A middleware that mints nonces can name none in a page the build wrote. */
  it('takes the place of a nonce the middleware names', async () => {
    const minted = "script-src 'nonce-b3duIG5vbmNlIG9mIHRoZQ=='";
    const { response, body, nonce } = await visited('/about', { middleware: { [CSP]: minted } });

    expect(response.headers.get(CSP)).toBe(`script-src 'nonce-${nonce}'`);
    expect(nonce).not.toBe('b3duIG5vbmNlIG9mIHRoZQ==');
    expect(named(body, nonce)).toBe(SCRIPTS);
  });

  it.each([
    ['no policy asks for one', "frame-ancestors 'none'", {}],
    ['the policy lets no script run', "script-src 'none'", {}],
    ['a rule says the bytes are in a coding', POLICY, { 'content-encoding': 'x-own' }],
  ])('goes out as it is where %s', async (_what, policy, others) => {
    const { response, body } = await visited('/about', { rules: { [CSP]: policy, ...others } });

    expect(response.headers.get(CSP)).toBe(policy);
    expect(response.headers.has('etag')).toBe(true);
    expect(body).toBe(PAGE);
  });
});

describe('any other file, in a project that handed nonces over', () => {
  it.each(['/embed.html', HTML_ALIAS, TEXT_FILE])('goes out as it is: %s', async (path) => {
    const { response, body } = await visited(path);

    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(response.headers.has('etag')).toBe(true);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).not.toContain('csp=nonce');
    expect(body).toBe(PAGE);
  });
});
