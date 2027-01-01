import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import type { Route } from '@stayingupwind/core/bundle';
import {
  FUNCTION_HEADER,
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  HEADER_RULES_AFTER_HEADER,
  HEADER_RULES_JUDGED_HEADER,
  HEADER_RULES_LEFT_HEADER,
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_ETAG_HEADER,
  MIDDLEWARE_REWRITE_STATUS_HEADER,
  MIDDLEWARE_SET_COOKIE_HEADER,
  MISDIRECTED_STATUS,
  ORIGINAL_URL_HEADER,
  ROUTED_HEADER,
} from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { decodeHandOff, encodeHandOff } from '../src/handoff.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { withRoutingOf } from '../src/resolve-request.ts';
import type { RoutedInput } from '../src/serve.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * The header rules of `next.config` on a request the edge ran the middleware for, and judged those
 * rules for on the request as the client sent it (`HEADER_RULES_JUDGED_HEADER`): routing leaves them
 * out, for the edge to lay, and the answer says so (`HEADER_RULES_LEFT_HEADER`). Next.js judges them
 * once, ahead of the middleware; judged here, on the request as the middleware left it, the rules of
 * the path the client asked for were lost, and those of the path it was rewritten to were added.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

vi.mock(import('../src/node-bridge.ts'), () => {
  const render = vi.fn(() => Promise.resolve(new Response('page')));
  return { invokeNodeHandler: render };
});

const ASKED = '/asked';
const TARGET = '/target';
const MOVED = '/moved';
const MIDDLEWARE = '/_middleware';

/**
 * The router runs for real: a rule for the path asked for, one for the path the middleware rewrote
 * it to, one for a header the middleware set, and a redirect, all ahead of the middleware.
 */
