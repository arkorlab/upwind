import type { ImagesConfig } from '@stayingupwind/core/images';
import { EDGE_DEBUG_HEADER } from '@stayingupwind/core/request';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
import {
  GATE_ACCEPT_HEADER,
  GATE_ANSWER_HEADER,
  GATE_CAPTURE,
  GATE_CAPTURE_HEADER,
  GATE_METHOD_HEADER,
  GATE_PASS,
  GATE_ROUTE_HEADER,
  GATE_SCOPE_DOCUMENTS,
  GATE_SCOPE_HEADER,
  GATE_SHELL,
  GATE_SHELL_CONTENT_TYPE,
} from '@stayingupwind/host/bindings';
import type { EdgePointer } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EdgeGates, EdgeHost } from '../src/edge-host.ts';
import { GATE_TIMEOUT_MS } from '../src/handlers/gate.ts';
import { createEdgeMemory, type EdgeMemory } from '../src/memory/caches.ts';
import type { IncomingRequest } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { navigation, pprDocument, seedSite, type SiteOptions } from './helpers/site.ts';

/**
 * A request of a gated route by a method other than `GET` and `HEAD` — a Server Action's `POST`, a
 * form's, an `OPTIONS` — asked of the route's gate before the Function sees it (`handlers/gate.ts`),
 * with a probe that carries none of its body (`handlers/gate-probe.ts`): handed on whole where the
 * gate passes it, answered with the gate's own answer where it says anything else, and answered 503
 * where the gate cannot say, or answers with a shell no such request is served. A request at the
 * image optimizer's path by such a method is one too.
 */

const POST = '/posts/[slug]';
const POST_PATTERN = '^/posts/(?<slug>[^/]+?)(?:/)?$';
const GATE = 'checker';
const GATED: Omit<SiteOptions, 'document'> = {
  pathname: POST,
  dynamicRoutes: [{ sourceRegex: POST_PATTERN, route: POST, gated: POST }],
  gates: { [POST]: GATE },
  gatedPathnames: { [POST]: POST },
};
const UNGATED: Omit<SiteOptions, 'document'> = {
  pathname: POST,
  dynamicRoutes: [{ sourceRegex: POST_PATTERN, route: POST }],
};
const KEPT_SINCE = 'Fri, 16 Oct 2026 00:00:00 GMT';
/** What a Function answers, as one whose answer every cache may keep. */
const PUBLIC = 'public, max-age=60';
/** A body that arrives in pieces, as a client uploads one, a binary piece among them. */
const PIECES: readonly Uint8Array[] = [
  encodeUtf8('first piece;'),
  new Uint8Array([0, 255, 1, 254, 13, 10]),
  encodeUtf8('last piece'),
];
/** What says something of a body or of a stored copy, which no probe carries. */
const BODY_AND_VALIDATORS: readonly string[] = [
  'content-type',
  'content-length',
  'content-encoding',
  'content-language',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  'if-range',
  'range',
];

/** What a gate was handed: the request as it read it, and whether it carried a body at all. */
interface Asked {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: boolean;
}

/** A host's gates, each answering as `answer` does, and what each was asked. */
function gatesAnswering(answer: (asked: Asked) => Response | Promise<Response>): {
  readonly gates: EdgeGates;
  readonly asked: Asked[];
} {
  const asked: Asked[] = [];
  return {
    asked,
    gates: {
      answer: async (_name, request): Promise<Response> => {
        const seen = {
          method: request.method,
          url: request.url,
          headers: new Headers(request.headers),
          body: request.body !== null,
        };
        asked.push(seen);
        return answer(seen);
      },
    },
  };
}

function passing(headers: Readonly<Record<string, string>> = {}): Response {
  return new Response(null, { headers: { [GATE_ANSWER_HEADER]: GATE_PASS, ...headers } });
}

function hostWith(gates: EdgeGates | undefined): EdgeHost {
  return { ...standaloneHost(env), gates };
}

/** What the deployment's Function was handed: each request's method, path and body, read whole. */
interface Dispatched {
  readonly method: string;
  readonly pathname: string;
  readonly body: Uint8Array;
}

