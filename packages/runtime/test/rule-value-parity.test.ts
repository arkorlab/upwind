import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { format, type UrlObject } from 'node:url';

import type { Route } from '@stayingupwind/core/bundle';
import { modifyRouteRegex } from 'next/dist/lib/redirect-status.js';
import type { NextConfigComplete } from 'next/dist/server/config-shared.js';
import { buildCustomRoute } from 'next/dist/server/lib/router-utils/filesystem.js';
import { getResolveRoutes } from 'next/dist/server/lib/router-utils/resolve-routes.js';
import { stringifyQuery } from 'next/dist/server/server-route-utils.js';
import { describe, expect, it, vi } from 'vitest';

import { withAddedNamed } from '../../adapter/src/added-parameters.ts';
import { sourceParser } from '../../adapter/src/rule-source.ts';
import { routingOf, untraced } from '../src/resolve-request.ts';
import { routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';

/**
 * Where a rule of `next.config` sends a request, and what it hands on of it: as Next.js's own server
 * does, whose router is asked here rather than copied. The rules are compiled as `next build`'s
 * adapter compiles them, and routed as the Function routes a request.
 */

// The bridge is Cloudflare's alone, and nothing here renders through it.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const BUILD_ID = 'build';
const HOST = 'acme.app.test';
/** The one page of the application: any path, which it is told as its parameter. */
const PAGE = '/[...all]';

type Conditions = NonNullable<Route['has']>;

interface Rule {
  readonly source: string;
  readonly destination: string;
  readonly has?: Conditions;
}

interface Config {
  readonly rewrites?: readonly Rule[];
  readonly redirects?: readonly Rule[];
}

interface Asked {
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A query as a page reads it. */
type Query = Readonly<Record<string, string | readonly string[]>>;

/** Where a request went: a page, with its path and its query as it reads them, or another URL. */
type Sent =
  | { readonly page: string; readonly query: Query }
  | { readonly url: string; readonly query: readonly (readonly [string, string])[] };

/** What the build's adapter compiles a rule with, beside its types (`build-complete.ts`). */
interface Converted {
  readonly src: string;
  readonly dest?: string;
  readonly status?: number;
  readonly headers?: Record<string, string>;
}

// It comes with no declarations of its own.
const { convertRedirects, convertRewrites } = createRequire(import.meta.url)(
  'next/dist/compiled/@vercel/routing-utils',
) as {
  convertRedirects: (rules: readonly Rule[], status: number) => Converted[];
  convertRewrites: (rules: readonly Rule[], internal: readonly string[]) => Converted[];
};

const TEMPORARY = 307;
const parse = sourceParser({ projectDir: import.meta.dirname });

function builtRewrite(rule: Rule): Route {
  const [converted] = convertRewrites([rule], ['nextInternalLocale']);
  const route = {
    source: rule.source,
    sourceRegex: modifyRouteRegex(converted?.src ?? ''),
    destination: converted?.dest,
    has: rule.has,
  };
  return withAddedNamed(route, rule, parse);
}

function builtRedirect(rule: Rule): Route {
  const [converted] = convertRedirects([rule], TEMPORARY);
  return {
    source: rule.source,
    sourceRegex: modifyRouteRegex(converted?.src ?? ''),
    headers: converted?.headers ?? {},
    status: converted?.status ?? TEMPORARY,
    has: rule.has,
  };
}

/** The rules as Next.js's own server loads them (`setupFsCheck`). */
function loaded(type: 'before_files_rewrite' | 'redirect', rules: readonly Rule[] = []): unknown[] {
  return rules.map((rule) => {
    return buildCustomRoute(
      type,
      { ...rule, ...(type === 'redirect' && { statusCode: TEMPORARY }) } as never,
      '',
      false,
    );
  });
}

/** A query as a page reads it: of a key given more than once, every value of it. */
function read(query: Readonly<Record<string, unknown>>): Query {
  const values = Object.entries(query).map(
    ([key, value]) => [key, Array.isArray(value) ? value.map(String) : String(value)] as const,
  );
  return Object.fromEntries(values);
}

/** A path as a page reads its parameter out of it (`getRouteMatcher`). */
function decoded(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => decodeURIComponent(segment))
    .join('/');
}

/**
 * A URL as whoever is asked for it reads it, to whom neither the order of the query's keys nor
 * whether a character that needs no escape is escaped says anything.
 */
function away(location: string): Sent {
  const { origin, pathname, hash, searchParams } = new URL(location, `https://${HOST}`);
  const query = [...searchParams].toSorted(([one], [other]) => (one < other ? -1 : 1));
  return { url: `${origin}${pathname}${hash}`, query };
}

/** What Next.js's own server does with the request. */
async function nextSends({ rewrites, redirects }: Config, asked: Asked): Promise<Sent> {
  const files = {
    buildId: BUILD_ID,
    headers: [],
    redirects: loaded('redirect', redirects),
    rewrites: {
      beforeFiles: loaded('before_files_rewrite', rewrites),
      afterFiles: [],
      fallback: [],
    },
    onMatchHeaders: [],
    getItem: () => Promise.resolve(null),
    getDynamicRoutes: () => [],
    getMiddlewareMatchers: () => {
      // It has no middleware.
    },
    handleLocale: (pathname: string) => ({ pathname }),
  } as unknown as Parameters<typeof getResolveRoutes>[0];
  const route = getResolveRoutes(
    files,
    { experimental: {}, basePath: '', i18n: null } as unknown as NextConfigComplete,
    () => '',
    {} as Parameters<typeof getResolveRoutes>[3],
    {} as Parameters<typeof getResolveRoutes>[4],
    {} as Parameters<typeof getResolveRoutes>[5],
  );
  const req = {
    url: asked.path,
    method: 'GET',
    headers: { host: HOST, ...asked.headers },
    socket: {},
  } as unknown as IncomingMessage;
  // As of an upgrade, which has it read no body.
  const { parsedUrl, statusCode } = await route({
    req,
    res: {} as ServerResponse,
    isUpgradeReq: true,
  } as Parameters<typeof route>[0]);
  if (statusCode !== undefined) {
    return away(format(parsedUrl as UrlObject));
  }
  if (typeof parsedUrl.protocol === 'string') {
    // What another origin is asked for (`proxyRequest`).
    const { query, ...target } = parsedUrl;
    const search = stringifyQuery(req as unknown as Parameters<typeof stringifyQuery>[0], query);
    return away(format({ ...target, search } as UrlObject));
  }
  return { page: decoded(parsedUrl.pathname ?? '/'), query: read(parsedUrl.query) };
}

function deployment({ rewrites = [], redirects = [] }: Config): Store {
  const manifest = {
    buildId: BUILD_ID,
    config: { basePath: '', trailingSlash: false, skipTrailingSlashRedirect: false, i18n: null },
    routing: {
      beforeMiddleware: redirects.map((rule) => builtRedirect(rule)),
      middlewareMatchers: [],
      beforeFiles: rewrites.map((rule) => builtRewrite(rule)),
      afterFiles: [],
      dynamicRoutes: [
        {
          source: PAGE,
          sourceRegex: '^/(?<nxtPall>.+?)(?:/)?$',
          destination: `${PAGE}?nxtPall=$nxtPall`,
        },
      ],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: [{ id: PAGE, kind: 'app-page' as const, pathname: PAGE }],
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    prerendersByPathname: new Map(),
    staticFiles: new Map(),
    ...routerPathnames(manifest as never),
    dynamicRoutes: routerDynamicRoutes(manifest),
  } as unknown as Store;
}

/** What the application's Function does with it. */
async function functionSends(config: Config, { path, headers = {} }: Asked): Promise<Sent> {
  const store = deployment(config);
  const url = new URL(path, `https://${HOST}`);
  const input = {
    app: { entries: {} },
    edge: { entries: {} },
    request: new Request(url),
    waitUntil: () => {
      // Nothing is scheduled by routing alone.
    },
  } as unknown as Parameters<typeof routingOf>[0];
  const routed = await routingOf(input, store, {
    url,
    headers: new Headers({ host: HOST, ...headers }),
    body: undefined,
    skipMiddleware: true,
    skipHeaderRules: false,
    trace: untraced(),
  });
  const location = routed.resolvedHeaders?.get('location');
  if (location !== null && location !== undefined) {
    return away(location);
  }
  if (routed.externalRewrite !== undefined) {
    return away(routed.externalRewrite.href);
  }
  const { nxtPall, ...query } = routed.invocationTarget?.query ?? {};
  return { page: `/${String(nxtPall)}`, query: read(query) };
}

/** Where every request for `paths` goes, by its path, as either sends it. */
async function bothSend(
  config: Config,
  paths: readonly string[],
): Promise<{ readonly byFunction: Record<string, Sent>; readonly byNext: Record<string, Sent> }> {
  const every = async (sends: typeof nextSends): Promise<Record<string, Sent>> => {
    return Object.fromEntries(
      await Promise.all(paths.map(async (path) => [path, await sends(config, { path })] as const)),
    );
  };
  return { byFunction: await every(functionSends), byNext: await every(nextSends) };
}

/** `value` as an address bar spells it in a path or a query. */
const spelled = encodeURIComponent;

const FROM_QUERY: Conditions[number] = { type: 'query', key: 'v' };
const FROM_HEADER: Conditions[number] = { type: 'header', key: 'x-v', value: '(?<v>.+)' };

/** Values an application's users have: names, addresses, searches, files, times, other URLs. */
const VALUES = [
  'acme',
  'a b',
  'a+b',
  'a@b.example',
  'été',
  '日本語',
  '👋',
  '100%',
  '50% & more',
  '%41',
  '%2F',
  '%2541',
  'a/b',
  '/a',
  'a?b',
  'a#b',
  'a&b',
  'a=b',
  'a&role=admin',
  'a&nxtPall=/admin',
  'a:b',
  '$1',
  '$&',
  '$nxtPall',
  '[id]',
  '[...all]',
  '"quoted"',
  '<b>',
  "~!*()'",
];

describe('a rewrite within the application', () => {
  const rewrites: Rule[] = [
    { source: '/in/:id', destination: '/page?role=viewer&id=:id' },
    { source: '/to/:id', destination: '/under/:id/end' },
    { source: '/both/:id', destination: '/under/:id?role=viewer&id=:id' },
    { source: '/unnamed/:id', destination: '/page?role=viewer' },
    { source: '/part/:id', destination: '/pre-:id?id=x-:id-y' },
    { source: '/two/:id/:other', destination: '/:other/:id?a=:other&b=:id' },
    { source: '/chain/:id', destination: '/in/:id' },
    { source: '/asked', has: [FROM_QUERY], destination: '/page?got=:v' },
    { source: '/header', has: [FROM_HEADER], destination: '/page?got=:v' },
    {
      source: '/host',
      has: [{ type: 'host', value: String.raw`(?<tenant>[a-z]+)\.app\.test` }],
      destination: '/t/:tenant?tenant=:tenant',
    },
  ];

  it.each(VALUES)('hands on a value of the path as Next.js does: %s', async (value) => {
    const id = spelled(value);
    const { byFunction, byNext } = await bothSend({ rewrites }, [
      `/in/${id}`,
      `/to/${id}`,
      `/both/${id}`,
      `/unnamed/${id}`,
      `/part/${id}`,
      `/two/${id}/x`,
      `/two/x/${id}`,
      `/chain/${id}`,
      `/in/${id}?page=2&id=mine`,
    ]);

    expect(byFunction).toStrictEqual(byNext);
  });

  it.each(VALUES)('hands on a value of the query as Next.js does: %s', async (value) => {
    const path = `/asked?v=${spelled(value)}`;
    const sent = await functionSends({ rewrites }, { path });

    expect(sent).toStrictEqual(await nextSends({ rewrites }, { path }));
    expect(sent).toStrictEqual({ page: '/page', query: { v: value, got: value } });
  });

  it.each(['acme', 'a b', 'a&role=admin', '100%', '%2F', '$1', 'a#b', 'a?b'])(
    'hands on a value of a header as Next.js does: %s',
    async (value) => {
      const asked = { path: '/header', headers: { 'x-v': value } };
      const sent = await functionSends({ rewrites }, asked);

      expect(sent).toStrictEqual(await nextSends({ rewrites }, asked));
      // One no part of the destination's path takes in goes on in the query by its own name as well.
      expect(sent).toStrictEqual({ page: '/page', query: { got: value, v: value } });
    },
  );

  it('hands on a value of the host as Next.js does', async () => {
    const asked = { path: '/host' };
    const sent = await functionSends({ rewrites }, asked);

    expect(sent).toStrictEqual(await nextSends({ rewrites }, asked));
    expect(sent).toStrictEqual({ page: '/t/acme', query: { tenant: 'acme' } });
  });

  /**
   * `@next/routing` sets each pair of a destination's query over the one before it, and a page was
   * told of the last value alone.
   */
  describe('whose query gives a key more than one value', () => {
    const repeating: Rule[] = [
      { source: '/tagged/:id', destination: '/page?tag=all&tag=:id' },
      { source: '/over/:id', destination: '/once/:id?tag=one&tag=two' },
      { source: '/once/:id', destination: '/page?tag=:id' },
      { source: '/kept/:id', destination: '/on?tag=:id&tag=two' },
      { source: '/on', destination: '/page?other=1' },
      { source: '/again/:id', destination: '/more/:id?tag=one&tag=two' },
      { source: '/more/:id', destination: '/page?tag=:id&tag=three&tag=:id' },
    ];

    it.each(VALUES)('hands on every value as Next.js does: %s', async (value) => {
      const id = spelled(value);
      const { byFunction, byNext } = await bothSend({ rewrites: repeating }, [
        `/tagged/${id}`,
        `/tagged/${id}?tag=mine&page=2`,
        `/over/${id}`,
        `/kept/${id}`,
        `/again/${id}?tag=mine&tag=yours`,
      ]);

      expect(byFunction).toStrictEqual(byNext);
    });

    it('hands them on in the order they are written', async () => {
      const asked = { path: '/again/b?tag=mine&page=2' };

      await expect(functionSends({ rewrites: repeating }, asked)).resolves.toStrictEqual({
        page: '/page',
        // A value of the path that names no segment of the destination's goes into its query too.
        query: { id: 'b', tag: ['b', 'three', 'b'], page: '2' },
      });
    });
  });

  /**
   * `next build` writes a parameter no part of the destination's path takes into its query as text
   * (`path=$1`), and a page was told `a/b` where Next.js hands it `['a', 'b']`, or an empty text over
   * the client's own where it says nothing.
   */
  describe('whose query is given a parameter that repeats, or that a request may leave out', () => {
    const adding: Rule[] = [
      { source: '/any/:path*', destination: '/page?by=rule' },
      { source: '/some/:path+', destination: '/page' },
      { source: '/maybe/:path?', destination: '/page?by=rule' },
      { source: '/dashed{-:path([a-z])}*', destination: '/page' },
      { source: '/both/:id/:path*', destination: '/page' },
      { source: '/said/:path*', destination: '/page?from=:path*' },
      { source: '/itself/:path*', destination: '/page?path=:path*' },
      { source: '/first/:path*', destination: '/second?one=1' },
      { source: '/second', destination: '/page?two=2' },
      { source: '/over/:path*', destination: '/any/x/y' },
      { source: '/gone/:path*', destination: '/any' },
    ];

    it.each(VALUES)('hands on its values as Next.js does: %s', async (value) => {
      const id = spelled(value);
      const { byFunction, byNext } = await bothSend({ rewrites: adding }, [
        `/any/${id}`,
        `/any/a/${id}/${id}`,
        `/some/${id}`,
        `/some/${id}/b`,
        `/maybe/${id}`,
        `/both/${id}`,
        `/both/a/${id}/b`,
        `/said/a/${id}`,
        `/itself/a/${id}`,
        `/first/a/${id}`,
        `/over/${id}`,
        `/gone/a/${id}`,
        // The client's own by that name stands only where the path has none.
        `/any/a?path=${id}`,
        `/any?path=${id}`,
        `/any?path=${id}&path=mine`,
        `/maybe?path=${id}`,
        `/first?path=${id}`,
      ]);

      expect(byFunction).toStrictEqual(byNext);
    });

    it.each([
      ['/any/a/b', { by: 'rule', path: ['a', 'b'] }],
      ['/any/a', { by: 'rule', path: ['a'] }],
      ['/any', { by: 'rule' }],
      ['/any?path=own', { by: 'rule', path: 'own' }],
      ['/maybe/a', { by: 'rule', path: 'a' }],
      ['/maybe', { by: 'rule' }],
      ['/dashed-a-b', { path: ['a', 'b'] }],
      ['/itself/a/b', { path: 'a/b' }],
      ['/first/a/b', { one: '1', two: '2', path: ['a', 'b'] }],
    ])('hands a page asked for as %s its values, and no more', async (asked, query) => {
      const sent = await functionSends({ rewrites: adding }, { path: asked });

      expect(sent).toStrictEqual({ page: '/page', query });
      expect(sent).toStrictEqual(await nextSends({ rewrites: adding }, { path: asked }));
    });
  });
});

describe('a rewrite to another origin', () => {
  const rewrites: Rule[] = [
    { source: '/ext/:id', destination: 'https://api.example/u/:id' },
    { source: '/extq/:id', destination: 'https://api.example/u?from=app&id=:id' },
    { source: '/extall/:rest*', destination: 'https://api.example/:rest*' },
    { source: '/chained/:id', destination: '/out?v=:id' },
    { source: '/repeated/:id', destination: '/out?v=all&v=:id' },
    { source: '/out', destination: 'https://api.example/out?from=app' },
    { source: '/exth', has: [FROM_HEADER], destination: 'https://api.example/u?got=:v' },
    { source: '/extp', has: [FROM_QUERY], destination: 'https://api.example/u/:v/end' },
    { source: '/exthas', has: [FROM_QUERY], destination: 'https://api.example/u/x?got=:v' },
  ];

  it.each(VALUES)('hands on a value of the path as Next.js does: %s', async (value) => {
    const id = spelled(value);
    const { byFunction, byNext } = await bothSend({ rewrites }, [
      `/ext/${id}`,
      `/extq/${id}`,
      `/extall/a/${id}`,
      `/chained/${id}`,
      `/repeated/${id}?v=mine`,
    ]);

    expect(byFunction).toStrictEqual(byNext);
  });

  it.each(VALUES)('hands on each value of a parameter that repeats: %s', async (value) => {
    const id = spelled(value);
    const adding: Rule[] = [
      { source: '/list/:path*', destination: 'https://api.example/u?from=app' },
      { source: '/list-then/:path*', destination: '/out?one=1' },
      { source: '/out', destination: 'https://api.example/out?from=app' },
    ];
    const { byFunction, byNext } = await bothSend({ rewrites: adding }, [
      '/list',
      `/list/${id}`,
      `/list/a/${id}`,
      `/list/a/${id}?path=mine`,
      `/list?path=${id}`,
      `/list-then/${id}/b`,
      `/list-then?path=${id}&path=b`,
    ]);

    expect(byFunction).toStrictEqual(byNext);
  });

  it.each(VALUES)('hands on the query of the request as Next.js does: %s', async (value) => {
    const v = spelled(value);
    const { byFunction, byNext } = await bothSend({ rewrites }, [
      `/ext/x?v=${v}`,
      `/ext/x?v=${v}&page=2`,
      // What the destination sets stands over what the request asks.
      `/extq/x?id=${v}`,
      `/out?from=${v}`,
      `/exthas?v=${v}`,
      `/chained/x?w=${v}`,
      `/chained/x?v=${v}`,
    ]);

    expect(byFunction).toStrictEqual(byNext);
  });

  /**
   * Next.js writes a value into a query that leaves the application as it stands, one of the
   * request's own query aside (`stringifyQuery`): a visitor who puts an `&` in it writes the other
   * origin a parameter of their own beside the application's, or over it. Kept the one value it is.
   */
  it('keeps a value one parameter of the query it goes on in, where Next.js would not', async () => {
    const value = 'a&role=admin&from=mallory#rest';
    const kept = {
      url: 'https://api.example/u',
      query: [
        ['from', 'app'],
        ['id', 'a&role=admin&from=mallory'],
      ],
    };

    await expect(
      functionSends({ rewrites }, { path: '/extq/a&role=admin&from=mallory' }),
    ).resolves.toStrictEqual(kept);
    await expect(
      functionSends({ rewrites }, { path: '/exth', headers: { 'x-v': value } }),
    ).resolves.toStrictEqual({
      url: 'https://api.example/u',
      query: [
        ['got', value],
        ['v', value],
      ],
    });
  });

  /** A fragment is never sent, so Next.js asks the other origin for what stands ahead of it. */
  it.each([
    ['a#b', 'https://api.example/u/a%23b/end'],
    ['a?b', 'https://api.example/u/a%3Fb/end'],
    [String.raw`a\b`, 'https://api.example/u/a%5Cb/end'],
  ])('keeps a value of the query within the path it goes on in: %s', async (value, url) => {
    await expect(
      functionSends({ rewrites }, { path: `/extp?v=${spelled(value)}` }),
    ).resolves.toStrictEqual({ url, query: [['v', value]] });
  });
});

describe('a redirect', () => {
  const redirects: Rule[] = [
    { source: '/go/:id', destination: '/to/:id' },
    { source: '/goq/:id', destination: '/to?from=old&id=:id' },
    { source: '/gox/:id', destination: 'https://other.example/:id?id=:id' },
    { source: '/goh', has: [FROM_QUERY], destination: '/:v' },
    { source: '/gohq', has: [FROM_QUERY], destination: '/to?got=:v' },
    { source: '/gohead', has: [FROM_HEADER], destination: '/to?got=:v#part' },
  ];

  it.each(VALUES)('hands on a value of the path as Next.js does: %s', async (value) => {
    const id = spelled(value);
    const { byFunction, byNext } = await bothSend({ redirects }, [
      `/go/${id}`,
      `/goq/${id}`,
      `/gox/${id}`,
      `/go/${id}?page=2`,
    ]);

    expect(byFunction).toStrictEqual(byNext);
  });

  it.each(VALUES)('hands on a value of the query as Next.js does: %s', async (value) => {
    const v = spelled(value);
    const { byFunction, byNext } = await bothSend({ redirects }, [
      `/goh?v=${v}`,
      `/gohq?v=${v}`,
      `/go/x?v=${v}`,
    ]);

    expect(byFunction).toStrictEqual(byNext);
  });

  /**
   * `/:v` with a value that begins with a slash is another host's address to a browser, which reads a
   * backslash as a slash and drops a tab or the end of a line.
   */
  it.each([
    '/evil.example',
    '//evil.example',
    String.raw`\evil.example`,
    String.raw`\/evil.example/x`,
    '\t/evil.example',
    '/\t/evil.example',
    '\r\n/evil.example',
  ])('stays on the site it was asked of, whatever a value begins with: %j', async (value) => {
    await expect(
      functionSends({ redirects }, { path: `/goh?v=${spelled(value)}` }),
    ).resolves.toHaveProperty('url', expect.stringMatching(/^https:\/\/acme\.app\.test\//u));
  });

  it('keeps a value one parameter of the query it goes on in, where Next.js would not', async () => {
    await expect(
      functionSends({ redirects }, { path: '/goq/a&from=mallory' }),
    ).resolves.toStrictEqual({
      url: `https://${HOST}/to`,
      query: [
        ['from', 'old'],
        ['id', 'a&from=mallory'],
      ],
    });
    await expect(
      functionSends({ redirects }, { path: '/gohead', headers: { 'x-v': 'a&x=1#other' } }),
    ).resolves.toStrictEqual({
      url: `https://${HOST}/to#part`,
      query: [['got', 'a&x=1#other']],
    });
  });
});
