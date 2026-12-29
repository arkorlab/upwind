import { type MiddlewareResult, resolveRoutes } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { settleRewrites, withEveryValue } from '../../src/rewritten-path.ts';
import { routingTables } from '../../src/routing-tables.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../../src/store.ts';

/**
 * The path and the query a client router's payload was rendered for, where a rewrite changed them.
 *
 * Next.js says it as `x-nextjs-rewritten-path`, and the client reads its route's parameters off it.
 * A middleware's rewrite says its own; a rewrite of `next.config` after it says the path it ended on,
 * over the middleware's (16.4, `resolve-routes.ts`). Here the intercepting route a middleware's
 * rewrite led to was told of the middleware's path rather than its own
 * (`interception-dynamic-segment-middleware`).
 *
 * It says the query as `x-nextjs-rewritten-query`, which the client keeps the page's payload under:
 * unsaid, two links rewritten to one page by their paths alone were one page to the client.
 */

const ORIGIN = 'https://app.example';
const BUILD_ID = 'b';
const PATH_HEADER = 'x-nextjs-rewritten-path';
const QUERY_HEADER = 'x-nextjs-rewritten-query';

/** The rewrite an intercepting route `[locale]/@modal/(.)[username]/p/[id]` is reached by. */
const INTERCEPTION: Route = {
  sourceRegex: '^/(?<nxtPlocale>[^/]+?)/(?<nxtPusername>[^/]+?)/p/(?<nxtPid>[^/]+?)(?:/)?$',
  destination: '/$nxtPlocale/(.)$nxtPusername/p/$nxtPid',
  has: [{ type: 'header', key: 'next-url' }],
};
const QUERY_ONLY: Route = { sourceRegex: '^/search$', destination: '/search?from=rule' };
const QUERY_AND_PATH: Route = { sourceRegex: '^/lookup$', destination: '/result?from=rule' };
const REPEATED: Route = { sourceRegex: '^/dupes$', destination: '/result?from=one&from=two' };
const REDIRECT: Route = {
  sourceRegex: '^/old$',
  destination: '/new',
  headers: { Location: '/new' },
  status: 307,
};
/** Two rules, the second of which takes the path back to where the first found it. */
const THERE: Route = { sourceRegex: '^/a$', destination: '/b' };
const BACK: Route = { sourceRegex: '^/b$', destination: '/a' };
const ELSEWHERE: Route = { sourceRegex: '^/ext$', destination: 'https://other.example/x' };
/** A rule ahead of the middleware, which then rewrites what the rule left. */
const AHEAD: Route = { sourceRegex: '^/pre$', destination: '/foo/pre' };
/** A rule ahead of the middleware, which then rewrites the query alone. */
const AHEAD_OF_QUERY: Route = { sourceRegex: '^/q$', destination: '/foo/query' };
/** A rule ahead of the middleware, which then sends the request to another origin. */
const AHEAD_OF_AWAY: Route = { sourceRegex: '^/off$', destination: '/foo/away' };
/** A destination past ASCII, which no header carries as it is. */
const ABROAD: Route = { sourceRegex: '^/jp$', destination: '/日本' };
/** A destination filled in from the path, of a rule that only asks the query something. */
const PREVIEWED: Route = {
  sourceRegex: '^/old/(?<nxtPslug>[^/]+?)$',
  destination: '/new/$nxtPslug',
  has: [{ type: 'query', key: 'preview' }],
};
/** A destination that takes in a query's value, which can be any character. */
const FOUND: Route = {
  sourceRegex: '^/find$',
  destination: '/found/$q',
  has: [{ type: 'query', key: 'q' }],
};
/** One page behind many paths, told apart by the query its rule fills in from each. */
const USER: Route = { sourceRegex: '^/u/(?<name>[^/]+?)$', destination: '/user?name=$name' };
/** Two rules, each with a query of its own. */
const FIRST: Route = { sourceRegex: '^/first$', destination: '/second?a=1&b=1' };
const SECOND: Route = { sourceRegex: '^/second$', destination: '/user?b=2' };
/** The same page, asked with a value of the client's query under another name. */
const ASKED: Route = {
  sourceRegex: '^/ask$',
  destination: '/user?w=$q',
  has: [{ type: 'query', key: 'q' }],
};
/** The same page under another path, with nothing said of the query. */
const PLAIN: Route = { sourceRegex: '^/plain$', destination: '/user' };
/** The same page, its query given a parameter that repeats, as `next build` adds one. */
const LISTED: Route = {
  sourceRegex: '^/list(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$',
  destination: '/user?by=rule&path=$1',
  added: { path: '/' },
};