interface Routing {
  readonly site?: Omit<SiteOptions, 'document'>;
  readonly settings?: Partial<EdgePointer>;
  /** The isolate's memory, shared by the requests a test routes one after another. */
  readonly memory?: EdgeMemory;
}

/**
 * `request` routed by `host` from the pointer of the site seeded as `site` says, its fields
 * overridden by `settings`: its answer, and what the Function was handed, which answers each with a
 * word of its own that every cache may keep.
 */
async function routed(
  request: IncomingRequest,
  host: EdgeHost,
  { site = GATED, settings = {}, memory = createEdgeMemory(() => Date.now()) }: Routing = {},
): Promise<{
  readonly response: Response;
  readonly body: string;
  readonly dispatched: Dispatched[];
}> {
  const { pointer } = await seedSite({ document: pprDocument(), ...site });
  const dispatched: Dispatched[] = [];
  const runtime = standaloneRuntime(env, {
    memory,
    dispatchApp: async (_: string, handed: Request): Promise<Response> => {
      dispatched.push({
        method: handed.method,
        pathname: new URL(handed.url).pathname,
        body: new Uint8Array(await handed.arrayBuffer()),
      });
      return new Response('from the Function', { headers: { 'cache-control': PUBLIC } });
    },
  });
  const ctx = createExecutionContext();
  const response = await serveFromPointer({
    request,
    url: new URL(request.url),
    env,
    ctx,
    runtime,
    host,
    pointer: { ...pointer, ...settings },
    pointerMs: 0,
    privateDelivery: false,
    cspReportingPath: undefined,
  });
  const body = await response.text();
  await waitOnExecutionContext(ctx);
  return { response, body, dispatched };
}

/** A body streamed in `PIECES`, never all at once. */
function streamed(): ReadableStream<Uint8Array> {
  const pieces = [...PIECES];
  return new ReadableStream<Uint8Array>({
    pull(controller): void {
      const piece = pieces.shift();
      if (piece === undefined) {
        controller.close();
      } else {
        controller.enqueue(piece);
      }
    },
  });
}

/** A browser's form sent to a post by `method`, its body streamed, as a navigation of the page. */
function sent(method: string): IncomingRequest {
  const init: RequestInit & { duplex: 'half' } = {
    method,
    body: streamed(),
    duplex: 'half',
    headers: { 'next-action': 'abc123' },
  };
  return navigation('/posts/abc?tab=open', init);
}

