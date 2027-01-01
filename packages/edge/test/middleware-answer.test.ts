import type { HeaderRule, ProjectManifest } from '@stayingupwind/core/manifest';
import {
  HEADER_RULES_AFTER_HEADER,
  HEADER_RULES_JUDGED_HEADER,
  HEADER_RULES_LEFT_HEADER,
  MIDDLEWARE_REWRITE_STATUS_HEADER,
  PROXIED_ANSWER_HEADER,
} from '@stayingupwind/core/paas';
import { PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { MisroutedError } from '../src/handlers/upstream.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * What the edge hands a client where the application's middleware answered the request itself — a
 * redirect, a whole response — or sent it to another origin, through the routing a host composes
 * (`serveFromPointer`).
 */

/** Where the application's middleware runs, beside its Function. */
const MIDDLEWARE_SCRIPT = 'site-middleware';
/** A file the deployment ships, which the edge serves from storage once the middleware lets it. */
const FILE = '/robots.txt';
/** A rule of `next.config` `headers()` on every path. */
const EVERY_PATH = '^/.*$';

interface Answering {
  /** What the middleware answers. */
  readonly middleware: (request: Request) => Response | Promise<Response>;
  readonly timeoutMs?: number | undefined;
  /** The rules of `next.config` `headers()`; none, absent. */
  readonly headerRules?: readonly HeaderRule[] | undefined;
  /** Whether the manifest carries the full routing contract needed to judge all header rules. */
  readonly completeRouting?: true;
  /**
   * What an origin the middleware rewrites to answers the request it is sent; absent, a body of its
   * own and nothing else.
   */
  readonly origin?: ((request: Request) => Response) | undefined;
  /** The application's answer, after the middleware; absent, a plain response. */
  readonly application?: ((request: Request) => Response | Promise<Response>) | undefined;
}

/**
 * A `GET` of `path` routed by a host of its own, to a deployment whose middleware matches every path
 * and answers as `answering` says. Its Function answers anything handed to it with a body of its own.
 * `init` is the visitor's, as a navigation's.
 */
async function throughMiddleware(
  path: string,
  answering: Answering,
  init: RequestInit = {},
): Promise<Response> {
  const site = await seedSite({
    document: pprDocument(),
    files: { [FILE]: 'User-agent: *' },
    // `headers()` of `next.config`, which Next.js puts ahead of the middleware, unless one says.
    headerRules: answering.headerRules?.map((rule) => ({ phase: 'beforeMiddleware', ...rule })),
    ...(answering.completeRouting === true && { dynamicRoutes: [] }),
  });
  const manifest: ProjectManifest = {
    ...site.manifest,
    middleware: { matchers: [{ sourceRegex: EVERY_PATH }] },
  };
  const origin = answering.origin ?? ((): Response => new Response('from the origin'));
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: (scriptName: string, request: Request): Promise<Response> => {
      return Promise.resolve(
        scriptName === MIDDLEWARE_SCRIPT
          ? answering.middleware(request)
          : (answering.application?.(request) ?? new Response('from the Function')),
      );
    },
    fetchImpl: (request: Request): Promise<Response> => Promise.resolve(origin(request)),
  });
  const request = navigation(path, init);
  const ctx = createExecutionContext();
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime,
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: {
          deploymentId: 'dpl_site',
          scriptName: 'site-app',
          middlewareScriptName: MIDDLEWARE_SCRIPT,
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
        policy: {
          ...DEFAULT_DELIVERY_POLICY,
          middleware: {
            ...DEFAULT_DELIVERY_POLICY.middleware,
            timeoutMs: answering.timeoutMs ?? DEFAULT_DELIVERY_POLICY.middleware.timeoutMs,
          },
        },
      }),
    },
  );
  if (answering.application !== undefined) {
    await response.clone().arrayBuffer();
  }
  await waitOnExecutionContext(ctx);
  return response;
}

/** A redirect the middleware answers with, a header and a cookie of its own on it. */
function redirectToLogin(): Response {
  return new Response(null, {
    status: 307,
    headers: {
      location: 'https://site.example/login',
      'x-set-by': 'middleware',
      'set-cookie': 'mw=1; Path=/',
    },
  });
}

/** A whole response the middleware answers with, likewise. */
function refusal(): Response {
  return new Response('denied', {
    status: 401,
    headers: {
      'content-type': 'text/plain',
      'x-set-by': 'middleware',
      'set-cookie': 'mw=1; Path=/',
    },
  });
}

function maintenance(): Response {
  return new Response(null, {
    status: 503,
    headers: { 'x-middleware-next': '1', 'retry-after': '120' },
  });
}

