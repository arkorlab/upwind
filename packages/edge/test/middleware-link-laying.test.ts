import { sha256Hex } from '@stayingupwind/core/artifact';
import type { ImagesConfig } from '@stayingupwind/core/images';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import {
  HEADER_RULES_JUDGED_HEADER,
  HEADER_RULES_LEFT_HEADER,
  MIDDLEWARE_ONLY_HEADER,
} from '@stayingupwind/core/paas';
import { RSC_HEADER } from '@stayingupwind/core/request';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { blobObjectKey } from '@stayingupwind/host/storage';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * A `Link` a rule of `next.config` sets and one the middleware sets, on each kind of answer the edge
 * lays the middleware's on. Next.js's router collects the rule's, then keeps the middleware's in
 * place of it (`resolve-routes.ts`), and sets what it collected on the response
 * (`router-server.ts`). A page appends its own after that (`app-page-runtime.ts`); nothing else does.
 */

const HOST = 'site.example';
const DPL = 'dpl_site';
const SEGMENT = '/_tree';
const FILE = '/files/notes.txt';
const IMAGE = '/files/picture.png';
const FUNCTION = '/from-the-function';
const RULE = '</configured.js>; rel=preload; as=script';
const MIDDLEWARE = '</middleware.js>; rel=preload; as=script';
const PAGE = '</_next/static/media/font.woff2>; rel=preload; as="font"; crossorigin=""';
const CONFIG: ImagesConfig = {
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

type Kind =
  | 'document'
  | 'payload'
  | 'segment'
  | 'file'
  | 'image'
  | 'function'
  | 'earlier function'
  | 'unreachable function';

interface Example {
  readonly kind: Kind;
  /** What a rule of `next.config` on every path sets `Link` to, if anything. */
  readonly rule?: string | undefined;
  /** What the middleware sets it to, letting the request on. */
  readonly middleware?: string | undefined;
  /** The page's own: recorded with the document, or appended to the Function's answer. */
  readonly page?: string | undefined;
  /**
   * A manifest from before the headers held of a page were its render's alone
   * (`headersAsRendered`), whose rules may have been folded into them: one that says nothing of it,
   * or one of a build the edge did not route, which folded the rule into what each route was
   * recorded with as it was deployed (`foldedHeaderRules`), in place of the page's own.
   */
  readonly earlier?: 'unsaid' | 'folded';
}

function requestFor(kind: Kind): Request {
  switch (kind) {
    case 'document': {
      return navigation('/');
    }
    case 'payload':
    case 'segment': {
      return new Request(`https://${HOST}/`, {
        headers: {
          [RSC_HEADER]: '1',
          ...(kind === 'segment' && { 'next-router-segment-prefetch': SEGMENT }),
        },
      });
    }
    case 'file': {
      return new Request(`https://${HOST}${FILE}`, { headers: { accept: '*/*' } });
    }
    case 'image': {
      const query = new URLSearchParams({ url: IMAGE, w: '64', q: '75', dpl: DPL });
      return new Request(`https://${HOST}/_next/image?${query.toString()}`, {
        headers: { accept: 'image/webp', 'sec-fetch-dest': 'image' },
      });
    }
    case 'function':
    case 'earlier function':
    case 'unreachable function': {
      return navigation(FUNCTION);
    }
  }
}

/**
 * The Function's answer to a page it rendered: the page's own `Link`, and, as a runtime that leaves
 * the rules the edge judged to it says, that it left them. One from before that lays them itself,
 * over the page's, as it lays every routing header.
 */
function functionAnswer(example: Example, request: Request): Response {
  if (example.kind === 'unreachable function') {
    throw new TypeError('the Function cannot be reached');
  }
  const judged = request.headers.get(HEADER_RULES_JUDGED_HEADER) === '1';
  const earlier = example.kind === 'earlier function';
  const link = earlier ? (example.rule ?? example.page) : example.page;
  return htmlResponse('<p>rendered</p>', {
    headers: {
      ...(link !== undefined && { link }),
      ...(judged && !earlier && { [HEADER_RULES_LEFT_HEADER]: '1' }),
    },
  });
}

async function storedImage(): Promise<ProjectManifest['staticFiles']> {
  const bytes = concatBytes([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    encodeUtf8('a picture'),
  ]);
  const sha256 = await sha256Hex(bytes);
  await env.ARTIFACTS.put(blobObjectKey(sha256), bytes);
  return {
    [IMAGE]: {
      sha256,
      byteLength: bytes.byteLength,
      contentType: 'image/png',
      immutable: false,
      deploymentId: DPL,
    },
  };
}

async function served(example: Example): Promise<Response> {
  const document = pprDocument();
  const site = await seedSite({
    document,
    segments: { [SEGMENT]: 'the segment' },
    files: { [FILE]: 'the notes' },
    images: CONFIG,
  });
  const entry = site.manifest.routes['/'];
  if (entry === undefined) throw new Error('the fixture must have a root route');
  const folded = example.earlier === 'folded' && example.rule !== undefined;
  const recorded = folded ? example.rule : example.page;
  const rules =
    example.rule === undefined
      ? []
      : [
          {
            sourceRegex: '^/.*$',
            phase: 'beforeMiddleware' as const,
            headers: { link: example.rule },
          },
        ];
  const manifest: ProjectManifest = {
    ...site.manifest,
    deployment: { ...site.manifest.deployment, dplId: DPL },
    routes: {
      '/': {
        ...entry,
        headers: { ...entry.headers, ...(recorded !== undefined && { link: recorded }) },
        payload: entry.segments?.[SEGMENT],
      },
    },
    staticFiles: { ...site.manifest.staticFiles, ...(await storedImage()) },
    middleware: { matchers: [{ sourceRegex: '^/.*$' }] },
    reservedRoutes: [{ sourceRegex: `^${FUNCTION}$`, beforeFiles: true }],
    // `headers()` of `next.config`, ahead of the middleware. Every rule is in the manifest, so the
    // edge judges them for the Function it hands a request on to; or, folded, none is.
    ...(folded
      ? { headerRules: [], foldedHeaderRules: rules, dynamicRoutes: undefined }
      : { headerRules: rules, dynamicRoutes: [] }),
    ...(example.earlier === undefined && { headersAsRendered: true as const }),
  };
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: (_script, request) => {
      if (request.headers.get(MIDDLEWARE_ONLY_HEADER) === '1') {
        const link = example.middleware;
        const headers = { 'x-middleware-next': '1', ...(link !== undefined && { link }) };
        return Promise.resolve(new Response(null, { headers }));
      }
      try {
        return Promise.resolve(functionAnswer(example, request));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    transformImage: (body) => Promise.resolve({ contentType: 'image/webp', body }),
  });
  const request = requestFor(example.kind);
  const ctx = createExecutionContext();
  const response = await serveFromPointer(
    {
      request: request as Request<unknown, IncomingRequestCfProperties>,
      url: new URL(request.url),
      env,
      runtime,
      ctx,
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: { deploymentId: DPL, scriptName: 'site-app', middlewareScriptName: 'site-middleware' },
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

describe('a middleware’s Link beside a rule’s', () => {
  it.each([
    'document',
    'payload',
    'segment',
    'file',
    'image',
    'function',
    'earlier function',
    'unreachable function',
  ] as const)('goes out in place of the rule’s, on a %s', async (kind) => {
    const response = await served({ kind, rule: RULE, middleware: MIDDLEWARE });

    expect(response.headers.get('link')).toBe(MIDDLEWARE);
  });

  it.each(['document', 'function'] as const)(
    'goes out ahead of the page’s own, without the rule’s, on a %s',
    async (kind) => {
      const response = await served({ kind, rule: RULE, middleware: MIDDLEWARE, page: PAGE });

      expect(response.headers.get('link')).toBe(`${MIDDLEWARE}, ${PAGE}`);
    },
  );

  /**
   * On a manifest from before, a rule's may be what the page's own gave way to as the build was
   * deployed: it leaves nothing known to be the page's for the middleware's to go ahead of.
   */
  it.each(['unsaid', 'folded'] as const)(
    'goes out alone on a document of an earlier manifest a rule names one for: %s',
    async (earlier) => {
      const response = await served({
        kind: 'document',
        rule: RULE,
        middleware: MIDDLEWARE,
        page: PAGE,
        earlier,
      });

      expect(response.headers.get('link')).toBe(MIDDLEWARE);
    },
  );

  it.each(['document', 'function'] as const)(
    'goes out ahead of the page’s own where no rule names one, on a %s',
    async (kind) => {
      const response = await served({ kind, middleware: MIDDLEWARE, page: PAGE });

      expect(response.headers.get('link')).toBe(`${MIDDLEWARE}, ${PAGE}`);
    },
  );
});

describe('a rule’s Link where the middleware names none', () => {
  it.each([
    'document',
    'payload',
    'segment',
    'file',
    'image',
    'function',
    'unreachable function',
  ] as const)('goes out on a %s', async (kind) => {
    const response = await served({ kind, rule: RULE, middleware: undefined });

    expect(response.headers.get('link')).toBe(RULE);
  });

  it.each(['document', 'function'] as const)(
    'goes out ahead of the page’s own on a %s',
    async (kind) => {
      const response = await served({ kind, rule: RULE, page: PAGE });

      expect(response.headers.get('link')).toBe(`${RULE}, ${PAGE}`);
    },
  );

  /** What such a manifest records of the page may be the rule's own, which would go out twice. */
  it('goes out in place of what an earlier manifest records of the page', async () => {
    const response = await served({ kind: 'document', rule: RULE, page: PAGE, earlier: 'unsaid' });

    expect(response.headers.get('link')).toBe(RULE);
  });

  /** Next.js's router skips a middleware's empty header (`if (value)`, `resolve-routes.ts`). */
  it.each(['payload', 'file', 'image', 'unreachable function'] as const)(
    'stands where the middleware’s is empty, on a %s',
    async (kind) => {
      const response = await served({ kind, rule: RULE, middleware: '' });

      expect(response.headers.get('link')).toBe(RULE);
    },
  );

  it('stands ahead of the page’s own where the middleware’s is empty, on the Function’s answer', async () => {
    const response = await served({ kind: 'function', rule: RULE, middleware: '', page: PAGE });

    expect(response.headers.get('link')).toBe(`${RULE}, ${PAGE}`);
  });
});