describe('a request of a gated route by another method', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /**
   * The gate is asked with a `GET` of the request's URL, told the method it stands for, the visitor's
   * own headers on it — but none that describe a body it does not carry or a stored copy, and no
   * offer of a shell, which no such request is served.
   */
  it('asks its gate with a GET of the same URL that names the method and carries none of the body', async () => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));
    const request = navigation('/posts/abc?tab=open', {
      method: 'POST',
      body: 'form',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': '4',
        'content-encoding': 'identity',
        'content-language': 'en',
        'if-match': '"kept"',
        'if-none-match': '"kept"',
        'if-modified-since': KEPT_SINCE,
        'if-unmodified-since': KEPT_SINCE,
        'if-range': '"kept"',
        range: 'bytes=0-1',
        cookie: 'session=one',
        'next-action': 'abc123',
        // What a visitor says under the protocol's own names is never what its gate is told.
        [GATE_METHOD_HEADER]: 'GET',
      },
    });

    await routed(request, hostWith(gates));

    expect(
      asked.map((seen) => {
        return {
          method: seen.method,
          url: seen.url,
          body: seen.body,
          told: seen.headers.get(GATE_METHOD_HEADER),
          route: seen.headers.get(GATE_ROUTE_HEADER),
          shell: seen.headers.has(GATE_ACCEPT_HEADER),
        };
      }),
    ).toStrictEqual([
      {
        method: 'GET',
        url: 'https://site.example/posts/abc?tab=open',
        body: false,
        told: 'POST',
        route: POST,
        shell: false,
      },
    ]);

    const headers = asked[0]?.headers ?? new Headers();

    expect(
      ['cookie', 'next-action', 'sec-fetch-dest'].map((name) => headers.get(name)),
    ).toStrictEqual(['session=one', 'abc123', 'document']);
    expect(BODY_AND_VALIDATORS.filter((name) => headers.has(name))).toStrictEqual([]);
  });

  /** A `GET` asked as itself is told no method: the request it is handed says it. */
  it('tells its gate no method of a GET it is asked about as itself', async () => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));

    await routed(
      navigation('/posts/abc', { headers: { [GATE_METHOD_HEADER]: 'POST' } }),
      hostWith(gates),
    );

    expect(
      asked.map(({ method, headers }) => [method, headers.get(GATE_METHOD_HEADER)]),
    ).toStrictEqual([['GET', null]]);
  });

  /**
   * Where its gate passes the probe, the visitor's own request goes to the Function, its body as it
   * was sent — never read, copied or held for the gate — and its answer is kept from shared caches,
   * as an admitted read's is: the gate admitted this visitor alone.
   */
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'hands a %s its gate passes to the Function with its streamed body byte for byte',
    async (method) => {
      const { gates, asked } = gatesAnswering(() => passing());

      const { response, body, dispatched } = await routed(sent(method), hostWith(gates));

      expect(asked.map(({ headers }) => headers.get(GATE_METHOD_HEADER))).toStrictEqual([method]);
      expect(response.status).toBe(200);
      expect(body).toBe('from the Function');
      expect(response.headers.get('cache-control')).toBe('private, max-age=60');
      expect(dispatched.map((handed) => [handed.method, handed.pathname])).toStrictEqual([
        [method, '/posts/abc'],
      ]);
      expect(dispatched[0]?.body).toStrictEqual(concatBytes([...PIECES]));
    },
  );

  /** A capture is of a render a `GET` makes: asked beside a pass of a probe, it is the pass alone. */
  it('hands on a POST whose gate asks a capture beside its pass as it hands on any it passes', async () => {
    const { gates } = gatesAnswering(() => passing({ [GATE_CAPTURE_HEADER]: GATE_CAPTURE }));

    const { response, dispatched } = await routed(sent('POST'), hostWith(gates));

    expect(response.status).toBe(200);
    expect(dispatched.map((handed) => handed.method)).toStrictEqual(['POST']);
    expect(dispatched[0]?.body).toStrictEqual(concatBytes([...PIECES]));
  });

  /** Any other answer is the visitor's, as the gate gave it, kept nowhere; the Function is not asked. */
  it.each([
    ['a refusal', 403, null],
    ['a redirect to sign in', 302, 'https://site.example/login'],
  ])('answers the visitor with %s its gate answers', async (_, status, location) => {
    const { gates } = gatesAnswering(() => {
      return new Response(status === 403 ? 'revoked' : null, {
        status,
        headers: { 'x-said': 'no', ...(location !== null && { location }) },
      });
    });

    const { response, body, dispatched } = await routed(sent('POST'), hostWith(gates));

    expect(response.status).toBe(status);
    expect(body).toBe(status === 403 ? 'revoked' : '');
    expect(response.headers.get('location')).toBe(location);
    expect(response.headers.get('x-said')).toBe('no');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe(`gate;name=${GATE}`);
    expect(dispatched).toStrictEqual([]);
  });

  /** A shell is served as a navigation's document, which no request of another method is. */
  it('is answered that its gate is unavailable where the gate answers it with a shell', async () => {
    vi.spyOn(console, 'warn').mockReturnValue();
    const { gates } = gatesAnswering(() => {
      return new Response('a shell', {
        headers: { [GATE_ANSWER_HEADER]: GATE_SHELL, 'content-type': GATE_SHELL_CONTENT_TYPE },
      });
    });

    const { response, dispatched } = await routed(sent('POST'), hostWith(gates));

    expect(response.status).toBe(503);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe('error;reason=gate-shell-unserved');
    expect(dispatched).toStrictEqual([]);
  });

  /** Never handed on as though there were no gate. */
  it.each([
    ['where the host binds no gate', undefined],
    [
      'where its gate fails',
      {
        answer: (): Promise<Response> => Promise.reject(new Error('the gate broke')),
      } satisfies EdgeGates,
    ],
  ])('is answered that its gate is unavailable %s', async (_, gates) => {
    vi.spyOn(console, 'warn').mockReturnValue();

    const { response, dispatched } = await routed(sent('POST'), hostWith(gates));

    expect(response.status).toBe(503);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe('error;reason=gate-unavailable');
    expect(dispatched).toStrictEqual([]);
  });

  it('is answered that its gate is unavailable where its gate does not answer in time', async () => {
    vi.spyOn(console, 'warn').mockReturnValue();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { promise: reached, resolve: reach } = Promise.withResolvers<undefined>();
    const gates: EdgeGates = {
      answer: async (): Promise<Response> => {
        reach(undefined);
        return new Promise<Response>(() => {
          // Never answers.
        });
      },
    };

    const answering = routed(sent('POST'), hostWith(gates));
    await reached;
    await vi.advanceTimersByTimeAsync(GATE_TIMEOUT_MS);
    const { response, dispatched } = await answering;

    expect(response.status).toBe(503);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe('error;reason=gate-unavailable');
    expect(dispatched).toStrictEqual([]);
  });

  /**
   * A gate that said it decides documents alone lets the route's other reads go on unasked; a request
   * of another method is none of those, and is asked about every time.
   */
  it('asks its gate about a POST whatever the gate said before of deciding documents alone', async () => {
    const { gates, asked } = gatesAnswering(() =>
      passing({ [GATE_SCOPE_HEADER]: GATE_SCOPE_DOCUMENTS }),
    );
    const host = hostWith(gates);
    const memory = createEdgeMemory(() => Date.now());

    await routed(navigation('/posts/abc'), host, { memory });
    const payload: IncomingRequest = new Request('https://site.example/posts/abc', {
      headers: { rsc: '1' },
    });
    await routed(payload, host, { memory });
    await routed(sent('POST'), host, { memory });
    await routed(sent('POST'), host, { memory });

    expect(asked.map(({ headers }) => headers.get(GATE_METHOD_HEADER))).toStrictEqual([
      null,
      'POST',
      'POST',
    ]);
  });

  /**
   * An `OPTIONS` reaches the route's Function as any other method does, so it is asked about as one:
   * its gate is told the method, and the preflight's own headers, to admit a preflight it allows.
   */
  it.each([
    ['refused', (): Response => new Response('revoked', { status: 403 }), 403, []],
    ['passed', (): Response => passing(), 200, ['OPTIONS']],
  ])(
    'asks its gate about a CORS preflight, and is %s as the gate says',
    async (_, answer, status, handed) => {
      const { gates, asked } = gatesAnswering(answer);
      const preflight: IncomingRequest = new Request('https://site.example/posts/abc', {
        method: 'OPTIONS',
        headers: {
          origin: 'https://elsewhere.example',
          'access-control-request-method': 'PUT',
          'access-control-request-headers': 'content-type',
        },
      });

      const { response, dispatched } = await routed(preflight, hostWith(gates));

      expect(
        asked.map((seen) => [seen.method, seen.headers.get(GATE_METHOD_HEADER)]),
      ).toStrictEqual([['GET', 'OPTIONS']]);
      expect(asked[0]?.headers.get('origin')).toBe('https://elsewhere.example');
      expect(asked[0]?.headers.get('access-control-request-method')).toBe('PUT');
      expect(response.status).toBe(status);
      expect(dispatched.map((request) => request.method)).toStrictEqual(handed);
    },
  );

  /**
   * A pointer says its deployment is gated by either marker — the legacy `requiresGate` of version
   * one, or `hasGates` of version two — and either has the request wait for the manifest that says
   * which routes are.
   */
  it.each([
    ['the legacy requiresGate', { v: 1, requiresGate: true, hasGates: undefined }],
    ['hasGates', { v: 2, requiresGate: undefined, hasGates: true }],
    ['both', { v: 2, requiresGate: true, hasGates: true }],
  ] as const)('asks its gate about a POST of a pointer that says %s', async (_, settings) => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));

    const { response, dispatched } = await routed(sent('POST'), hostWith(gates), { settings });

    expect(asked).toHaveLength(1);
    expect(response.status).toBe(403);
    expect(dispatched).toStrictEqual([]);
  });
});