describe('an answer the middleware gives', () => {
  it('honors a status on NextResponse.next for a file and passes it to a Function', async () => {
    const file = await throughMiddleware(FILE, { middleware: maintenance });
    expect(file.status).toBe(503);
    expect(file.headers.get('retry-after')).toBe('120');
    await expect(file.text()).resolves.toBe('User-agent: *');

    const page = await throughMiddleware('/maintenance', {
      middleware: maintenance,
      application: (request) => new Response(request.headers.get(MIDDLEWARE_REWRITE_STATUS_HEADER)),
    });
    await expect(page.text()).resolves.toBe('503');
  });

  it.each([
    { failure: 'unreachable', connection: undefined },
    { failure: 'misrouted', connection: undefined },
    {
      failure: 'unreachable',
      connection:
        'X-Rule, Set-Cookie, Content-Type, Content-Encoding, Content-Length, Cache-Control, X-Arkor-Edge, not a name',
    },
  ] as const)(
    'keeps continuing middleware and judged headers on $failure / $connection',
    async ({ failure, connection }) => {
      let judged = false;
      const response = await throughMiddleware('/api/hello', {
        completeRouting: true,
        headerRules: [
          {
            sourceRegex: EVERY_PATH,
            headers: {
              'X-Rule': 'configured',
              'Set-Cookie': 'rule=1; Path=/',
              'Content-Type': 'application/json',
              'Content-Encoding': 'br',
              'Content-Length': '456',
              'Cache-Control': 'public, max-age=3600',
              ...(connection !== undefined && { Connection: connection }),
            },
          },
        ],
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-next': '1',
              'set-cookie': 'mw=1; Path=/',
              'x-visible': 'retained',
              'content-security-policy': "default-src 'self'",
              'content-type': 'text/plain',
              'content-length': '123',
              'content-encoding': 'gzip',
              'cache-control': 'public, max-age=3600',
              'cdn-cache-control': 'public, max-age=3600',
              'x-arkor-edge': 'forged',
            },
          });
        },
        application: (request) => {
          judged = request.headers.get(HEADER_RULES_JUDGED_HEADER) === '1';
          if (failure === 'misrouted') {
            return Promise.reject(
              new MisroutedError('wrong Worker', {
                dispatched: { fn: 'site-app', asked: 'site-app', redispatched: false },
              }),
            );
          }
          return Promise.reject(new Error('application unavailable'));
        },
      });

      expect({
        status: response.status,
        visible: response.headers.get('x-visible'),
        rule: response.headers.get('x-rule'),
        cookies: response.headers.getSetCookie(),
        csp: response.headers.get('content-security-policy'),
        judged,
      }).toStrictEqual({
        status: 502,
        visible: 'retained',
        rule: connection === undefined ? 'configured' : null,
        cookies: connection === undefined ? ['rule=1; Path=/', 'mw=1; Path=/'] : ['mw=1; Path=/'],
        csp: "default-src 'self'",
        judged: true,
      });
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('content-length')).toBeNull();
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('cdn-cache-control')).toBeNull();
      expect(response.headers.get('x-arkor-edge')).toBe(
        `error;reason=${failure === 'misrouted' ? 'function-misrouted' : 'app-unreachable'}`,
      );
      await expect(response.text()).resolves.toContain('The application could not be reached');
    },
  );

  it.each([
    [redirectToLogin, undefined, false],
    [refusal, undefined, false],
    [redirectToLogin, 'close', true],
    [refusal, 'X-Other', true],
    [refusal, 'X-Internal, Set-Cookie', false],
  ] as const)(
    'filters terminal configured Connection fields with middleware %s / %s',
    async (middleware, connection, retained) => {
      const response = await throughMiddleware('/', {
        middleware: () => {
          const answer = middleware();
          answer.headers.set('x-internal', 'middleware');
          if (connection !== undefined) {
            answer.headers.set('connection', connection);
          }
          return answer;
        },
        headerRules: [
          {
            sourceRegex: EVERY_PATH,
            headers: {
              Connection: 'X-Internal, SET-cookie, not a name',
              'X-Internal': 'configured',
              'Set-Cookie': 'rule=1; Path=/',
              'X-Public': 'retained',
            },
          },
        ],
      });

      expect(response.status).toBe(middleware === refusal ? 401 : 307);
      expect(response.headers.get('connection')).toBeNull();
      expect(response.headers.get('x-internal')).toBe(retained ? 'middleware' : null);
      expect(response.headers.getSetCookie()).toStrictEqual(
        retained ? ['rule=1; Path=/', 'mw=1; Path=/'] : [],
      );
      expect(response.headers.get('x-public')).toBe('retained');
      await expect(response.text()).resolves.toBe(middleware === refusal ? 'denied' : '');
    },
  );

  it.each([FILE, '/api/hello'])(
    'drops fields nominated by continuing middleware Connection on %s',
    async (path) => {
      const response = await throughMiddleware(path, {
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-next': '1',
              connection: 'X-Internal',
              'x-internal': 'one hop only',
              'x-visible': 'retained',
            },
          });
        },
      });

      expect(response.headers.get('x-internal')).toBeNull();
      expect(response.headers.get('connection')).toBeNull();
      expect(response.headers.get('x-visible')).toBe('retained');
    },
  );

  /**
   * The headers a rule of `next.config` sets are collected by Next.js's router before the
   * middleware runs, and laid on a redirect or a whole response the middleware answers with, under
   * the middleware's own (greptile, Codex, upwind#179): a CORS allowance stays on a redirect a
   * cross-origin caller is to follow, a header both set is the middleware's, and a rule's cookie
   * goes out ahead of the middleware's, scoped as any is.
   */
  it.each([
    ['a redirect', 'a document', { path: '/', middleware: redirectToLogin, status: 307 }],
    ['a whole response', 'a document', { path: '/', middleware: refusal, status: 401 }],
    ['a redirect', 'a shipped file', { path: FILE, middleware: redirectToLogin, status: 307 }],
    ['a whole response', 'a shipped file', { path: FILE, middleware: refusal, status: 401 }],
  ] as const)(
    'lays the headers a rule sets under %s the middleware answers %s with',
    async (_answer, _asked, { path, middleware, status }) => {
      const response = await throughMiddleware(path, {
        middleware,
        headerRules: [
          {
            sourceRegex: EVERY_PATH,
            headers: {
              'Access-Control-Allow-Origin': '*',
              'X-Set-By': 'rule',
              'Set-Cookie': 'rule=1; Path=/',
            },
          },
        ],
      });

      expect({
        status: response.status,
        edge: response.headers.get('x-arkor-edge'),
        allowed: response.headers.get('access-control-allow-origin'),
        setBy: response.headers.get('x-set-by'),
        cookies: response.headers.getSetCookie(),
      }).toStrictEqual({
        status,
        edge: 'passthrough;reason=middleware',
        allowed: '*',
        setBy: 'middleware',
        cookies: ['rule=1; Path=/', 'mw=1; Path=/'],
      });
    },
  );

  /**
   * What of the middleware protocol its own answer still carries — the copy of a cookie
   * `NextResponse` writes beside each it sets, the request headers it overrode, the markers of what
   * it decided — Next.js's router reads off and hands no client (Codex, upwind#179). A header under
   * the same prefix that is not the protocol's stays: Next.js's own client router reads
   * `x-middleware-cache` off an answer.
   */
  it('hands the client none of the middleware protocol its own answer carries', async () => {
    const response = await throughMiddleware('/', {
      middleware: () => {
        return new Response(null, {
          status: 307,
          headers: {
            location: 'https://site.example/login',
            'set-cookie': 'mw=1; Path=/',
            'x-middleware-set-cookie': 'mw=1; Path=/',
            'x-middleware-override-headers': 'x-user',
            'x-middleware-request-x-user': 'someone',
            'x-middleware-next': '1',
            'x-middleware-refresh': '1',
            'x-middleware-cache': 'no-cache',
          },
        });
      },
    });

    expect({
      status: response.status,
      location: response.headers.get('location'),
      cookies: response.headers.getSetCookie(),
      prefixed: [...response.headers.keys()].filter((name) => name.startsWith('x-middleware-')),
    }).toStrictEqual({
      status: 307,
      location: 'https://site.example/login',
      cookies: ['mw=1; Path=/'],
      prefixed: ['x-middleware-cache'],
    });
  });

  /**
   * Another origin's answer to a rewrite is that origin's body, of the type it names: Next.js's proxy
   * writes the origin's own headers over what routing set before it proxied. Where the origin names
   * none, what routing set stands — the middleware's type, else a rule's (cubic, upwind#179).
   */
  it.each([
    ['names its own', { origin: 'text/html', middleware: undefined, type: 'text/html' }],
    ['names none', { origin: undefined, middleware: undefined, type: 'application/rss+xml' }],
    [
      'names none, the middleware naming one',
      { origin: undefined, middleware: 'text/csv', type: 'text/csv' },
    ],
  ] as const)(
    'answers a rewrite to an origin that %s under the type Next.js gives it',
    async (_case, { origin, middleware, type }) => {
      const response = await throughMiddleware('/', {
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-rewrite': 'https://elsewhere.example/feed',
              ...(middleware !== undefined && { 'content-type': middleware }),
            },
          });
        },
        headerRules: [
          { sourceRegex: EVERY_PATH, headers: { 'Content-Type': 'application/rss+xml' } },
        ],
        // Bytes rather than a string, which would name a type of its own.
        origin: () => {
          return new Response(new TextEncoder().encode('<rss/>'), {
            headers: origin === undefined ? {} : { 'content-type': origin },
          });
        },
      });

      expect({
        edge: response.headers.get('x-arkor-edge'),
        type: response.headers.get('content-type'),
      }).toStrictEqual({ edge: 'passthrough;reason=external-rewrite', type });
    },
  );

  /**
   * Another origin is sent what Next.js's proxy sends it: the request its middleware was handed, as
   * the middleware left it, under `x-forwarded-host` naming the host the client asked on whatever
   * the middleware made of it (`proxyRequest`). The middleware is handed the edge's forwarding
   * headers — the client's address as the edge observed it, not one a client wrote — and none of a
   * client's `x-forwarded-*` or `cf-*`, so the origin is sent none either; nor the edge's own
   * headers, nor one that belongs to a single connection (Codex, upwind#179).
   */
  it('sends another origin the request its middleware was handed, as the middleware left it', async () => {
    const sent: Request[] = [];
    await throughMiddleware(
      '/',
      {
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-rewrite': 'https://elsewhere.example/feed',
              'x-forwarded-host': 'middleware.example',
            },
          });
        },
        origin: (request) => {
          sent.push(request);
          return new Response('from the origin');
        },
      },
      {
        headers: {
          'accept-language': 'ja',
          'cf-connecting-ip': '203.0.113.7',
          'cf-ray': 'written-by-the-client',
          'x-forwarded-for': '198.51.100.66',
          'x-forwarded-proto': 'http',
          'x-arkor-ip-country': 'XX',
          'proxy-authorization': 'Basic c2VjcmV0',
          te: 'trailers',
        },
      },
    );
    const headers = sent[0]?.headers ?? new Headers();

    expect({
      language: headers.get('accept-language'),
      forwardedFor: headers.get('x-forwarded-for'),
      forwardedHost: headers.get('x-forwarded-host'),
      forwardedProto: headers.get('x-forwarded-proto'),
      cloudflare: [...headers.keys()].filter((name) => name.startsWith('cf-')),
      edge: [...headers.keys()].filter((name) => name.startsWith(PLATFORM_HEADER_PREFIX)),
      proxyAuthorization: headers.get('proxy-authorization'),
      te: headers.get('te'),
    }).toStrictEqual({
      language: 'ja',
      forwardedFor: '203.0.113.7',
      forwardedHost: 'site.example',
      forwardedProto: 'https',
      cloudflare: [],
      edge: [],
      proxyAuthorization: null,
      te: null,
    });
  });

  /** What a request's `Connection` names is its one hop's, and goes with it (RFC 9110 §7.6.1). */
  it('sends another origin none of what the request’s Connection names', async () => {
    const sent: Request[] = [];
    await throughMiddleware('/', {
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-rewrite': 'https://elsewhere.example/feed',
            'x-middleware-override-headers': 'connection,x-internal,accept-language',
            'x-middleware-request-connection': 'X-Internal',
            'x-middleware-request-x-internal': 'secret',
            'x-middleware-request-accept-language': 'ja',
          },
        });
      },
      origin: (request) => {
        sent.push(request);
        return new Response('from the origin');
      },
    });
    const headers = sent[0]?.headers ?? new Headers();

    expect({
      internal: headers.get('x-internal'),
      connection: headers.get('connection'),
      language: headers.get('accept-language'),
    }).toStrictEqual({ internal: null, connection: null, language: 'ja' });
  });
});

