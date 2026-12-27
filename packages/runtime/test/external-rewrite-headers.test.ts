import {
  CACHE_OUTCOME_HEADER,
  FUNCTION_HEADER,
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  HEADER_RULES_AFTER_HEADER,
  HEADER_RULES_JUDGED_HEADER,
  HEADER_RULES_LEFT_HEADER,
  INVALIDATED_REVISION_HEADER,
  INVALIDATED_TAGS_HEADER,
  KEPT_GENERATION_HEADER,
  KEPT_GENERATION_VALUE,
  MIDDLEWARE_DONE_HEADER,
  PROXIED_ANSWER_HEADER,
  ROUTED_HEADER,
  WINDOWED_REVISION_HEADER,
  WINDOWED_TAGS_HEADER,
} from '@stayingupwind/core/paas';
import { PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * Routing's headers on another origin's answer to an external rewrite: only those the origin does
 * not name, as Next.js sends the origin's whatever its router collected
 * (`withRoutingHeadersOverProxied`).
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// The one route handler here hands back another origin's answer as it came, unless a test says.
vi.mock(import('../src/node-bridge.ts'), () => {
  const relayed = (): Promise<Response> => fetch('https://upstream.test/page');
  return { invokeNodeHandler: vi.fn(relayed) };
});

const MIDDLEWARE = '/_middleware';
const RELAY = '/api/relay';
const RULE_LINK = '<https://site.example/>; rel="canonical"';
const MIDDLEWARE_LINK = '<https://site.example/ru>; rel="canonical"';
const UPSTREAM_LINK = '<https://upstream.example/page>; rel="canonical"';

/** What a header rule of `next.config` sets on every path, and what it sets with its middleware. */
const RULES = {
  link: RULE_LINK,
  'x-robots-tag': 'noindex',
  'content-type': 'text/rule',
  'cache-control': 'public, max-age=600',
  'x-rule': 'rule',
  'set-cookie': 'rule=1; Path=/',
};
const MIDDLEWARES = {
  link: MIDDLEWARE_LINK,
  'x-robots-tag': 'none',
  'x-middleware': 'middleware',
  'set-cookie': 'middleware=1; Path=/',
};

/**
 * A build whose header rule sets `rules` on every path, that rewrites `/external` to another origin,
 * with a rule of its own on the match, and whose route handler at `/api/relay` fetches that origin
 * itself.
 */
function deployment(rules: Readonly<Record<string, string>> = RULES): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: [{ sourceRegex: '^/.*$', headers: rules }],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [
          {
            sourceRegex: '^/external$',
            destination: 'https://upstream.test/page',
            headers: { 'x-later': 'later' },
          },
        ],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [{ id: RELAY, kind: 'app-route', pathname: RELAY }],
    },
    pathnames: [RELAY],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

const middleware: WebHandler = () => {
  return Promise.resolve(
    new Response(null, { headers: { 'x-middleware-next': '1', ...MIDDLEWARES } }),
  );
};
const relay: NodeHandler = () => Promise.resolve();
const app: AppModule = {
  entries: {
    [MIDDLEWARE]: () => ({ handler: middleware }),
    [RELAY]: () => ({ handler: relay }),
  },
};
/** A request the edge ran the middleware for, and one it judged the header rules of as well. */
const FROM_THE_EDGE = { [MIDDLEWARE_DONE_HEADER]: '1' };
const JUDGED_BY_THE_EDGE = { ...FROM_THE_EDGE, [HEADER_RULES_JUDGED_HEADER]: '1' };

/** The headers `pathname` is answered with, where the origin answers with `upstream`. */
async function answered(
  upstream: Record<string, string>,
  headers: Record<string, string> = {},
  pathname = '/external',
): Promise<Headers> {
  // Bytes rather than a string, which would name a type of its own.
  const origin = new Response(new TextEncoder().encode('upstream'), { headers: upstream });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(origin));
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`https://app.test${pathname}`, { headers }),
    waitUntil: () => {
      // Nothing is scheduled.
    },
  });
  await response.body?.cancel();
  return response.headers;
}

/** Every header but the cookies, which `getSetCookie` reads. */
function fields(headers: Headers): Record<string, string> {
  return Object.fromEntries([...headers].filter(([name]) => name !== 'set-cookie'));
}