describe('a request of another method no gate is asked about', () => {
  /** A deployment that declares none never asks the host's gates anything, whatever the method. */
  it('hands a POST of a deployment that declares no gate to the Function with its body', async () => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));

    const { body, dispatched } = await routed(sent('POST'), hostWith(gates), {
      site: UNGATED,
    });

    expect(asked).toStrictEqual([]);
    expect(body).toBe('from the Function');
    expect(dispatched.map((handed) => [handed.method, handed.pathname])).toStrictEqual([
      ['POST', '/posts/abc'],
    ]);
    expect(dispatched[0]?.body).toStrictEqual(concatBytes([...PIECES]));
  });
});

const ALL = '/[...all]';
const ALL_PATTERN = '^/(?<all>.+?)(?:/)?$';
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
/** An optimizer `next/image` asks at a path of the application's own choosing. */
const ADVERTISED: ImagesConfig = { ...IMAGES, path: '/media/image' };
/** Every path the optimizer answers at, by both spellings of one trailing slash. */
const OPTIMIZER_PATHS = [
  ['Next.js’s own path', '/_next/image', IMAGES],
  ['Next.js’s own path, behind a slash', '/_next/image/', IMAGES],
  ['Next.js’s own path, another advertised', '/_next/image', ADVERTISED],
  ['Next.js’s own path behind a slash, another advertised', '/_next/image/', ADVERTISED],
  ['the advertised path', '/media/image', ADVERTISED],
  ['the advertised path, behind a slash', '/media/image/', ADVERTISED],
] as const;
/** An image request for a source no configuration allows, which the optimizer refuses in its words. */
const REFUSED_SOURCE = '?url=ftp%3A%2F%2Fimages.example%2Fa.png&w=64&q=75';
const REFUSED_BODY = '"url" parameter is invalid';