/** A middleware tag removed before every response decision. */
function discardedTag(): Response {
  return new Response(null, {
    headers: { 'x-middleware-next': '1', connection: 'ETag', etag: '"discarded"' },
  });
}

/** Lets the request on, with a cookie and a header of its own. */
function markingVisitor(): Response {
  return new Response(null, {
    headers: {
      'x-middleware-next': '1',
      'x-set-by': 'middleware',
      'set-cookie': 'mw=1; Path=/',
    },
  });
}

/**
 * Next.js answers a redirect of `next.config` before it runs the middleware, which never hears of
 * the request: the Function gives the redirect, and nothing the middleware would answer, or lay on
 * what it lets through, may reach the client in its place or along with it.
 */
describe('a redirect of `next.config`', () => {
  /** As a build's manifest carries one: the rule that sets the `Location` it answers with. */
  const REDIRECT: HeaderRule = { sourceRegex: '^/old$', headers: { Location: '/new' } };

  /** What a visitor of `path` is answered, how often the middleware ran, and what the Function was asked. */
  async function asked(
    path: string,
    rule: HeaderRule,
    middleware: () => Response,
    headers: Readonly<Record<string, string>> = {},
  ) {
    const handed: Headers[] = [];
    let ran = 0;
    const response = await throughMiddleware(
      path,
      {
        completeRouting: true,
        headerRules: [rule],
        middleware: () => {
          ran += 1;
          return middleware();
        },
        application: (request) => {
          handed.push(request.headers);
          return new Response(null, { status: 307, headers: { location: '/new' } });
        },
      },
      { headers },
    );
    return { response, ran, handed };
  }

  it.each([
    ['answers itself', 'a navigation', { middleware: refusal, rule: REDIRECT, headers: {} }],
    ['marks it', 'a navigation', { middleware: markingVisitor, rule: REDIRECT, headers: {} }],
    [
      'answers itself',
      'the client router’s prefetch of a segment',
      {
        middleware: refusal,
        rule: REDIRECT,
        headers: { rsc: '1', 'next-router-segment-prefetch': '/_tree', 'sec-fetch-dest': 'empty' },
      },
    ],
    [
      'answers itself',
      'a navigation, by a manifest that says no phase of its rules,',
      { middleware: refusal, rule: { ...REDIRECT, phase: undefined }, headers: {} },
    ],
  ] as const)(
    'is given without the middleware that %s, to %s',
    async (_does, _asker, { middleware, rule, headers }) => {
      const { response, ran, handed } = await asked('/old', rule, middleware, headers);

      expect({
        status: response.status,
        location: response.headers.get('location'),
        setBy: response.headers.get('x-set-by'),
        cookies: response.headers.getSetCookie(),
        edge: response.headers.get('x-arkor-edge'),
        ran,
      }).toStrictEqual({
        status: 307,
        location: '/new',
        setBy: null,
        cookies: [],
        edge: 'passthrough;reason=reserved',
        ran: 0,
      });
      // Handed on as it came: the Function judges the rules itself, the redirect among them.
      expect(handed.map((sent) => sent.get(HEADER_RULES_JUDGED_HEADER))).toStrictEqual([null]);
    },
  );

  it.each<[string, string, HeaderRule]>([
    ['another path', '/', REDIRECT],
    [
      'a request its conditions leave out',
      '/old',
      { ...REDIRECT, has: [{ type: 'cookie', key: 'moved', value: '^1$' }] },
    ],
  ])('leaves the middleware %s', async (_case, path, rule) => {
    const { response, ran, handed } = await asked(path, rule, refusal);

    expect([response.status, ran, handed.length]).toStrictEqual([401, 1, 0]);
  });
});