/** A page under the base path, which no segment of its own path is. */
const UNDER_BASE: Route = {
  sourceRegex: '^/docs/r/(?<nxtPid>[^/]+?)$',
  destination: '/docs/item/$nxtPid',
};

function storeOf(): Store {
  const manifest = {
    buildId: BUILD_ID,
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: true,
      i18n: null,
    },
    routing: {
      beforeMiddleware: [REDIRECT, AHEAD, AHEAD_OF_QUERY, AHEAD_OF_AWAY],
      middlewareMatchers: [{ sourceRegex: '^/foo(?:/.*)?$' }],
      beforeFiles: [
        INTERCEPTION,
        QUERY_ONLY,
        QUERY_AND_PATH,
        REPEATED,
        THERE,
        BACK,
        ELSEWHERE,
        ABROAD,
        FOUND,
        PREVIEWED,
      ],
      afterFiles: [USER, FIRST, SECOND, ASKED, PLAIN, LISTED, UNDER_BASE],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: [
      {
        id: '/[locale]/(.)[username]/p/[id]',
        kind: 'app-page' as const,
        pathname: '/en/(.)foo/p/1',
      },
      { id: '/search', kind: 'app-page' as const, pathname: '/search' },
      { id: '/result', kind: 'app-page' as const, pathname: '/result' },
      { id: '/user', kind: 'app-page' as const, pathname: '/user' },
      { id: '/en/foo/user', kind: 'app-page' as const, pathname: '/en/foo/user' },
    ],
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    prerendersByPathname: new Map(),
    staticFiles: new Map(),
    ...routerPathnames(manifest),
    dynamicRoutes: routerDynamicRoutes(manifest),
  } as unknown as Store;
}

/**
 * A middleware that rewrites `/foo/…` behind the `en` locale, and says so as Next.js's does — and
 * `/foo/query` to its own path with a query, of which Next.js's says nothing here. `/foo/chosen` it
 * rewrites to a path a rule rewrites on, with a query it says.
 */
function middleware(url: URL): Promise<MiddlewareResult> {
  if (url.pathname === '/foo/chosen') {
    return Promise.resolve({
      rewrite: new URL('/second?m=1', url),
      responseHeaders: new Headers({ [PATH_HEADER]: '/second', [QUERY_HEADER]: 'm=1' }),
    });
  }
  if (url.pathname === '/foo/query') {
    return Promise.resolve({ rewrite: new URL(`${url.pathname}?x=1`, url) });
  }
  if (url.pathname === '/foo/away') {
    return Promise.resolve({ rewrite: new URL(`https://other.example${url.pathname}`) });
  }
  const rewrite = new URL(`/en${url.pathname}`, url);
  return Promise.resolve({
    rewrite,
    responseHeaders: new Headers({ [PATH_HEADER]: rewrite.pathname }),
  });
}

/** Whether a header of the host's own is among a response's. */
function carriesMark(headers: Headers): boolean {
  for (const name of headers.keys()) {
    if (name.startsWith('x-arkor-')) {
      return true;
    }
  }
  return false;
}