/** A catch-all at the root, gated or not, beside an optimizer: it matches the optimizer's paths. */
function caughtAll(images: ImagesConfig, gated: boolean): Omit<SiteOptions, 'document'> {
  return {
    pathname: ALL,
    images,
    dynamicRoutes: [{ sourceRegex: ALL_PATTERN, route: ALL, ...(gated && { gated: ALL }) }],
    ...(gated && { gates: { [ALL]: GATE }, gatedPathnames: { [ALL]: ALL } }),
  };
}

/** A request at `path` as an `<img>` makes one, or as `init` says. */
function imageRequest(path: string, init: RequestInit = {}): IncomingRequest {
  return new Request(`https://site.example${path}`, init) as IncomingRequest;
}

/**
 * The image optimizer's paths, under a catch-all that matches them. What the edge answers there
 * itself — a read — is the optimizer's, with no gate asked. Anything else is the Function's to
 * answer, whose router may find the catch-all for it, one built before it knew a path as the
 * optimizer's among them: so it is of the catch-all's gate first, as at any other path.
 */
describe('a request at the image optimizer’s path', () => {
  it.each(OPTIMIZER_PATHS)(
    'is the gate’s of the route it may land on, by another method: %s',
    async (_, path, images) => {
      const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));
      const request = imageRequest(`${path}${REFUSED_SOURCE}`, { method: 'POST', body: 'form' });

      const { response, dispatched } = await routed(request, hostWith(gates), {
        site: caughtAll(images, true),
      });

      expect({
        status: response.status,
        routes: asked.map(({ headers }) => headers.get(GATE_ROUTE_HEADER)),
        methods: asked.map(({ headers }) => headers.get(GATE_METHOD_HEADER)),
        dispatched,
      }).toStrictEqual({ status: 403, routes: [ALL], methods: ['POST'], dispatched: [] });
    },
  );

  it.each(OPTIMIZER_PATHS)(
    'is the optimizer’s by a read, an upgrade among them, and no gate’s: %s',
    async (_, path, images) => {
      const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));
      const host = hostWith(gates);
      const site = caughtAll(images, true);
      const answers = [
        await routed(imageRequest(`${path}${REFUSED_SOURCE}`), host, { site }),
        await routed(
          imageRequest(`${path}${REFUSED_SOURCE}`, { headers: { upgrade: 'websocket' } }),
          host,
          { site },
        ),
      ];

      expect(
        answers.map(({ response, body, dispatched }) => [response.status, body, dispatched]),
      ).toStrictEqual([
        [400, REFUSED_BODY, []],
        [400, REFUSED_BODY, []],
      ]);
      expect(asked).toStrictEqual([]);
    },
  );

  /**
   * The Function's own optimizer knows no gate, and would fetch the source: the edge refuses one of
   * a gated route whatever the request asks to be upgraded to.
   */
  it('is refused a gated route’s answer as its source, asking for an upgrade or not', async () => {
    const { gates, asked } = gatesAnswering(() => passing());
    const path = '/_next/image?url=%2Fposts%2Fabc&w=64&q=75';
    const site = { ...GATED, images: IMAGES };
    const answers = [
      await routed(imageRequest(path), hostWith(gates), { site }),
      await routed(imageRequest(path, { headers: { upgrade: 'websocket' } }), hostWith(gates), {
        site,
      }),
    ];

    const refused = 'error;reason=image-source-gated';

    expect(answers.map(({ response }) => response.headers.get(EDGE_DEBUG_HEADER))).toStrictEqual([
      refused,
      refused,
    ]);
    expect(answers.map(({ response }) => response.status)).toStrictEqual([400, 400]);
    expect(answers.flatMap(({ dispatched }) => dispatched)).toStrictEqual([]);
    expect(asked).toStrictEqual([]);
  });

  /** Of a deployment that declares no gate, the Function answers what the edge does not, as ever. */
  it.each([
    ['another method', 'POST', {}],
    ['an upgrade', 'GET', { upgrade: 'websocket' }],
  ])('is the Function’s by %s where no gate is declared', async (_, method, headers) => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));
    const request = imageRequest(`/_next/image${REFUSED_SOURCE}`, { method, headers });

    const { body, dispatched } = await routed(request, hostWith(gates), {
      site: caughtAll(IMAGES, false),
    });

    expect(body).toBe('from the Function');
    expect(dispatched.map((handed) => [handed.method, handed.pathname])).toStrictEqual([
      [method, '/_next/image'],
    ]);
    expect(asked).toStrictEqual([]);
  });
});