describe('connection semantics across middleware consumers', () => {
  it.each([
    ['if-match', 200],
    ['if-none-match', 304],
  ] as const)('judges %s under the tag the file actually sends', async (condition, status) => {
    const first = await throughMiddleware(FILE, { middleware: discardedTag });
    const tag = first.headers.get('etag') ?? '';
    const response = await throughMiddleware(
      FILE,
      { middleware: discardedTag },
      {
        headers: { [condition]: tag },
      },
    );

    expect(response.status).toBe(status);
    expect(response.headers.get('etag')).toBe(tag);
  });

  it('judges If-Range under the retained file tag', async () => {
    const first = await throughMiddleware(FILE, { middleware: discardedTag });
    const tag = first.headers.get('etag') ?? '';
    const response = await throughMiddleware(
      FILE,
      { middleware: discardedTag },
      {
        headers: { 'if-range': tag, range: 'bytes=0-3' },
      },
    );

    expect(response.status).toBe(206);
    await expect(response.text()).resolves.toBe('User');
  });

  it('does not reinstate a nominated cache lifetime or modification date on a file', async () => {
    const response = await throughMiddleware(
      FILE,
      {
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-next': '1',
              connection: 'Cache-Control, Last-Modified',
              'cache-control': 'public, max-age=1234',
              'last-modified': 'Tue, 15 Nov 1994 12:45:26 GMT',
            },
          });
        },
      },
      { headers: { 'if-modified-since': 'Wed, 16 Nov 1994 12:45:26 GMT' } },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate');
    expect(response.headers.get('last-modified')).toBeNull();
  });

  it('keeps discarded CSP and timing out of document decisions and headers', async () => {
    const document = pprDocument();
    const handed: Headers[] = [];
    const response = await throughMiddleware(
      '/',
      {
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-next': '1',
              connection: 'Content-Security-Policy, Server-Timing, Set-Cookie, X-Source',
              'content-security-policy': 'sandbox',
              'server-timing': 'private-hop;dur=7',
              'set-cookie': 'discarded=1; Path=/',
              'x-source': 'middleware hop',
              'x-middleware-set-cookie': 'handed=1; Path=/',
            },
          });
        },
        application: (request) => {
          handed.push(request.headers);
          return htmlResponse(document.suffix);
        },
      },
      { headers: { 'x-source': 'client' } },
    );

    expect(response.headers.get('x-arkor-edge')).toContain('cont=resume');
    expect(response.headers.get('content-security-policy')).toBeNull();
    expect(response.headers.get('server-timing')).not.toContain('private-hop');
    expect(response.headers.getSetCookie()).toStrictEqual([]);
    expect(handed.map((headers) => headers.get('x-source'))).toStrictEqual(['client']);
    expect(handed[0]?.get('x-middleware-set-cookie')).toBe('handed=1; Path=/');

    await response.text();
  });

  it.each([
    {
      label: 'configured hop',
      ruleConnection: 'CoNtEnT-TyPe',
      middlewareType: undefined,
      middlewareConnection: undefined,
      targetType: undefined,
      expected: null,
    },
    {
      label: 'ordinary configured type',
      ruleConnection: undefined,
      middlewareType: undefined,
      middlewareConnection: undefined,
      targetType: undefined,
      expected: 'application/rss+xml',
    },
    {
      label: 'independent middleware type',
      ruleConnection: 'content-type',
      middlewareType: 'text/csv',
      middlewareConnection: undefined,
      targetType: undefined,
      expected: 'text/csv',
    },
    {
      label: 'middleware hop with allowed rule',
      ruleConnection: undefined,
      middlewareType: 'text/csv',
      middlewareConnection: 'Content-Type',
      targetType: undefined,
      expected: 'application/rss+xml',
    },
    {
      label: 'both routing types nominated',
      ruleConnection: 'content-type',
      middlewareType: 'text/csv',
      middlewareConnection: 'Content-Type',
      targetType: undefined,
      expected: null,
    },
    {
      label: 'target-owned type',
      ruleConnection: 'content-type',
      middlewareType: 'text/csv',
      middlewareConnection: undefined,
      targetType: 'application/octet-stream',
      expected: 'application/octet-stream',
    },
  ])('keeps each external-rewrite type layer scoped: $label', async (example) => {
    const response = await throughMiddleware('/', {
      headerRules: [
        {
          sourceRegex: EVERY_PATH,
          headers: {
            'Content-Type': 'application/rss+xml',
            'X-Public': 'configured',
            ...(example.ruleConnection !== undefined && { Connection: example.ruleConnection }),
          },
        },
      ],
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-rewrite': 'https://elsewhere.example/feed',
            ...(example.middlewareType !== undefined && { 'content-type': example.middlewareType }),
            ...(example.middlewareConnection !== undefined && {
              connection: example.middlewareConnection,
            }),
            'set-cookie': 'mw=1; Path=/',
          },
        });
      },
      origin: () => {
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: example.targetType === undefined ? {} : { 'content-type': example.targetType },
        });
      },
    });

    expect({
      type: response.headers.get('content-type'),
      connection: response.headers.get('connection'),
      visible: response.headers.get('x-public'),
      cookies: response.headers.getSetCookie(),
    }).toStrictEqual({
      type: example.expected,
      connection: null,
      visible: 'configured',
      cookies: ['mw=1; Path=/'],
    });

    await expect(response.arrayBuffer()).resolves.toStrictEqual(new Uint8Array([1, 2, 3]).buffer);
  });

  it('does not resurrect a nominated content type on an external rewrite', async () => {
    const response = await throughMiddleware('/', {
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-rewrite': 'https://elsewhere.example/feed',
            connection: 'Content-Type, Location',
            'content-type': 'text/csv',
            location: 'https://site.example/login',
          },
        });
      },
      origin: () => new Response(new Uint8Array([1, 2, 3])),
    });

    expect(response.headers.get('x-arkor-edge')).toBe('passthrough;reason=external-rewrite');
    expect(response.headers.get('content-type')).toBeNull();
    expect(response.headers.get('location')).toBeNull();
  });

  it('preserves a nominated Location as a local response decision before stripping it', async () => {
    const response = await throughMiddleware(FILE, {
      middleware: () => {
        return new Response('denied', {
          status: 401,
          headers: {
            'x-middleware-next': '1',
            connection: 'Location',
            location: 'https://site.example/login',
          },
        });
      },
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('location')).toBeNull();
    await expect(response.text()).resolves.toBe('denied');
  });

  it('preserves explicit request overrides while removing nominated ordinary additions', async () => {
    const forwarded: string[] = [];
    const response = await throughMiddleware(
      '/api/hello',
      {
        middleware: () => {
          return new Response(null, {
            headers: {
              'x-middleware-next': '1',
              connection: 'X-Source, X-Middleware-Next, X-Middleware-Request-X-Source',
              'x-source': 'middleware hop',
              'x-middleware-override-headers': 'x-source',
              'x-middleware-request-x-source': 'explicit',
            },
          });
        },
        application: (request) => {
          forwarded.push(request.headers.get('x-source') ?? '');
          return new Response('from the Function');
        },
      },
      { headers: { 'x-source': 'client' } },
    );

    expect(forwarded).toStrictEqual(['explicit']);
    await expect(response.text()).resolves.toBe('from the Function');
  });

  it('retains an ordinary middleware tag when no Connection option nominates it', async () => {
    const response = await throughMiddleware(
      FILE,
      {
        middleware: () =>
          new Response(null, { headers: { 'x-middleware-next': '1', etag: '"kept"' } }),
      },
      { headers: { 'if-none-match': '"kept"' } },
    );

    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('"kept"');
  });
});