/** The response headers routing settles on for a request. */
async function settledFor(
  path: string,
  headers: Record<string, string>,
  basePath = '',
): Promise<Headers> {
  const store = storeOf();
  const url = new URL(path, ORIGIN);
  const request = new Headers(headers);
  let rewrite: URL | undefined;
  const result = await resolveRoutes({
    url,
    buildId: BUILD_ID,
    basePath,
    requestBody: new ReadableStream(),
    headers: request,
    pathnames: store.pathnames,
    routes: routingTables(store, url, { skipMiddleware: false, skipHeaderRules: false }),
    invokeMiddleware: async (context) => {
      const answer = await middleware(context.url);
      ({ rewrite } = answer);
      return answer;
    },
  });
  settleRewrites(withEveryValue(result), request, { basePath, asked: url, from: url, rewrite });
  return result.resolvedHeaders ?? new Headers();
}

/** The path said for a request, and whether a mark of the host's is left beside it. */
async function headersFor(path: string, headers: Record<string, string>) {
  const settled = await settledFor(path, headers);
  return { path: settled.get(PATH_HEADER) ?? undefined, marked: carriesMark(settled) };
}

/** The query said for a client router's request; `undefined` where nothing is said of it. */
async function queryFor(path: string) {
  const settled = await settledFor(path, { rsc: '1' });
  return settled.get(QUERY_HEADER) ?? undefined;
}

describe('the path a rewritten payload was rendered for', () => {
  it("is the intercepting route's, over the path of the middleware's rewrite before it", async () => {
    await expect(headersFor('/foo/p/1', { rsc: '1', 'next-url': '/' })).resolves.toStrictEqual({
      path: '/en/(.)foo/p/1',
      marked: false,
    });
  });

  it("is left as the middleware said it to a request that is not a client router's", async () => {
    await expect(headersFor('/foo/p/1', { 'next-url': '/' })).resolves.toStrictEqual({
      path: '/en/foo/p/1',
      marked: false,
    });
  });

  it('is said for a rewrite that changes the path back, as each rewrite is compared with its own', async () => {
    await expect(headersFor('/a', { rsc: '1' })).resolves.toStrictEqual({
      path: '/a',
      marked: false,
    });
  });

  it("is the middleware's over a rule's ahead of the middleware", async () => {
    await expect(headersFor('/pre', { rsc: '1' })).resolves.toStrictEqual({
      path: '/en/foo/pre',
      marked: false,
    });
  });

  it("is a rule's ahead of a middleware that rewrites the query alone", async () => {
    await expect(headersFor('/q', { rsc: '1' })).resolves.toStrictEqual({
      path: '/foo/query',
      marked: false,
    });
  });

  it("is not said where a middleware sends the request to another origin, a rule's ahead of it either", async () => {
    await expect(headersFor('/off', { rsc: '1' })).resolves.toStrictEqual({
      path: undefined,
      marked: false,
    });
  });

  it('is said, escaped, for a destination past ASCII', async () => {
    await expect(headersFor('/jp', { rsc: '1' })).resolves.toStrictEqual({
      path: '/%E6%97%A5%E6%9C%AC',
      marked: false,
    });
  });

  it('is said for a destination filled in from the path, though the rule asks the query something', async () => {
    await expect(headersFor('/old/x?preview=1', { rsc: '1' })).resolves.toStrictEqual({
      path: '/new/x',
      marked: false,
    });
  });

  it("is said, escaped, for a destination that takes in a query's value", async () => {
    await expect(headersFor('/find?q=日本', { rsc: '1' })).resolves.toStrictEqual({
      path: '/found/%E6%97%A5%E6%9C%AC',
      marked: false,
    });
  });

  it('is said without the base path, which the client counts for a segment of the page’s', async () => {
    const settled = await settledFor('/docs/r/5', { rsc: '1' }, '/docs');

    expect(settled.get(PATH_HEADER)).toBe('/item/5');
  });

  it('is not said of a request rewritten to another origin', async () => {
    await expect(headersFor('/ext', { rsc: '1' })).resolves.toStrictEqual({
      path: undefined,
      marked: false,
    });
  });

  it('is not said where a rewrite changed the query alone, nor where a rule redirected', async () => {
    await expect(headersFor('/search', { rsc: '1' })).resolves.toStrictEqual({
      path: undefined,
      marked: false,
    });
    await expect(headersFor('/old', { rsc: '1' })).resolves.toStrictEqual({
      path: undefined,
      marked: false,
    });
  });
});