function deployment(placedIn?: string, kind = 'app-page'): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: [
          { sourceRegex: `^${ASKED}$`, headers: { 'x-asked': 'rule' } },
          { sourceRegex: `^${TARGET}$`, headers: { 'x-target': 'rule' } },
          {
            sourceRegex: '^/.*$',
            headers: { 'x-changed': 'rule' },
            has: [{ type: 'header', key: 'x-set-by-middleware' }],
          },
          { sourceRegex: `^${MOVED}$`, headers: { Location: TARGET }, status: 308 },
        ],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [
        {
          id: TARGET,
          kind,
          pathname: TARGET,
          ...(placedIn !== undefined && { function: placedIn }),
        },
      ],
    },
    pathnames: [TARGET],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    renderedPages: new Set(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

const page: NodeHandler = () => Promise.resolve();

/** A deployment whose middleware lets every request through, counting the times it runs. */
function passing(
  handler: NodeHandler = page,
  status = 200,
): { app: AppModule; runs: () => number } {
  let runs = 0;
  const middleware: WebHandler = () => {
    runs += 1;
    return Promise.resolve(new Response(null, { status, headers: { 'x-middleware-next': '1' } }));
  };
  return {
    app: {
      entries: {
        [MIDDLEWARE]: () => ({ handler: middleware }),
        [TARGET]: () => ({ handler }),
      },
    },
    runs: () => runs,
  };
}

/** Exercise res.setHeader on a real Node response, without a listening socket. */
function onNodeResponse(handler: NodeHandler, status = 200): AppModule {
  vi.mocked(invokeNodeHandler).mockImplementationOnce(async (input) => {
    const req = new IncomingMessage(new Socket());
    const res = new ServerResponse(req);
    if (input.status !== undefined) res.statusCode = input.status;
    await input.handler(req, res, { requestMeta: input.requestMeta });
    const headers = new Headers();
    for (const [name, value] of Object.entries(res.getHeaders())) {
      const values = Array.isArray(value) ? value : [value];
      for (const one of values) headers.append(name, String(one));
    }
    return new Response(null, { headers, status: res.statusCode });
  });
  return passing(handler, status).app;
}

/**
 * The request the edge sends on once its middleware has rewritten `/asked` to `to` and set a
 * request header, with the platform's `headers` beside it.
 */
function fromTheEdge(headers: Record<string, string>, to = TARGET): Request {
  return new Request(`https://app.test${to}`, {
    headers: {
      [ORIGINAL_URL_HEADER]: `https://app.test${ASKED}`,
      'x-set-by-middleware': '1',
      ...headers,
    },
  });
}

const RAN_AND_JUDGED = { [MIDDLEWARE_DONE_HEADER]: '1', [HEADER_RULES_JUDGED_HEADER]: '1' };

function handle(app: AppModule, request: Request): Promise<Response> {
  return handleRequest({
    app,
    edge: { entries: {} },
    request,
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
}

/** Count rule-list allocations while the production router prepares its tables. */
function countedRoutes(routes: readonly Route[]) {
  let allocations = 0;
  class RuleList extends Array<Route> {
    constructor(length: number) {
      super(length);
      allocations += 1;
    }
  }
  const values = new RuleList(0);
  values.push(...routes);
  allocations = 0;
  return { values, allocations: () => allocations };
}

describe('the header rules ahead of the middleware, where the edge ran it', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.stubGlobal('__ARKOR_FUNCTION_NAME__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['pages', 'pages-api'])(
    'lets %s read the middleware status and explicitly replace it with 200',
    async (kind) => {
      vi.mocked(getStore).mockReturnValue(deployment(undefined, kind));
      const app = onNodeResponse((_req, res) => {
        res.setHeader('x-started-with', String(res.statusCode));
        res.statusCode = 200;
        return Promise.resolve();
      });
      const request = fromTheEdge({ ...RAN_AND_JUDGED, [MIDDLEWARE_REWRITE_STATUS_HEADER]: '503' });
      const result = await handle(app, request);
      expect(result.headers.get('x-started-with')).toBe('503');
      expect(result.status).toBe(200);
    },
  );

  it('keeps a continuation status on a Pages API that leaves it alone', async () => {
    const store = deployment(undefined, 'pages-api');
    store.manifest.routing.beforeMiddleware.length = 0;
    vi.mocked(getStore).mockReturnValue(store);
    const app = onNodeResponse((_req, res) => {
      res.setHeader('x-started-with', String(res.statusCode));
      return Promise.resolve();
    }, 503);
    const result = await handle(app, new Request(`https://app.test${TARGET}`, { method: 'POST' }));
    expect(result.headers.get('x-started-with')).toBe('503');
    expect(result.status).toBe(503);
  });

  it.each([
    ['pages-api', 'ja'],
    ['pages', 'ja'],
    ['app-route', 'en'],
  ])('honors the order of next.config and %s response headers', async (kind, expected) => {
    const store = deployment(undefined, kind);
    store.manifest.routing.beforeMiddleware.push({
      sourceRegex: `^${TARGET}$`,
      headers: {
        'Content-Language': 'en',
        'x-remove': 'rule',
        'Content-Disposition': 'attachment; filename="products.csv"',
      },
    });
    vi.mocked(getStore).mockReturnValue(store);
    const app = onNodeResponse((_req, res) => {
      res.setHeader('x-initial', res.getHeader('content-language') ?? 'none');
      res.setHeader('Content-Language', 'ja');
      res.setHeader('Content-Disposition', 'attachment; filename="products-ja.csv"');
      res.removeHeader('x-remove');
      return Promise.resolve();
    });

    const result = await handle(app, new Request(`https://app.test${TARGET}`));

    expect(result.headers.get('x-initial')).toBe(kind === 'app-route' ? 'none' : 'en');
    expect(result.headers.get('x-remove')).toBe(kind === 'app-route' ? 'rule' : null);
    expect(result.headers.get('x-target')).toBe('rule');
    expect(result.headers.get('content-language')).toBe(expected);
    expect(result.headers.get('content-disposition')).toBe(
      expected === 'ja'
        ? 'attachment; filename="products-ja.csv"'
        : 'attachment; filename="products.csv"',
    );
  });

  it.each(['pages', 'pages-api'])(
    'keeps the configured type and honors a removal after an edge rewrite to %s',
    async (kind) => {
      const store = deployment(undefined, kind);
      store.manifest.routing.beforeMiddleware.push({
        sourceRegex: `^${ASKED}$`,
        headers: {
          'Content-Type': 'application/xhtml+xml',
          'Cache-Control': 'public, max-age=120',
          'X-Paper': 'shop',
        },
      });
      vi.mocked(getStore).mockReturnValue(store);
      const app = onNodeResponse((_req, res) => {
        res.setHeader('x-initial', res.getHeader('x-paper') ?? 'none');
        res.removeHeader('x-paper');
        // Next.js supplies these defaults only if the router and the page both left them unset.
        if (res.getHeader('Content-Type') === undefined)
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
        if (res.getHeader('Cache-Control') === undefined)
          res.setHeader('Cache-Control', 'private, no-store');
        return Promise.resolve();
      });
      const result = await handle(app, fromTheEdge(RAN_AND_JUDGED));

      expect(result.headers.get('x-initial')).toBe('shop');
      expect(result.headers.has('x-paper')).toBe(false);
      expect(result.headers.get(HEADER_RULES_AFTER_HEADER)?.split(',')).toContain('x-paper');
      expect(result.headers.get('content-type')).toBe('application/xhtml+xml');
      expect(result.headers.get('cache-control')).toBe('public, max-age=120');
      expect(result.headers.has('x-changed')).toBe(false);
      expect(result.headers.has('x-target')).toBe(false);
    },
  );

  it.each(['pages', 'pages-api'])(
    'compares the %s response to the initial fields as Fetch transmits them',
    async (kind) => {
      const store = deployment(undefined, kind);
      store.manifest.routing.beforeMiddleware.push({
        sourceRegex: `^${ASKED}$`,
        headers: {
          'x-paper': ' \tshop \t',
          'x-space': ' \u{A0}shop\u{A0} ',
          'x-changed-paper': ' shop ',
        },
      });
      vi.mocked(getStore).mockReturnValue(store);
      const app = onNodeResponse((_req, res) => {
        expect(res.getHeader('x-paper')).toBe(' \tshop \t');
        res.setHeader('x-changed-paper', ' print ');
        return Promise.resolve();
      });
      const result = await handle(app, fromTheEdge(RAN_AND_JUDGED));

      expect(result.headers.get('x-paper')).toBe('shop');
      expect(result.headers.get('x-space')).toBe('\u{A0}shop\u{A0}');
      expect(result.headers.get(HEADER_RULES_AFTER_HEADER)).toBe('x-changed-paper');
    },
  );

  it.each(['pages', 'pages-api'])(
    'omits only an invalid header name expanded from a nested path before rendering %s',
    async (kind) => {
      const store = deployment(undefined, kind);
      store.manifest.routing.beforeMiddleware.push({
        sourceRegex: '^/catalog/(.+)$',
        headers: { 'x-item-$1': 'featured', 'x-section': '$1', 'x-paper': 'shop' },
      });
      vi.mocked(getStore).mockReturnValue(store);
      const app = onNodeResponse((_req, res) => {
        res.setHeader('x-initial', res.getHeader('x-section') ?? 'none');
        res.removeHeader('x-paper');
        return Promise.resolve();
      });
      const request = fromTheEdge({
        ...RAN_AND_JUDGED,
        [ORIGINAL_URL_HEADER]: 'https://app.test/catalog/tea/oolong',
      });
      const result = await handle(app, request);

      expect(result.status).toBe(200);
      expect(result.headers.get('x-initial')).toBe('tea/oolong');
      expect(result.headers.get('x-section')).toBe('tea/oolong');
      expect(result.headers.get(HEADER_RULES_AFTER_HEADER)?.split(',')).toStrictEqual([
        'x-initial',
        'x-paper',
      ]);
    },
  );

  it.each([
    [
      'pages',
      'text/html; charset=utf-8',
      'private, no-cache, no-store, max-age=0, must-revalidate',
      false,
    ],
    ['pages', 'text/csv', 'public, max-age=60', true],
    [
      'pages-api',
      'text/html; charset=utf-8',
      'private, no-cache, no-store, max-age=0, must-revalidate',
      true,
    ],
  ] as const)(
    'distinguishes %s defaults from overrides of a rule only the edge can judge (%s)',
    async (kind, type, caching, own) => {
      const store = deployment(undefined, kind);
      store.manifest.routing.beforeMiddleware.push({
        sourceRegex: `^${ASKED}$`,
        has: [{ type: 'header', key: 'x-presentation', value: 'print' }],
        headers: {
          'Content-Type': 'application/xhtml+xml',
          'Cache-Control': 'public, max-age=120',
        },
      });
      vi.mocked(getStore).mockReturnValue(store);
      const app = onNodeResponse((_req, res) => {
        res.setHeader('content-type', type);
        res.setHeader('cache-control', caching);
        return Promise.resolve();
      });
      const result = await handle(app, fromTheEdge(RAN_AND_JUDGED));
      const fields = result.headers.get(HEADER_RULES_AFTER_HEADER)?.split(',');

      expect(fields?.includes('content-type')).toBe(own);
      expect(fields?.includes('cache-control')).toBe(own);
    },
  );

  it('keeps Pages fields over rules the edge will lay, preserving its routing and cookie markers', async () => {
    const store = deployment(undefined, 'pages-api');
    store.manifest.routing.onMatch = [{ sourceRegex: '^/.*$', headers: { 'x-later': 'rule' } }];
    vi.mocked(getStore).mockReturnValue(store);
    const app = onNodeResponse((_req, res) => {
      res.setHeader('content-language', 'ja');
      res.setHeader('set-cookie', 'shop=ja');
      res.setHeader(HEADER_RULES_AFTER_HEADER, 'not-a-field');
      res.setHeader(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '17');
      return Promise.resolve();
    });
    const result = await handle(app, fromTheEdge(RAN_AND_JUDGED));

    expect(result.headers.get(HEADER_RULES_AFTER_HEADER)?.split(',')).toStrictEqual([
      'x-later',
      'content-language',
    ]);
    expect(result.headers.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe('0');
    expect(result.headers.getSetCookie()).toStrictEqual(['shop=ja']);
  });

  it('retains matching rule cookies in order, apart from ordinary header replacement', async () => {
    const store = deployment();
    const one = 'region=JP; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/';
    const two = 'theme=dark; Path=/';
    const three = 'matched=1; Path=/';
    store.manifest.routing.beforeMiddleware = [
      { sourceRegex: '^/.*$', headers: { 'Set-Cookie': one, 'X-Choice': 'first' } },
      { sourceRegex: '^/never$', headers: { 'Set-Cookie': 'no=1' } },
      { sourceRegex: '^/.*$', headers: { 'set-cookie': two, 'x-choice': 'last' } },
    ];
    store.manifest.routing.onMatch = [{ sourceRegex: '^/.*$', headers: { 'set-cookie': three } }];
    vi.mocked(getStore).mockReturnValue(store);
    const { app } = passing();
    const response = await handle(app, fromTheEdge({ [MIDDLEWARE_DONE_HEADER]: '1' }));

    expect(response.headers.getSetCookie()).toStrictEqual([one, two, three]);
    expect(response.headers.get('x-choice')).toBe('last');
    expect([...response.headers.keys()]).not.toContainEqual(
      expect.stringMatching(/^x-arkor-rule-cookie-/u),
    );
  });

  it('makes the lists routing reads once, and none for a request after the first', async () => {
    const store = deployment();
    const counted = countedRoutes(store.manifest.routing.beforeMiddleware);
    store.manifest.routing.beforeMiddleware = counted.values;
    vi.mocked(getStore).mockReturnValue(store);
    const { app } = passing();
    const first = await handle(app, fromTheEdge({ [MIDDLEWARE_DONE_HEADER]: '1' }));
    const made = counted.allocations();
    const second = await handle(app, fromTheEdge({ [MIDDLEWARE_DONE_HEADER]: '1' }));

    expect(first.headers.get('x-target')).toBe('rule');
    expect(second.headers.get('x-target')).toBe('rule');
    expect(made).toBeGreaterThan(0);
    expect(counted.allocations()).toBe(made);
  });

  it('leaves them out, and says so, where the edge judged them', async () => {
    const { app, runs } = passing();

    const response = await handle(app, fromTheEdge(RAN_AND_JUDGED));

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('page');
    expect(response.headers.get('x-target')).toBeNull();
    expect(response.headers.get('x-changed')).toBeNull();
    expect(response.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
    expect(runs()).toBe(0);
  });

  it('hands the middleware ETag to a page without the edge marker', async () => {
    const { app } = passing();
    const request = fromTheEdge({
      ...RAN_AND_JUDGED,
      [MIDDLEWARE_ETAG_HEADER]: '1',
      etag: '"edition"',
      'if-match': '"edition"',
    });
    await handle(app, request);
    const headers = vi.mocked(invokeNodeHandler).mock.calls[0]?.[0].request.headers;
    expect(headers?.get('etag')).toBe('"edition"');
    expect(headers?.has(MIDDLEWARE_ETAG_HEADER)).toBe(false);
  });

  it.each(['afterFiles', 'onMatch'] as const)(
    'names the fields the %s rules actually set after the deferred rules',
    async (phase) => {
      const store = deployment();
      const headers = {
        'cache-control': 'public,max-age=31536000,immutable',
        'x-later': phase,
        'set-cookie': 'later=1; Path=/',
      };
      const to = phase === 'afterFiles' ? '/intermediate' : TARGET;
      store.manifest.routing[phase] = [
        {
          sourceRegex: `^${to}$`,
          headers,
          ...(phase === 'afterFiles' && { destination: TARGET }),
        },
      ];
      vi.mocked(getStore).mockReturnValue(store);
      const { app, runs } = passing();

      const response = await handle(app, fromTheEdge(RAN_AND_JUDGED, to));

      expect(response.headers.get('cache-control')).toBe(headers['cache-control']);
      expect(response.headers.get('x-later')).toBe(phase);
      expect(response.headers.getSetCookie()).toStrictEqual([headers['set-cookie']]);
      expect(response.headers.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe('1');
      expect(response.headers.get(HEADER_RULES_AFTER_HEADER)?.split(',')).toStrictEqual([
        'cache-control',
        'set-cookie',
        'x-later',
      ]);
      expect(response.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
      expect(runs()).toBe(0);
    },
  );

  /** The edge takes the counted cookies off the end, to lay the middleware's and the rules' first. */
  it('keeps the later rules’ cookies after the handler’s, as the block it counts', async () => {
    const store = deployment();
    store.manifest.routing.onMatch = [
      { sourceRegex: `^${TARGET}$`, headers: { 'set-cookie': 'later=1; Path=/' } },
    ];
    vi.mocked(getStore).mockReturnValue(store);
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
      new Response('page', { headers: [['set-cookie', 'own=1; Path=/']] }),
    );
    const { app } = passing();

    const response = await handle(app, fromTheEdge(RAN_AND_JUDGED));

    expect(response.headers.getSetCookie()).toStrictEqual(['own=1; Path=/', 'later=1; Path=/']);
    expect(response.headers.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe('1');
  });

  it('replaces an application marker even when no later rule set a header', async () => {
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
      new Response('page', {
        headers: {
          [HEADER_RULES_AFTER_HEADER]: 'x-handler',
          [HEADER_RULES_AFTER_COOKIE_COUNT_HEADER]: '999',
          'x-handler': 'own',
        },
      }),
    );
    const { app } = passing();

    const response = await handle(app, fromTheEdge(RAN_AND_JUDGED));

    expect(response.headers.get('x-handler')).toBe('own');
    expect(response.headers.get(HEADER_RULES_AFTER_HEADER)).toBe('');
    expect(response.headers.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe('0');
    expect(response.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
  });

  /** What an edge from before it sends: the rules are laid here, as they always were. */
  it('lays them, and says nothing, where the edge judged none', async () => {
    const { app } = passing();

    const response = await handle(app, fromTheEdge({ [MIDDLEWARE_DONE_HEADER]: '1' }));

    expect(response.headers.get('x-target')).toBe('rule');
    expect(response.headers.get('x-changed')).toBe('rule');
    expect(response.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);
  });

  /** The edge sends the middleware's ahead of all this answer carries, a rule's cookies included. */
  it.each([
    ['leaves out a rule’s cookie the middleware the edge ran set too', 'choice=rule; Path=/', []],
    ['keeps one it did not set', 'ruled=1; Path=/', ['ruled=1; Path=/']],
  ])('%s', async (_, cookie, kept) => {
    const own = 'own=1; Path=/';
    const store = deployment();
    store.manifest.routing.beforeMiddleware = [
      { sourceRegex: `^${TARGET}$`, headers: { 'set-cookie': cookie } },
    ];
    vi.mocked(getStore).mockReturnValue(store);
    vi.mocked(invokeNodeHandler).mockResolvedValueOnce(
      new Response('page', { headers: [['set-cookie', own]] }),
    );
    const { app } = passing();
    const handed = {
      [MIDDLEWARE_DONE_HEADER]: '1',
      [MIDDLEWARE_SET_COOKIE_HEADER]: 'choice=renewed; Path=/',
    };

    const response = await handle(app, fromTheEdge(handed));

    expect(response.headers.getSetCookie()).toStrictEqual([...kept, own]);
  });

  /** A judging named without the middleware run is no one's: the request is routed whole. */
  it('lays them where the edge did not run the middleware', async () => {
    const { app, runs } = passing();
    const request = new Request(`https://app.test${TARGET}`, {
      headers: { [HEADER_RULES_JUDGED_HEADER]: '1' },
    });

    const response = await handle(app, request);

    expect(response.headers.get('x-target')).toBe('rule');
    expect(response.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);
    expect(runs()).toBe(1);
  });

  /**
   * The edge runs the middleware for a path a redirect claims, and hands it on as it came where the
   * middleware leaves it so: the redirect is the one Next.js makes there.
   */
  it('keeps the redirects ahead of the middleware', async () => {
    const { app } = passing();

    const response = await handle(app, fromTheEdge(RAN_AND_JUDGED, MOVED));

    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(TARGET);
    expect(response.headers.get('x-changed')).toBeNull();
    expect(response.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
    // Its destination for a body, and a `Refresh`, as Next.js's server answers a permanent redirect.
    expect(response.headers.get('refresh')).toBe(`0;url=${TARGET}`);
    await expect(response.text()).resolves.toBe(TARGET);
  });

  /**
   * A request another Function routed is answered with the routing it handed over, which it left
   * the rules out of by the same request's headers.
   */
  it('says so of a request another Function routed and handed over', async () => {
    const { app } = passing();
    const handOff = encodeHandOff({
      route: TARGET,
      pathname: TARGET,
      url: TARGET,
      headers: [
        ['x-collected', 'routing'],
        [HEADER_RULES_AFTER_HEADER, 'x-collected'],
        [HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '0'],
      ],
    });

    const judged = await handle(app, fromTheEdge({ ...RAN_AND_JUDGED, [ROUTED_HEADER]: handOff }));
    const unjudged = await handle(
      app,
      fromTheEdge({ [MIDDLEWARE_DONE_HEADER]: '1', [ROUTED_HEADER]: handOff }),
    );

    expect(judged.headers.get('x-collected')).toBe('routing');
    expect(judged.headers.get(HEADER_RULES_AFTER_HEADER)).toBe('x-collected');
    expect(judged.headers.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe('0');
    expect(judged.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
    expect(unjudged.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);
  });

  /**
   * The answer that says a route is another Function's is known by itself, not by its headers: the
   * edge sends the request on with the routing it hands over, which leaves the rules out, and the
   * Function that holds the route says so.
   */
  it('hands over a route of another Function as it did, its routing without the rules', async () => {
    vi.mocked(getStore).mockReturnValue(deployment('other'));
    const { app } = passing();

    const response = await handle(app, fromTheEdge(RAN_AND_JUDGED));

    expect(response.status).toBe(MISDIRECTED_STATUS);
    expect(response.headers.get(FUNCTION_HEADER)).toBe('other');
    expect(response.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);

    const handOff = decodeHandOff(response.headers.get(ROUTED_HEADER) ?? '');

    expect(handOff?.route).toBe(TARGET);
    expect(handOff?.headers.map(([name]) => name)).not.toContain('x-target');
  });

  /** A regeneration in the foreground is routed as the usual path routes the request. */
  it('leaves them out of what routing lays on a regeneration in the foreground', async () => {
    const store = deployment();
    const routed = (request: Request): Promise<Response> =>
      withRoutingOf({ request } as unknown as RoutedInput, store, new Response('render'));

    const judged = await routed(fromTheEdge(RAN_AND_JUDGED));
    const unjudged = await routed(fromTheEdge({ [MIDDLEWARE_DONE_HEADER]: '1' }));

    await expect(judged.text()).resolves.toBe('render');
    expect(judged.headers.get('x-target')).toBeNull();
    expect(judged.headers.get(HEADER_RULES_LEFT_HEADER)).toBe('1');
    expect(unjudged.headers.get('x-target')).toBe('rule');
    expect(unjudged.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);
  });
});