/**
 * A `Link` routing collected, on another origin's answer, proxied for an external rewrite. Next.js
 * keeps the middleware's in place of a rule's (`resolve-routes.ts`), and its proxy writes the
 * origin's own over either (`proxy-request.ts`). Routing's goes ahead of a page's own preloads only
 * because the page appends them.
 */
describe('a Link routing collected, on another origin’s answer', () => {
  const RULE_LINK = '<https://site.example/>; rel="canonical"';
  const MIDDLEWARE_LINK = '<https://site.example/ru>; rel="canonical"';
  const UPSTREAM_LINK = '<https://elsewhere.example/feed>; rel="canonical"';

  it.each([
    [
      'the middleware’s in place of a rule’s, where the origin sets none',
      undefined,
      MIDDLEWARE_LINK,
    ],
    ['the origin’s own, where it sets one', UPSTREAM_LINK, UPSTREAM_LINK],
  ])('is %s on a rewrite the middleware sends there', async (_, upstream, expected) => {
    const response = await throughMiddleware('/', {
      headerRules: [{ sourceRegex: EVERY_PATH, headers: { Link: RULE_LINK } }],
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-rewrite': 'https://elsewhere.example/feed',
            link: MIDDLEWARE_LINK,
          },
        });
      },
      origin: () =>
        new Response('feed', { headers: upstream === undefined ? {} : { link: upstream } }),
    });

    expect(response.headers.get('link')).toBe(expected);
  });

  /**
   * A rewrite the Function proxies after the edge ran the middleware: the answer names what the
   * Function laid on it for a rule (`PROXIED_ANSWER_HEADER`), and any other `Link` is the origin's.
   */
  it.each([
    [
      'the origin’s own',
      { link: UPSTREAM_LINK, [PROXIED_ANSWER_HEADER]: '1,x-rule' },
      UPSTREAM_LINK,
    ],
    [
      'the middleware’s, over a rule’s the Function laid',
      { link: RULE_LINK, [PROXIED_ANSWER_HEADER]: '1,x-rule,link' },
      MIDDLEWARE_LINK,
    ],
    [
      'the middleware’s, where the Function laid none',
      { [PROXIED_ANSWER_HEADER]: '1' },
      MIDDLEWARE_LINK,
    ],
    [
      'the middleware’s ahead of a page’s own, on an answer not proxied',
      { link: UPSTREAM_LINK },
      `${MIDDLEWARE_LINK}, ${UPSTREAM_LINK}`,
    ],
  ])('is %s', async (_, answer, expected) => {
    const response = await throughMiddleware('/api/hello', {
      middleware: () => {
        return new Response(null, {
          headers: { 'x-middleware-next': '1', link: MIDDLEWARE_LINK },
        });
      },
      application: () => new Response('from the Function', { headers: answer }),
    });

    expect(response.headers.get('link')).toBe(expected);
    expect(response.headers.get(PROXIED_ANSWER_HEADER)).toBeNull();
  });

  /** The same where the Function left the rules to the edge (`HEADER_RULES_LEFT_HEADER`). */
  it.each([
    ['the origin’s own', UPSTREAM_LINK, MIDDLEWARE_LINK, UPSTREAM_LINK],
    ['the origin’s own over a rule’s alone', UPSTREAM_LINK, undefined, UPSTREAM_LINK],
    ['the middleware’s in place of a rule’s', undefined, MIDDLEWARE_LINK, MIDDLEWARE_LINK],
    ['a rule’s, where nothing else names one', undefined, undefined, RULE_LINK],
  ])('is %s, the edge laying the rules', async (_, upstream, middleware, expected) => {
    const response = await throughMiddleware('/api/hello', {
      completeRouting: true,
      headerRules: [{ sourceRegex: EVERY_PATH, headers: { Link: RULE_LINK } }],
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-next': '1',
            ...(middleware !== undefined && { link: middleware }),
          },
        });
      },
      application: (request) => {
        return new Response('from the Function', {
          headers: {
            [HEADER_RULES_LEFT_HEADER]: request.headers.get(HEADER_RULES_JUDGED_HEADER) ?? '0',
            [PROXIED_ANSWER_HEADER]: '1',
            ...(upstream !== undefined && { link: upstream }),
          },
        });
      },
    });

    expect(response.headers.get('link')).toBe(expected);
  });
});

