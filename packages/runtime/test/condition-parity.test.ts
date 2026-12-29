import { type Route, type RouteHas } from '@next/routing';
import { headerRulesFor } from '@stayingupwind/core/manifest';
import { middlewareApplies } from '@stayingupwind/core/paas';
import { withCookiesRead } from '@stayingupwind/core/request';
import { generateInterceptionRoutesRewrites } from 'next/dist/lib/generate-interception-routes-rewrites.js';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination.js';
import { describe, expect, it } from 'vitest';

import { resolveWithCookies } from '../src/routing-cookies.ts';
import { matcherRoutes, routingRoutes, wholeValueOnly } from '../src/routing-routes.ts';

interface Example {
  readonly condition: RouteHas;
  readonly query?: string;
  readonly headers?: Record<string, string>;
  readonly host?: string;
  /**
   * What Next.js's own server reads another value of, or otherwise, than the router: the last of a
   * query key a rule names, the first of a cookie (`repeated`), and a cookie's name without the space
   * after it (`spaced`); or a choice a matcher asks to be missing, which is closed in a group here
   * (`choice`).
   */
  readonly apart?: 'choice' | 'repeated' | 'spaced';
}

const examples: Example[] = [
  {
    condition: { type: 'header', key: 'x-role', value: 'admin' },
    headers: { 'x-role': 'superadmin' },
  },
  {
    condition: { type: 'header', key: 'x-role', value: '^admin$' },
    headers: { 'x-role': 'superadmin' },
  },
  { condition: { type: 'header', key: 'x-empty' }, headers: { 'x-empty': '' } },
  { condition: { type: 'query', key: 'empty' }, query: '?empty=' },
  { condition: { type: 'header', key: 'X-Role', value: 'admin' }, headers: { 'x-role': 'admin' } },
  {
    condition: { type: 'header', key: 'x-role', value: 'admin' },
    headers: { 'x-role': 'administrator' },
  },
  // Each end of a choice holds the alternative beside it alone (`^admin|owner$`).
  {
    condition: { type: 'header', key: 'x-role', value: 'admin|owner' },
    headers: { 'x-role': 'admins' },
    apart: 'choice',
  },
  {
    condition: { type: 'header', key: 'x-role', value: 'admin|owner' },
    headers: { 'x-role': 'superadmin' },
  },
  {
    condition: { type: 'header', key: 'x-role', value: 'admin|owner' },
    headers: { 'x-role': 'owner' },
  },
  // A pattern's own text, which the router compares a value with besides.
  { condition: { type: 'header', key: 'x-role', value: 'a+b' }, headers: { 'x-role': 'a+b' } },
  { condition: { type: 'header', key: 'x-role', value: 'a+b' }, headers: { 'x-role': '^a+b$' } },
  { condition: { type: 'header', key: 'x-role', value: '' }, headers: { 'x-role': 'admin' } },
  { condition: { type: 'query', key: 'role', value: 'admin' }, query: '?role=superadmin' },
  {
    condition: { type: 'query', key: 'role', value: '^admin$' },
    query: '?role=user&role=admin',
    apart: 'repeated',
  },
  {
    condition: { type: 'query', key: 'role', value: '^admin$' },
    query: '?role=admin&role=user',
    apart: 'repeated',
  },
  { condition: { type: 'query', key: 'role', value: '^admin$' }, query: '?role=admin&role=admin' },
  {
    condition: { type: 'query', key: 'role', value: '^admin$' },
    query: '?role=user&%72ole=admin',
    apart: 'repeated',
  },
  {
    condition: { type: 'query', key: 'role', value: '(?<as>a.+)' },
    query: '?role=user&role=admin',
    apart: 'repeated',
  },
  {
    condition: { type: 'query', key: 'role', value: '.*' },
    query: '?role=&role=admin',
    apart: 'repeated',
  },
  { condition: { type: 'query', key: 'role' }, query: '?role=&role=admin', apart: 'repeated' },
  { condition: { type: 'query', key: 'role' }, query: '?role=admin&role=', apart: 'repeated' },
  { condition: { type: 'query', key: 'role' }, query: '?role=&role=', apart: 'repeated' },
  { condition: { type: 'cookie', key: 'empty' }, headers: { cookie: 'empty=' } },
  { condition: { type: 'cookie', key: 'empty', value: '' }, headers: { cookie: 'empty=' } },
  { condition: { type: 'cookie', key: 'empty', value: '.*' }, headers: { cookie: 'empty=' } },
  { condition: { type: 'cookie', key: 'role' }, headers: { cookie: 'role=admin' } },
  {
    condition: { type: 'cookie', key: 'role', value: 'admin' },
    headers: { cookie: 'role=superadmin' },
  },
  {
    condition: { type: 'cookie', key: 'role', value: '^admin$' },
    headers: { cookie: 'role=user; role=admin' },
    apart: 'repeated',
  },
  {
    condition: { type: 'cookie', key: 'role', value: '^admin$' },
    headers: { cookie: 'role=admin; role=user' },
    apart: 'repeated',
  },
  {
    condition: { type: 'cookie', key: 'role' },
    headers: { cookie: 'role =admin' },
    apart: 'spaced',
  },
  { condition: { type: 'cookie', key: 'token', value: '^a=b$' }, headers: { cookie: 'token=a=b' } },
  { condition: { type: 'host', value: 'example' } },
  { condition: { type: 'host', value: 'example.com' }, host: 'example.com' },
  { condition: { type: 'host', value: 'example.com' }, host: 'Example.com:3000' },
  { condition: { type: 'host', value: 'example.com' }, host: 'www.example.com' },
  {
    condition: { type: 'host', value: String.raw`(?<shop>.*)\.example\.com` },
    host: 'a.example.com',
  },
];