/** A file, and a rewrite to one, as a deployment of its own ships them. */
const FILES = {
  dplId: 'dpl_site',
  files: { '/logo.txt': 'the logo' },
  rewrittenFiles: { '/latest': 'the latest build' },
};
/** The same, under a gated catch-all that also takes their paths. */
const FILED: Omit<SiteOptions, 'document'> = { ...caughtAll(IMAGES, true), ...FILES };

/**
 * What a read of a file is answered with is the file, with no gate asked: it is no route's. Any other
 * request at its path is the Function's to answer, which has the path of most files from no one: it
 * routes the request as it would any other, and a catch-all behind a gate rendered for a `POST`, a
 * Server Action's among them, that no gate had been asked about.
 */
describe('a request at the path of a file', () => {
  it.each([
    ['/logo.txt', 'GET', 'the logo'],
    ['/logo.txt', 'HEAD', ''],
    ['/latest', 'GET', 'the latest build'],
    ['/latest', 'HEAD', ''],
  ])('is no gate’s where the file answers it: %s by %s', async (path, method, text) => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));

    const { response, body, dispatched } = await routed(
      imageRequest(path, { method }),
      hostWith(gates),
      { site: FILED },
    );

    expect([response.status, body, asked, dispatched]).toStrictEqual([200, text, [], []]);
  });

  it.each([
    ['/logo.txt', { method: 'POST' }],
    ['/logo.txt', { method: 'OPTIONS' }],
    ['/logo.txt?dpl=dpl_other', {}],
    ['/logo.txt', { headers: { upgrade: 'websocket' } }],
    ['/latest', { method: 'POST' }],
    ['/latest', { method: 'DELETE' }],
    ['/latest', { headers: { upgrade: 'websocket' } }],
  ])('is the gate’s of the route it may land on otherwise: %s, %o', async (path, init) => {
    const refused = gatesAnswering(() => new Response('revoked', { status: 403 }));
    const passed = gatesAnswering(() => passing());

    const answers = [
      await routed(imageRequest(path, init), hostWith(refused.gates), { site: FILED }),
      await routed(imageRequest(path, init), hostWith(passed.gates), { site: FILED }),
    ];

    expect(
      answers.map(({ response, dispatched }) => [response.status, dispatched.length]),
    ).toStrictEqual([
      [403, 0],
      [200, 1],
    ]);
    expect(
      [...refused.asked, ...passed.asked].map(({ headers }) => headers.get(GATE_ROUTE_HEADER)),
    ).toStrictEqual([ALL, ALL]);
  });

  /** A method the edge answers no file by goes to the Function of a deployment with no gate, as ever. */
  it('is the Function’s where no gate is declared', async () => {
    const { gates, asked } = gatesAnswering(() => new Response('revoked', { status: 403 }));

    const { dispatched } = await routed(
      imageRequest('/logo.txt', { method: 'POST' }),
      hostWith(gates),
      { site: { ...caughtAll(IMAGES, false), ...FILES } },
    );

    expect(dispatched.map((handed) => handed.pathname)).toStrictEqual(['/logo.txt']);
    expect(asked).toStrictEqual([]);
  });
});