/**
 * The other headers, on an answer of another origin's to an external rewrite: one it names is its
 * own, and routing's go out under any other name, the middleware's in place of a rule's. The same
 * whichever proxies the rewrite — the edge, for one the middleware makes, or the Function, for one of
 * `next.config` — and whichever lays the rules on the Function's answer.
 */
describe('the headers routing collected, on another origin’s answer', () => {
  const RULES = { 'content-type': 'text/rule', 'x-both': 'rule', 'x-rule': 'rule' };
  const MIDDLEWARES = { 'x-both': 'middleware', 'x-middleware': 'middleware' };
  const NAMED = {
    'content-type': 'text/upstream',
    'x-both': 'origin',
    'x-middleware': 'origin',
    'x-rule': '',
  };
  const PROXIES = ['the edge', 'the Function', 'the Function, the edge laying the rules'] as const;
  interface Proxied {
    readonly by: (typeof PROXIES)[number];
    readonly upstream: Readonly<Record<string, string>>;
    readonly middleware?: Readonly<Record<string, string>>;
    /** What a header rule of `next.config` sets, `RULES` unless one says. */
    readonly rules?: Readonly<Record<string, string>>;
    /** What else the Function lays: a routing phase's after the middleware. */
    readonly later?: Readonly<Record<string, string>>;
  }

  /** The Function's answer to the rewrite, naming what it laid beside the origin's. */
  function functionAnswer(
    request: Request,
    { upstream, rules = RULES, later = {} }: Proxied,
  ): Response {
    const judged = request.headers.get(HEADER_RULES_JUDGED_HEADER) === '1';
    const collected = Object.entries({ ...(!judged && rules), ...later });
    const laid = collected.filter(([name]) => upstream[name] === undefined);
    return new Response(new TextEncoder().encode('upstream'), {
      headers: {
        ...upstream,
        ...Object.fromEntries(laid),
        [PROXIED_ANSWER_HEADER]: ['1', ...laid.map(([name]) => name)].join(','),
        ...(judged && {
          [HEADER_RULES_LEFT_HEADER]: '1',
          [HEADER_RULES_AFTER_HEADER]: Object.keys(later).join(','),
        }),
      },
    });
  }

  async function proxied(asked: Proxied): Promise<Response> {
    const { by, upstream, middleware, rules = RULES } = asked;
    const direct = by === 'the edge';
    const decision = direct
      ? { 'x-middleware-rewrite': 'https://elsewhere.example/feed' }
      : { 'x-middleware-next': '1' };
    const headers = { ...decision, ...MIDDLEWARES, ...middleware };
    return throughMiddleware('/api/hello', {
      ...(by === 'the Function, the edge laying the rules' && { completeRouting: true }),
      headerRules: [{ sourceRegex: EVERY_PATH, headers: rules }],
      middleware: () => new Response(null, { headers }),
      origin: () => new Response(new TextEncoder().encode('upstream'), { headers: upstream }),
      application: (request) => functionAnswer(request, asked),
    });
  }

  function fields(response: Response): Record<string, string | null> {
    return Object.fromEntries(Object.keys(NAMED).map((name) => [name, response.headers.get(name)]));
  }

  it.each(PROXIES)('are the origin’s where it names them, proxied by %s', async (by) => {
    const middleware = { 'content-type': 'text/middleware' };

    const response = await proxied({ by, upstream: NAMED, middleware });

    expect(fields(response)).toStrictEqual(NAMED);
  });

  it.each(PROXIES)('are routing’s where it names none, proxied by %s', async (by) => {
    const response = await proxied({ by, upstream: {} });

    expect(fields(response)).toStrictEqual({
      'content-type': 'text/rule',
      'x-both': 'middleware',
      'x-middleware': 'middleware',
      'x-rule': 'rule',
    });
  });

  it.each(PROXIES)('are the middleware’s type ahead of a rule’s, proxied by %s', async (by) => {
    const middleware = { 'content-type': 'text/middleware' };

    const response = await proxied({ by, upstream: {}, middleware });

    expect(response.headers.get('content-type')).toBe('text/middleware');
  });

  it.each(PROXIES)('go out with the cookies of both, proxied by %s', async (by) => {
    const upstream = { 'set-cookie': 'origin=1; Path=/' };
    const middleware = { 'set-cookie': 'mw=1; Path=/' };

    const response = await proxied({ by, upstream, middleware });

    expect(response.headers.getSetCookie()).toStrictEqual(['mw=1; Path=/', 'origin=1; Path=/']);
  });

  /** The proxy writes the origin's over what the router collected (`res.setHeader`, in httpxy). */
  it.each(PROXIES)(
    'leave the origin the last word on a cookie both set, proxied by %s',
    async (by) => {
      const upstream = { 'set-cookie': 'choice=; Path=/; Max-Age=0' };
      const middleware = { 'set-cookie': 'choice=mw; Path=/' };

      const response = await proxied({ by, upstream, middleware });

      expect(response.headers.getSetCookie()).toStrictEqual([
        'choice=mw; Path=/',
        'choice=; Path=/; Max-Age=0',
      ]);
    },
  );

  /** A rule's `Connection` keeps the rule's own fields to one hop, and none of the origin's. */
  it.each(['the edge', 'the Function, the edge laying the rules'] as const)(
    'leave the origin’s fields and cookies a rule’s `Connection` names, proxied by %s',
    async (by) => {
      const rules = { ...RULES, connection: 'Set-Cookie, X-Rule, X-Origin' };
      const upstream = { 'x-origin': 'origin', 'set-cookie': 'origin=1; Path=/' };

      const { headers } = await proxied({ by, upstream, rules });

      expect(headers.get('x-origin')).toBe('origin');
      expect(headers.getSetCookie()).toStrictEqual(['origin=1; Path=/']);
      expect(headers.get('x-rule')).toBeNull();
      expect(headers.get('x-both')).toBe('middleware');
    },
  );

  it.each(PROXIES)('take no name for the mark’s own value, proxied by %s', async (by) => {
    const { headers } = await proxied({ by, upstream: { 1: 'origin' }, middleware: { 1: 'mw' } });

    expect(headers.get('1')).toBe('origin');
  });

  /** A phase that runs after the middleware has the last word of routing's, and the origin over it. */
  it.each([
    ['stands over the middleware’s', {}, 'later'],
    ['gives way to the origin’s', { 'x-both': 'origin' }, 'origin'],
  ])('keep a later phase’s, which %s', async (_, upstream, expected) => {
    const response = await proxied({
      by: 'the Function, the edge laying the rules',
      upstream,
      later: { 'x-both': 'later' },
    });

    expect(response.headers.get('x-both')).toBe(expected);
  });

  /**
   * A policy is no exception: the origin's stands over a rule's and the middleware's, as under
   * `next start`. An application that needs its own answers from a route handler.
   */
  describe('a security policy', () => {
    const RULE = { 'content-security-policy': "default-src 'self'", 'x-frame-options': 'DENY' };
    const MIDDLEWARE = { 'x-frame-options': 'SAMEORIGIN' };
    const ORIGINS = { 'content-security-policy': 'default-src *', 'x-frame-options': 'ALLOWALL' };

    function policy({ headers }: Response): Record<string, string | null> {
      return Object.fromEntries(Object.keys(RULE).map((name) => [name, headers.get(name)]));
    }

    it.each(PROXIES)('is the origin’s where it names one, proxied by %s', async (by) => {
      const asked = { by, upstream: ORIGINS, rules: RULE, middleware: MIDDLEWARE };

      expect(policy(await proxied(asked))).toStrictEqual(ORIGINS);
    });

    it.each(PROXIES)('is the application’s where it names none, proxied by %s', async (by) => {
      const asked = { by, upstream: {}, rules: RULE, middleware: MIDDLEWARE };

      expect(policy(await proxied(asked))).toStrictEqual({ ...RULE, ...MIDDLEWARE });
    });

    it.each([
      ['its own', {}, ORIGINS],
      ['the middleware’s over its own', MIDDLEWARE, { ...ORIGINS, ...MIDDLEWARE }],
    ])('is %s on a route handler’s answer', async (_, middleware, expected) => {
      const headers = { 'x-middleware-next': '1', ...middleware };

      const response = await throughMiddleware('/api/hello', {
        middleware: () => new Response(null, { headers }),
        application: () => new Response('page', { headers: ORIGINS }),
      });

      expect(policy(response)).toStrictEqual(expected);
    });
  });

  /** Who may keep the answer is the edge's to decide, whatever either side names. */
  it.each(PROXIES)('leave a visitor’s answer theirs, proxied by %s', async (by) => {
    const response = await proxied({
      by,
      upstream: { 'cache-control': 'public, max-age=60, s-maxage=600' },
      middleware: { 'set-cookie': 'mw=1; Path=/' },
    });

    expect(response.headers.get('cache-control')).toBe('private, max-age=60');
  });

  it('go over an answer of the deployment’s own, as before', async () => {
    const headers = { 'x-middleware-next': '1', ...MIDDLEWARES };

    const response = await throughMiddleware('/api/hello', {
      middleware: () => new Response(null, { headers }),
      application: () => new Response('page', { headers: NAMED }),
    });

    expect(fields(response)).toStrictEqual({ ...NAMED, ...MIDDLEWARES });
  });
});