/** Values that are no pattern, which Next.js's own server fails on, compared as they are written. */
const MALFORMED: Example[] = ['[', 'public)|(?:private'].flatMap((value) => {
  const condition: RouteHas = { type: 'header', key: 'x-pattern', value };
  return [value, 'public', '(?:private)'].map((sent) => {
    return {
      condition,
      headers: { 'x-pattern': sent },
    };
  });
});

const HELD = 'x-rule-held';

/** A middleware's matcher as the Function hands it to its router for a request with `headers`. */
function matcherOf(matcher: Route, headers: Example['headers']): Route[] {
  return matcherRoutes(withCookiesRead([matcher], new Headers(headers)));
}

/** The headers a rule sets on a request at the edge, of a deployment this adapter built. */
function judgedAtEdge(rule: Parameters<typeof routingRoutes>[0][number], example: Example) {
  return headerRulesFor(
    {
      headerRules: [{ ...rule, headers: rule.headers ?? {} }],
      routerReferences: 'one-pass',
      routesAsWritten: true,
    },
    urlOf(example),
    new Headers(example.headers),
  ).headers;
}

function city(value: string, field: string): Route {
  return {
    sourceRegex: '^/page$',
    has: [{ type: 'cookie', key: 'city', value }],
    headers: { [field]: 'yes' },
  };
}

/** `rule` with the example's condition, as one it asks for or as one it asks to be missing. */
function conditioned(rule: Route, { condition }: Example, missing: boolean): Route {
  return { ...rule, ...(missing ? { missing: [condition] } : { has: [condition] }) };
}

function urlOf({ host = 'app.example.test', query = '' }: Example): URL {
  return new URL(`https://${host}/page${query}`);
}

/** The decision of the server Next.js runs itself, of the same condition (`matchHas`). */
function heldByNext(
  example: Example,
  missing: boolean,
  repeatedValues?: Parameters<typeof matchHas>[4],
): boolean {
  const { condition, headers, host = 'app.example.test' } = example;
  const url = urlOf(example);
  const query = Object.fromEntries(
    [...new Set(url.searchParams.keys())].map((key) => {
      const values = url.searchParams.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    }),
  );
  const asked = { headers: { ...headers, host } } as unknown as Parameters<typeof matchHas>[0];
  const conditions = [condition] as Parameters<typeof matchHas>[2];
  const taken = missing
    ? matchHas(asked, query, [], conditions, repeatedValues)
    : matchHas(asked, query, conditions, [], repeatedValues);
  return taken !== false;
}