/**
 * A gate says who may have the route it is told of. Where a path may be read as a page of either of
 * two gated routes, neither answers for the page the Function renders, and the edge refuses the
 * request itself: the path of a page of its own that escapes a letter of it, which one version of the
 * runtime finds the page by and another hands a catch-all; and the path of a rewrite to a file, asked
 * for by a method no file answers.
 */
describe('a request that may be of either of two gated routes', () => {
  const SITE: Omit<SiteOptions, 'document'> = {
    ...FILED,
    pathname: '/private',
    dynamicRoutes: [
      { sourceRegex: POST_PATTERN, route: POST, gated: POST },
      { sourceRegex: ALL_PATTERN, route: ALL, gated: ALL },
    ],
    filesystemPages: ['/private'],
    gates: { '/private': 'members', [POST]: GATE, [ALL]: GATE },
    gatedPathnames: { '/private': '/private', [POST]: POST, [ALL]: ALL },
  };

  it.each([
    ['/priv%61te', {}],
    ['/priv%61te', { method: 'POST' }],
    ['/latest', { method: 'POST' }],
  ])('is answered 404 with no gate asked: %s, %o', async (path, init) => {
    const { gates, asked } = gatesAnswering(() => passing());

    const { response, dispatched } = await routed(imageRequest(path, init), hostWith(gates), {
      site: SITE,
    });

    expect(response.status).toBe(404);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe('error;reason=gate-undecided');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect([asked, dispatched]).toStrictEqual([[], []]);
  });

  it.each([
    ['/private', '/private'],
    ['/posts/abc', POST],
    ['/posts/a%2Fb', POST],
    ['/posts/%61bc', POST],
    ['/anything', ALL],
    ['/logo.txt', ALL],
  ])('is asked of the one route’s gate where it is of one: %s', async (path, route) => {
    const { gates, asked } = gatesAnswering(() => passing());

    const { dispatched } = await routed(imageRequest(path, { method: 'POST' }), hostWith(gates), {
      site: SITE,
    });

    expect(asked.map(({ headers }) => headers.get(GATE_ROUTE_HEADER))).toStrictEqual([route]);
    expect(dispatched).toHaveLength(1);
  });
});