describe('middleware deadline cleanup', () => {
  it.each(['continue', 'responded'])(
    'releases a late %s body without awaiting cancellation',
    async (kind) => {
      const pending = Promise.withResolvers<Response>();
      let cancelled = false;
      let signal: AbortSignal | undefined;
      const response = await throughMiddleware('/', {
        middleware: (request) => {
          signal = request.signal;
          return pending.promise;
        },
        timeoutMs: 1,
        application: () => new Response('fallback'),
      });

      await expect(response.text()).resolves.toBe('fallback');
      expect(signal?.aborted).toBe(true);

      pending.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              cancelled = true;
              return new Promise<void>(() => {
                /* A stalled upstream never acknowledges cancellation. */
              });
            },
          }),
          { headers: kind === 'continue' ? { 'x-middleware-next': '1' } : {} },
        ),
      );
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(cancelled).toBe(true);
    },
  );

  it('consumes a late dispatch rejection after the fallback completes', async () => {
    const pending = Promise.withResolvers<Response>();
    const response = await throughMiddleware('/', {
      middleware: () => pending.promise,
      timeoutMs: 1,
      application: () => new Response('fallback'),
    });
    pending.reject(new Error('late middleware rejection'));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    await expect(response.text()).resolves.toBe('fallback');
  });

  it('leaves a timely response body owned by its recipient', async () => {
    let cancelled = false;
    const response = await throughMiddleware('/', {
      middleware: () => {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('timely middleware'));
              controller.close();
            },
            cancel() {
              cancelled = true;
            },
          }),
          { status: 401 },
        );
      },
    });

    await expect(response.text()).resolves.toBe('timely middleware');
    expect(cancelled).toBe(false);
  });
});