/** Use the installed router's decisions instead of copying its matcher into the test. */
async function routed(
  example: Example,
  routes: { readonly beforeMiddleware?: Route[]; readonly middlewareMatchers?: Route[] },
): Promise<{ readonly invoked: boolean; readonly headers: Headers }> {
  let invoked = false;
  const { resolvedHeaders } = await resolveWithCookies({
    url: urlOf(example),
    headers: new Headers(example.headers),
    requestBody: new ReadableStream({
      start(controller) {
        controller.close();
      },
    }),
    buildId: 'build',
    basePath: '',
    pathnames: ['/page'],
    routes: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      ...routes,
    },
    invokeMiddleware: () => {
      invoked = true;
      return Promise.resolve({});
    },
  });
  return { invoked, headers: resolvedHeaders ?? new Headers() };
}

describe('a condition is read as the server Next.js runs itself reads it', () => {
  describe.each([false, true])('as a missing condition: %s', (missing) => {
    it.each([...examples, ...MALFORMED])(
      'of a middleware, at the edge and in the Function: $condition with $query $headers $host',
      async (example) => {
        const matcher = conditioned({ sourceRegex: '^/page$' }, example, missing);
        const applies = middlewareApplies(
          [matcher],
          '',
          urlOf(example),
          new Headers(example.headers),
        );

        expect(applies).toBe(
          (await routed(example, { middlewareMatchers: matcherOf(matcher, example.headers) }))
            .invoked,
        );
      },
    );

    it.each([...examples, ...MALFORMED])(
      'of a header rule, at the edge and in the Function: $condition with $query $headers $host',
      async (example) => {
        const headers = { [HELD]: '1' };
        const rule = { ...conditioned({ sourceRegex: '^/page$' }, example, missing), headers };
        const judged = judgedAtEdge(rule, example);
        const { headers: resolved } = await routed(example, {
          beforeMiddleware: routingRoutes([rule]),
        });

        expect(new Headers(judged).has(HELD)).toBe(resolved.has(HELD));
      },
    );

    it.each(examples.filter(({ apart }) => apart === undefined || apart === 'choice'))(
      'of a header rule, by Next.js: $condition with $query $headers $host',
      (example) => {
        const headers = { [HELD]: '1' };
        const rule = { ...conditioned({ sourceRegex: '^/page$' }, example, missing), headers };

        expect(new Headers(judgedAtEdge(rule, example)).has(HELD)).toBe(
          heldByNext(example, missing),
        );
      },
    );

    it.each(
      examples.filter(
        ({ apart, condition }) =>
          apart === undefined || (apart === 'repeated' && condition.type === 'query'),
      ),
    )('of a middleware, by Next.js: $condition with $query $headers $host', (example) => {
      const matcher = conditioned({ sourceRegex: '^/page$' }, example, missing);

      expect(middlewareApplies([matcher], '', urlOf(example), new Headers(example.headers))).toBe(
        heldByNext(example, missing, 'every-value'),
      );
    });
  });
});

/**
 * A file, and any answer of a page behind a middleware, takes its rules' headers from the edge: a
 * rule for `lang=(?<lang>.*)` that sets `x-lang: :lang` set the five characters `$lang` there.
 */
describe('what a condition of a header rule matched', () => {
  const shop = String.raw`(?<shop>.*)\.example\.com`;

  it.each<Example & { readonly value: string; readonly set: string }>([
    {
      condition: { type: 'cookie', key: 'lang', value: '(?<lang>.*)' },
      headers: { cookie: 'a=1; lang=ja' },
      value: 'is $lang, $lang',
      set: 'is ja, ja',
    },
    {
      condition: { type: 'cookie', key: 'session-id' },
      headers: { cookie: 'session-id=a$1' },
      value: '[$sessionid]',
      set: '[a$1]',
    },
    {
      condition: { type: 'header', key: 'x-user' },
      headers: { 'x-user': 'me' },
      value: '$xuser of $1',
      set: 'me of page',
    },
    { condition: { type: 'query', key: 'q' }, query: '?q=%26a&q=b', value: '$q', set: '&a' },
    {
      condition: { type: 'host', value: shop },
      host: 'one.example.com',
      value: '$shop',
      set: 'one',
    },
    // A host whose pattern names a group is known by it alone.
    {
      condition: { type: 'host', value: shop },
      host: 'one.example.com',
      value: '$host',
      set: '$host',
    },
    {
      condition: { type: 'host', value: 'one.example.com' },
      host: 'one.example.com',
      value: 'on $host',
      set: 'on one.example.com',
    },
    // What refers to nothing is left as it is written.
    { condition: { type: 'query', key: 'q' }, query: '?q=a', value: '$lang$', set: '$lang$' },
  ])(
    'is filled in at the edge as in the Function: $value to $set',
    async ({ value, set, ...example }) => {
      const rule = {
        sourceRegex: '^/(page)$',
        has: [example.condition],
        headers: { [HELD]: value },
      };
      const { headers } = await routed(example, { beforeMiddleware: routingRoutes([rule]) });

      expect(judgedAtEdge(rule, example)).toStrictEqual({ [HELD]: set });
      expect(headers.get(HELD)).toBe(set);
    },
  );
});