/** Only what is under the platform's prefix. */
function platformFields(headers: Headers): Record<string, string> {
  return Object.fromEntries(
    [...headers].filter(([name]) => name.startsWith(PLATFORM_HEADER_PREFIX)),
  );
}

describe('routing’s headers on an answer an external rewrite proxied', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('leave every header the origin names as the origin said it, an empty one too', async () => {
    const upstream = {
      link: UPSTREAM_LINK,
      'x-robots-tag': 'all',
      'content-type': 'text/upstream',
      'cache-control': 'private, max-age=5',
      'x-rule': '',
      'x-middleware': 'upstream',
      'x-later': 'upstream',
    };

    expect(fields(await answered(upstream))).toStrictEqual(upstream);
  });

  it('go out where the origin names none, the middleware’s in place of a rule’s', async () => {
    expect(fields(await answered({}))).toStrictEqual({
      link: MIDDLEWARE_LINK,
      'x-robots-tag': 'none',
      'content-type': 'text/rule',
      'cache-control': 'public, max-age=600',
      'x-rule': 'rule',
      'x-middleware': 'middleware',
      'x-later': 'later',
    });
  });

  it('go out with the origin’s cookies, neither side’s lost', async () => {
    const headers = await answered({ 'set-cookie': 'upstream=1; Path=/' });

    expect(headers.getSetCookie()).toStrictEqual([
      'rule=1; Path=/',
      'middleware=1; Path=/',
      'upstream=1; Path=/',
    ]);
  });

  it('stay behind where their own `Connection` names them, whatever the origin’s does', async () => {
    const rules = { ...RULES, connection: 'Content-Type, X-Rule, not a name' };
    vi.mocked(getStore).mockReturnValue(deployment(rules));

    for (const upstream of [{}, { connection: 'keep-alive' }, { 'x-rule': 'upstream' }]) {
      expect(fields(await answered(upstream))).toStrictEqual({
        ...upstream,
        link: MIDDLEWARE_LINK,
        'x-robots-tag': 'none',
        'cache-control': 'public, max-age=600',
        'x-middleware': 'middleware',
        'x-later': 'later',
      });
    }
  });

  it('leave their cookies behind with `Connection`, and the origin’s alone', async () => {
    const rules = { ...RULES, connection: 'Set-Cookie' };
    vi.mocked(getStore).mockReturnValue(deployment(rules));

    const headers = await answered({ 'set-cookie': 'upstream=1; Path=/' });

    expect(headers.getSetCookie()).toStrictEqual(['upstream=1; Path=/']);
  });

  /**
   * The edge that ran the middleware lays the middleware's on the answer after this, where a rule's
   * may stand already: the answer names what routing laid on it (`PROXIED_ANSWER_HEADER`).
   */
  it('are named to the edge that ran the middleware, none the origin named among them', async () => {
    const headers = await answered({ link: UPSTREAM_LINK, 'x-rule': '' }, FROM_THE_EDGE);

    expect(fields(headers)).toStrictEqual({
      link: UPSTREAM_LINK,
      'x-robots-tag': 'noindex',
      'content-type': 'text/rule',
      'cache-control': 'public, max-age=600',
      'x-rule': '',
      'x-later': 'later',
      [PROXIED_ANSWER_HEADER]: '1,cache-control,content-type,x-later,x-robots-tag',
    });
  });

  it('say so where the origin named every one', async () => {
    const upstream = { ...RULES, 'x-later': 'upstream' };

    const headers = await answered(upstream, FROM_THE_EDGE);

    expect(headers.get(PROXIED_ANSWER_HEADER)).toBe('1');
  });

  /**
   * What the runtime says to the edge, and to itself, on an answer is its own word: another origin
   * that names a header under the platform's prefix says nothing by it.
   */
  const CLAIMED = {
    [CACHE_OUTCOME_HEADER]: 'accepted',
    [FUNCTION_HEADER]: 'elsewhere',
    [HEADER_RULES_AFTER_COOKIE_COUNT_HEADER]: '9',
    [HEADER_RULES_AFTER_HEADER]: 'x-robots-tag',
    [HEADER_RULES_LEFT_HEADER]: '1',
    [INVALIDATED_REVISION_HEADER]: '9',
    [INVALIDATED_TAGS_HEADER]: '*',
    [KEPT_GENERATION_HEADER]: KEPT_GENERATION_VALUE,
    [PROXIED_ANSWER_HEADER]: '1,link',
    [ROUTED_HEADER]: 'elsewhere',
    [WINDOWED_REVISION_HEADER]: '9',
    [WINDOWED_TAGS_HEADER]: '*',
    [`${PLATFORM_HEADER_PREFIX}offer`]: 'page',
  };

  it.each([
    ['in answer to a client', {}, {}],
    [
      'told by the edge of its middleware',
      FROM_THE_EDGE,
      { [PROXIED_ANSWER_HEADER]: '1,cache-control,content-type,x-later,x-robots-tag,x-rule' },
    ],
    [
      'told by the edge of its rules as well',
      JUDGED_BY_THE_EDGE,
      {
        [HEADER_RULES_AFTER_COOKIE_COUNT_HEADER]: '0',
        [HEADER_RULES_AFTER_HEADER]: 'x-later',
        [HEADER_RULES_LEFT_HEADER]: '1',
        [PROXIED_ANSWER_HEADER]: `1,${HEADER_RULES_AFTER_HEADER},${HEADER_RULES_AFTER_COOKIE_COUNT_HEADER},x-later`,
      },
    ],
  ])('take none of the platform’s from the origin, %s', async (_, request, expected) => {
    const headers = await answered({ link: UPSTREAM_LINK, ...CLAIMED }, request);

    expect(headers.get('link')).toBe(UPSTREAM_LINK);
    expect(platformFields(headers)).toStrictEqual(expected);
  });

  /** The application's own answer, whatever it was made of: not one a rewrite proxied. */
  it.each(['1', '1,link', 'link'])(
    'go over an answer a route handler hands back as it came, one that says %s too',
    async (said) => {
      const upstream = {
        link: UPSTREAM_LINK,
        'x-robots-tag': 'all',
        [PROXIED_ANSWER_HEADER]: said,
      };

      const headers = await answered(upstream, FROM_THE_EDGE, RELAY);

      expect({
        link: headers.get('link'),
        robots: headers.get('x-robots-tag'),
        proxied: headers.get(PROXIED_ANSWER_HEADER),
      }).toStrictEqual({
        link: `${RULE_LINK}, ${UPSTREAM_LINK}`,
        robots: 'noindex',
        proxied: null,
      });
    },
  );

  /**
   * A policy is no exception: the origin's stands over the application's, as under `next start`. An
   * application that needs its own answers from a route handler.
   */
  describe('a security policy', () => {
    const OWN = { 'content-security-policy': "default-src 'self'", 'x-frame-options': 'DENY' };
    const ORIGINS = { 'content-security-policy': 'default-src *', 'x-frame-options': 'ALLOWALL' };

    function policy(headers: Headers): Record<string, string | null> {
      return Object.fromEntries(Object.keys(OWN).map((name) => [name, headers.get(name)]));
    }

    it.each([
      ['a client', {}],
      ['the edge that ran the middleware', FROM_THE_EDGE],
    ])('is the origin’s where it names one, in answer to %s', async (_, request) => {
      vi.mocked(getStore).mockReturnValue(deployment(OWN));

      expect(policy(await answered(ORIGINS, request))).toStrictEqual(ORIGINS);
    });

    it('is the application’s where the origin names none', async () => {
      vi.mocked(getStore).mockReturnValue(deployment(OWN));

      expect(policy(await answered({}))).toStrictEqual(OWN);
    });

    it.each([
      ['its own', {}, ORIGINS, ORIGINS],
      ['a header rule’s over its own', OWN, ORIGINS, OWN],
    ])('is %s on a route handler’s answer', async (_, rules, set, expected) => {
      vi.mocked(getStore).mockReturnValue(deployment(rules));
      vi.mocked(invokeNodeHandler).mockImplementationOnce(async () => {
        const upstream = await fetch('https://upstream.test/page');
        return new Response(upstream.body, { headers: set });
      });

      const headers = await answered({ 'content-security-policy': 'none' }, FROM_THE_EDGE, RELAY);

      expect(policy(headers)).toStrictEqual(expected);
    });
  });
});