describe('the query a rewritten payload was rendered with', () => {
  it('is what the rule filled in, apart for each path it was asked under', async () => {
    await expect(queryFor('/u/bob')).resolves.toBe('name=bob');
    await expect(queryFor('/u/alice')).resolves.toBe('name=alice');
  });

  it('is all the page was rendered with: the client’s under the rule’s', async () => {
    await expect(queryFor('/u/bob?tab=posts&name=eve')).resolves.toBe('tab=posts&name=bob');
  });

  it('is said of a rule with a query of its own, whatever the client’s', async () => {
    await expect(queryFor('/lookup?from=real')).resolves.toBe('from=rule');
    await expect(queryFor('/lookup?foo=1')).resolves.toBe('foo=1&from=rule');
    await expect(queryFor('/search')).resolves.toBe('from=rule');
    await expect(queryFor('/search?from=rule')).resolves.toBeUndefined();
  });

  it('holds every value the rule gives a key', async () => {
    await expect(queryFor('/dupes')).resolves.toBe('from=one&from=two');
    await expect(queryFor('/dupes?from=mine&page=2')).resolves.toBe('from=one&from=two&page=2');
    await expect(queryFor('/dupes?from=one&from=two')).resolves.toBeUndefined();
  });

  /**
   * The client of Next.js 16.2 reads of a key given twice the last value alone: said as two, the
   * payload of `/list/a/b` was shown for `/list/c/b`.
   */
  it('holds a list as the one text the path held it as', async () => {
    await expect(queryFor('/list/a/b')).resolves.toBe('by=rule&path=a%2Fb');
    await expect(queryFor('/list/b')).resolves.toBe('by=rule&path=b');
    await expect(queryFor('/list/a%2Fb/c')).resolves.toBe('by=rule&path=a%252Fb%2Fc');
  });

  /** Said as empty, `/list?path=one` and `/list?path=two` were one page to the client. */
  it('holds the client’s own where the path has nothing for a parameter', async () => {
    await expect(queryFor('/list')).resolves.toBe('by=rule');
    await expect(queryFor('/list?path=one')).resolves.toBe('path=one&by=rule');
    await expect(queryFor('/list/a?path=one')).resolves.toBe('path=a&by=rule');
  });

  it('is what the last of a run of rewrites came to', async () => {
    await expect(queryFor('/first?c=3')).resolves.toBe('c=3&a=1&b=2');
  });

  it('is the middleware’s with what a rule after it added, over what the middleware said', async () => {
    await expect(queryFor('/foo/chosen?c=3')).resolves.toBe('m=1&b=2');
  });

  it('is said where a middleware left the client’s out, and empty where nothing is left', async () => {
    await expect(queryFor('/foo/user?c=3')).resolves.toBe('');
  });

  it('does not hold the key the client’s router marks a payload’s request with', async () => {
    await expect(queryFor('/u/bob?_rsc=1a2b3')).resolves.toBe('name=bob');
    await expect(queryFor('/plain?c=3&_rsc=1a2b3')).resolves.toBeUndefined();
  });

  it('is said escaped, as a header has to carry it', async () => {
    await expect(queryFor('/ask?q=日本 1&z=a%26b')).resolves.toBe(
      'q=%E6%97%A5%E6%9C%AC%201&z=a%26b&w=%E6%97%A5%E6%9C%AC%201',
    );
  });

  it('is not said where no rewrite changed it', async () => {
    await expect(queryFor('/user?c=3')).resolves.toBeUndefined();
    await expect(queryFor('/plain?c=3')).resolves.toBeUndefined();
  });

  it('is not said to a request that is not a client router’s', async () => {
    const settled = await settledFor('/u/bob', {});

    expect(settled.has(QUERY_HEADER)).toBe(false);
  });

  it('is not said of a request sent to another origin, whose own answer says it', async () => {
    await expect(queryFor('/ext?c=3')).resolves.toBeUndefined();
    await expect(queryFor('/off?c=3')).resolves.toBeUndefined();
  });
});