/**
 * GHSA-v3w4-h9c5-whmh: the router every application's Function carries, whichever Next.js it is
 * built with, runs the middleware unless every value of a repeated query key allows it not to.
 */
describe('a query key the request repeats, in the installed router', () => {
  const named: Example = { condition: { type: 'query', key: 'role', value: 'admin' } };
  const open: Example = { condition: { type: 'query', key: 'role', value: 'guest' } };

  it.each([
    { query: '?role=admin&role=guest', runs: true },
    { query: '?role=guest&role=admin', runs: true },
    { query: '?role=guest&%72ole=admin', runs: true },
    { query: '?role=guest&role=guest', runs: false },
  ])('is read by every value: $query', async ({ query, runs }) => {
    for (const { example, missing } of [
      { example: { ...named, query }, missing: false },
      { example: { ...open, query }, missing: true },
    ]) {
      const matcher = conditioned({ sourceRegex: '^/page$' }, example, missing);

      expect((await routed(example, { middlewareMatchers: [matcher] })).invoked).toBe(runs);
    }
  });
});

/**
 * Next.js's own server reads the first value of a cookie the request repeats, and the router the last,
 * so that one a visitor added after their own had the middleware passed over which Next.js runs. It
 * runs wherever either of them runs it.
 */
describe('a cookie the request repeats, at the edge and in the Function', () => {
  const admin: Example = { condition: { type: 'cookie', key: 'role', value: 'admin' } };

  it.each([
    { cookie: 'role=admin; role=guest', has: true, missing: true },
    { cookie: 'role=guest; role=admin', has: true, missing: true },
    { cookie: 'role=admin; role=admin', has: true, missing: false },
    { cookie: 'role=admin; role=', has: true, missing: true },
    { cookie: 'role=guest; role=guest', has: false, missing: true },
    // One sent escaped is read decoded, repeated or not.
    { cookie: 'role=%61dmin; role=guest', has: true, missing: true },
    { cookie: 'role=guest; role=%61dmin', has: true, missing: true },
    { cookie: 'role=%61dmin', has: true, missing: false },
    { cookie: 'role=%2561dmin', has: false, missing: true },
  ])('is read by every value: $cookie', async ({ cookie, ...runs }) => {
    const example = { ...admin, headers: { cookie } };
    const url = urlOf(example);
    for (const missing of [false, true]) {
      const matcher = conditioned({ sourceRegex: '^/page$' }, example, missing);
      const middlewareMatchers = matcherOf(matcher, example.headers);
      const expected = missing ? runs.missing : runs.has;

      expect((await routed(example, { middlewareMatchers })).invoked).toBe(expected);
      expect(middlewareApplies([matcher], '', url, new Headers(example.headers))).toBe(expected);
    }
  });
});

/** Whether a rule whose one condition is `condition` holds, in the Function's router and at the edge. */
async function held(
  example: Example,
  missing: boolean,
): Promise<{ router: boolean; edge: boolean }> {
  const rule = {
    ...conditioned({ sourceRegex: '^/page$' }, example, missing),
    headers: { [HELD]: '1' },
  };
  const { headers } = await routed(example, { beforeMiddleware: routingRoutes([rule]) });
  return {
    router: headers.has(HELD),
    edge: new Headers(judgedAtEdge(rule, example)).has(HELD),
  };
}

/**
 * Read as they were written, a rule for `pro` held for `trial-pro` in the router and at the edge.
 * Asked of every pattern with every value, in a header, a query key and a cookie, of Next.js too.
 */