/**
 * A `Cache-Control` saying `public` on what the middleware answers itself, or on what an origin it
 * rewrites to answers, is the application's word, and goes out as it said, `s-maxage` and all
 * (decided 2026-10-22). A cookie beside it takes it back: such an answer is one visitor's, as is
 * any the edge hands on (`unsharedUnlessPublic`). So does a cookie or an `Authorization` the
 * middleware hands the request on with, which the visitor never sent.
 */
describe('a public answer the middleware hands on', () => {
  const PUBLIC = 'public, max-age=60, s-maxage=600';

  it.each([
    ['sets no cookie', false, PUBLIC],
    ['sets a cookie', true, 'private, max-age=60'],
  ] as const)('keeps its own public answer that %s as it said', async (_case, cookie, expected) => {
    const response = await throughMiddleware('/', {
      middleware: () => {
        return new Response('kept', {
          headers: {
            'cache-control': PUBLIC,
            ...(cookie && { 'set-cookie': 'mw=1; Path=/' }),
          },
        });
      },
    });

    expect({
      edge: response.headers.get('x-arkor-edge'),
      cacheControl: response.headers.get('cache-control'),
    }).toStrictEqual({ edge: 'passthrough;reason=middleware', cacheControl: expected });
  });

  it('keeps from shared caches a public answer the middleware put a cookie on', async () => {
    const response = await throughMiddleware('/api/hello', {
      middleware: () => {
        return new Response(null, {
          headers: { 'x-middleware-next': '1', 'set-cookie': 'mw=1; Path=/' },
        });
      },
      application: () => new Response('{}', { headers: { 'cache-control': PUBLIC } }),
    });

    expect(response.headers.getSetCookie()).toStrictEqual(['mw=1; Path=/']);
    expect(response.headers.get('cache-control')).toBe('private, max-age=60');
  });

  it('keeps public what an origin it rewrites to says is public', async () => {
    const response = await throughMiddleware('/', {
      middleware: () => {
        return new Response(null, {
          headers: { 'x-middleware-rewrite': 'https://elsewhere.example/feed' },
        });
      },
      origin: () => new Response('<rss/>', { headers: { 'cache-control': PUBLIC } }),
    });

    expect({
      edge: response.headers.get('x-arkor-edge'),
      cacheControl: response.headers.get('cache-control'),
    }).toStrictEqual({
      edge: 'passthrough;reason=external-rewrite',
      cacheControl: PUBLIC,
    });
  });

  it('keeps from shared caches a public answer to a request the middleware handed on with a cookie', async () => {
    const response = await throughMiddleware('/api/hello', {
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-next': '1',
            'x-middleware-override-headers': 'cookie',
            'x-middleware-request-cookie': 'session=1',
          },
        });
      },
      application: (request) => {
        return new Response(request.headers.get('cookie'), {
          headers: { 'cache-control': PUBLIC },
        });
      },
    });

    await expect(response.text()).resolves.toBe('session=1');
    expect(response.headers.get('cache-control')).toBe('private, max-age=60');
  });

  it('keeps from shared caches what an origin answers a request the middleware gave an Authorization', async () => {
    let sent: string | null = null;
    const response = await throughMiddleware('/', {
      middleware: () => {
        return new Response(null, {
          headers: {
            'x-middleware-rewrite': 'https://elsewhere.example/feed',
            'x-middleware-override-headers': 'authorization',
            'x-middleware-request-authorization': 'Bearer token',
          },
        });
      },
      origin: (request) => {
        sent = request.headers.get('authorization');
        return new Response('<rss/>', { headers: { 'cache-control': PUBLIC } });
      },
    });

    expect(sent).toBe('Bearer token');
    expect(response.headers.get('cache-control')).toBe('private, max-age=60');
  });
});