describe('a pattern of a rule, against a value of each kind', () => {
  it.each([
    ['New%20York', 'New York'],
    ['New%2520York', 'New York'],
    ['New%2520York', 'New%20York'],
    ['New+York', 'New York'],
    [encodeURIComponent('東京'), '東京'],
    [encodeURIComponent('São Paulo'), 'São Paulo'],
    ['Paris%2FLyon', 'Paris/Lyon'],
    ['a%3Bb%3Dc', 'a;b=c'],
    ['a%xx', 'a%xx'],
    ['', '.*'],
  ])('decodes city=%s exactly once before matching %s', async (raw, value) => {
    const condition = { type: 'cookie', key: 'city', value } as const;
    const example: Example = { condition, headers: { cookie: `city=${raw}` } };
    const holds = heldByNext(example, false);

    await expect(held(example, false)).resolves.toStrictEqual({ router: holds, edge: holds });
    await expect(held(example, true)).resolves.toStrictEqual({ router: !holds, edge: !holds });
  });

  it('is met by the last of a repeated cookie, once it is decoded', async () => {
    const condition = { type: 'cookie', key: 'city', value: 'New York' } as const;
    const met = (cookie: string) => held({ condition, headers: { cookie } }, false);

    await expect(met('city=New%20York; city=Paris')).resolves.toStrictEqual({
      router: false,
      edge: false,
    });
    await expect(met('city=Paris; city=New%20York')).resolves.toStrictEqual({
      router: true,
      edge: true,
    });
  });

  it('matches the cookies before and after middleware without changing their wire values', async () => {
    const sent = 'city=New%20York';
    const changed = `city=${encodeURIComponent('東京')}`;
    const request = new Headers({ cookie: sent });
    const forwarded = new Headers({ cookie: changed });
    let seen: string | null = null;
    const result = await resolveWithCookies({
      url: new URL('https://app.example.test/page'),
      headers: request,
      requestBody: new ReadableStream(),
      buildId: 'b',
      basePath: '',
      pathnames: ['/page'],
      routes: {
        beforeMiddleware: routingRoutes([city('New York', 'x-before')]),
        beforeFiles: routingRoutes([city('東京', 'x-after')]),
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
      },
      invokeMiddleware: ({ headers }) => {
        seen = headers.get('cookie');
        return Promise.resolve({ requestHeaders: forwarded });
      },
    });

    expect(seen).toBe(sent);
    expect(request.get('cookie')).toBe(sent);
    expect(forwarded.get('cookie')).toBe(changed);
    expect(result.resolvedHeaders?.get('x-before')).toBe('yes');
    expect(result.resolvedHeaders?.get('x-after')).toBe('yes');
  });

  const patterns = [
    undefined,
    '',
    'pro',
    '^pro$',
    '^pro',
    'pro|team',
    '(?:pro|team)',
    '(?<plan>pro|team)',
    'pro.*',
    '.*',
    '(?<plan>.*)',
    '(?<plan>.+)',
    String.raw`v\d+`,
  ];
  const values = [
    '',
    'pro',
    'PRO',
    'trial-pro',
    'pro-trial',
    'team',
    'pro-or-team',
    'team-pro',
    'free',
    'v12',
    'v12-beta',
    `pro${'-'.repeat(5000)}`,
    // The text of a pattern closed at both ends, which the router compares a value with besides.
    '^pro$',
    '^(?:pro|team)$',
  ];
  const kinds = [
    { type: 'header', carrying: (value: string) => ({ headers: { plan: value } }) },
    {
      type: 'query',
      carrying: (value: string) => ({ query: `?plan=${encodeURIComponent(value)}` }),
    },
    { type: 'cookie', carrying: (value: string) => ({ headers: { cookie: `plan=${value}` } }) },
  ] as const;

  it.each(
    kinds.flatMap(({ type, carrying }) => patterns.map((pattern) => ({ type, pattern, carrying }))),
  )('is met as Next.js has it met, in a $type: $pattern', async ({ type, pattern, carrying }) => {
    const condition: RouteHas = {
      type,
      key: 'plan',
      ...(pattern !== undefined && { value: pattern }),
    };
    const judged = await Promise.all(
      values.map(async (value) => {
        const example = { condition, ...carrying(value) };
        return {
          value,
          has: await held(example, false),
          missing: await held(example, true),
          next: heldByNext(example, false),
        };
      }),
    );

    expect(judged.map(({ value, has, missing }) => ({ value, has, missing }))).toStrictEqual(
      judged.map(({ value, next }) => {
        return {
          value,
          has: { router: next, edge: next },
          missing: { router: !next, edge: !next },
        };
      }),
    );
  });

  /** A value with a line in it, which `.` does not take, met one in part of it. */
  it('is not met by the first line of a value', async () => {
    const example: Example = {
      condition: { type: 'query', key: 'plan', value: '(?<plan>.+)' },
      query: '?plan=pro%0Aanything',
    };

    expect(heldByNext(example, false)).toBe(false);
    await expect(held(example, false)).resolves.toStrictEqual({ router: false, edge: false });
  });

  /**
   * An intercepting route is rewritten to for a navigation from the page it is under, told by a
   * pattern Next.js writes with neither end, for the server to close.
   */
  it('has an intercepting route intercept from the pages it is for alone', async () => {
    const [rewrite] = generateInterceptionRoutesRewrites(['/feed/(..)photo/[id]'], '');
    const [condition] = rewrite?.has ?? [];
    const from = (page: string): Promise<{ router: boolean; edge: boolean }> =>
      held({ condition: condition as RouteHas, headers: { 'next-url': page } }, false);

    await expect(from('/feed')).resolves.toStrictEqual({ router: true, edge: true });
    await expect(from('/feed/new')).resolves.toStrictEqual({ router: true, edge: true });
    await expect(from('/en/feed')).resolves.toStrictEqual({ router: false, edge: false });
    await expect(from('/feedback')).resolves.toStrictEqual({ router: false, edge: false });
  });
});

/**
 * Next.js's own server holds a matcher's pattern to the whole of a value (`matchHas`), where the
 * router takes a part of one: the middleware is passed over only for a value the pattern covers.
 */
describe("a missing condition of a middleware's matcher, in the Function and at the edge", () => {
  const word = { type: 'header', key: 'x-plan', value: 'public' } as const;
  const choice = { type: 'header', key: 'x-plan', value: 'public|open' } as const;
  const malformed = { ...word, value: 'public)|(?:private' };

  it.each([
    { condition: word, plan: 'public', runs: false },
    { condition: word, plan: 'public-draft', runs: true },
    { condition: word, plan: 'notpublic', runs: true },
    { condition: choice, plan: 'open', runs: false },
    { condition: choice, plan: 'public-draft', runs: true },
    // The pattern's own text, which the router compares a value with besides.
    { condition: word, plan: '^(?:public)$', runs: true },
    { condition: choice, plan: 'public|open', runs: true },
    { condition: choice, plan: '^(?:public|open)$', runs: true },
    // No pattern by itself, and one once it is closed in a group.
    { condition: malformed, plan: 'public', runs: true },
    { condition: malformed, plan: 'public-draft', runs: true },
    { condition: malformed, plan: 'private', runs: true },
    { condition: malformed, plan: 'public)|(?:private', runs: true },
    { condition: choice, plan: 'not-open', runs: true },
    { condition: { ...word, value: 'public.*' }, plan: 'public-draft', runs: false },
    { condition: { type: 'header', key: 'x-plan' } as const, plan: 'any', runs: false },
    // An empty pattern asks only that the header is there, as in Next.js's own server.
    { condition: { ...word, value: '' }, plan: 'any', runs: false },
  ])('$condition.value runs the middleware for $plan: $runs', async ({ condition, plan, runs }) => {
    const headers = { 'x-plan': plan };
    const matcher = conditioned({ sourceRegex: '^/page$' }, { condition }, true);
    const { invoked } = await routed(
      { condition, headers },
      { middlewareMatchers: matcherRoutes([matcher]) },
    );

    expect(invoked).toBe(runs);
    expect(
      middlewareApplies(
        [matcher],
        '',
        new URL('https://app.example.test/page'),
        new Headers(headers),
      ),
    ).toBe(runs);
  });

  /** The router compares a value with this text too, so the text must be one no request arrives with. */
  it('is judged by a pattern whose own text neither a query nor a header can carry', () => {
    const text = wholeValueOnly('public');
    const sent = new URLSearchParams({ plan: text }).toString();

    expect(new URLSearchParams(sent).get('plan')).not.toBe(text);
    expect(() => new Headers({ 'x-plan': text })).toThrow(TypeError);
  });
});
