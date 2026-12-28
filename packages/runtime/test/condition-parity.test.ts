import { type Route, type RouteHas } from '@next/routing';
import { headerRulesFor } from '@stayingupwind/core/manifest';
import { middlewareApplies } from '@stayingupwind/core/paas';
import { budgetPatterns, PatternBudgetExceededError } from '@stayingupwind/core/request';
import { generateInterceptionRoutesRewrites } from 'next/dist/lib/generate-interception-routes-rewrites.js';
import { getCookieParser } from 'next/dist/server/api-utils/get-cookie-parser.js';
import type { BaseNextRequest } from 'next/dist/server/base-http/index.js';
import { getMiddlewareRouteMatcher } from 'next/dist/shared/lib/router/utils/middleware-route-matcher.js';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination.js';
import { beforeAll, describe, expect, it } from 'vitest';

import { closedConditions } from '../../adapter/src/rule-conditions.ts';
import { resolveWithCookies } from '../src/routing-cookies.ts';
import { routingRoutes } from '../src/routing-routes.ts';

interface Example {
  readonly condition: RouteHas;
  /** One Next.js's own server reads apart from the router, and no browser sends. */
  readonly routersAlone?: true;
  readonly query?: string;
  readonly headers?: Record<string, string>;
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
  { condition: { type: 'query', key: 'role', value: 'admin' }, query: '?role=superadmin' },
  { condition: { type: 'query', key: 'role', value: '^admin$' }, query: '?role=user&role=admin' },
  { condition: { type: 'query', key: 'role', value: '^admin$' }, query: '?role=admin&role=user' },
  { condition: { type: 'query', key: 'role', value: '^admin$' }, query: '?role=admin&role=admin' },
  { condition: { type: 'query', key: 'role', value: '^admin$' }, query: '?role=user&%72ole=admin' },
  {
    condition: { type: 'query', key: 'role', value: '(?<as>a.+)' },
    query: '?role=user&role=admin',
  },
  { condition: { type: 'query', key: 'role', value: '.*' }, query: '?role=&role=admin' },
  { condition: { type: 'query', key: 'role' }, query: '?role=&role=admin' },
  { condition: { type: 'query', key: 'role' }, query: '?role=admin&role=' },
  { condition: { type: 'query', key: 'role' }, query: '?role=&role=' },
  { condition: { type: 'cookie', key: 'empty' }, headers: { cookie: 'empty=' } },
  {
    condition: { type: 'cookie', key: 'role', value: '^admin$' },
    headers: { cookie: 'role=user; role=admin' },
  },
  {
    condition: { type: 'cookie', key: 'role', value: '^admin$' },
    headers: { cookie: 'role=admin; role=user' },
  },
  {
    // The server takes the space off the cookie's name.
    condition: { type: 'cookie', key: 'role' },
    headers: { cookie: 'role =admin' },
    routersAlone: true,
  },
  { condition: { type: 'cookie', key: 'token', value: '^a=b$' }, headers: { cookie: 'token=a=b' } },
  { condition: { type: 'host', value: 'example' } },
  { condition: { type: 'header', key: 'x-pattern', value: '[' }, headers: { 'x-pattern': '[' } },
];

const HELD = 'x-rule-held';

/** `rule` with the example's condition, as one it asks for or as one it asks to be missing. */
function conditioned(rule: Route, { condition }: Example, missing: boolean): Route {
  return { ...rule, ...(missing ? { missing: [condition] } : { has: [condition] }) };
}

/** Use the installed router's decisions instead of copying its matcher into the test. */
async function routed(
  example: Example,
  routes: { readonly beforeMiddleware?: Route[]; readonly middlewareMatchers?: Route[] },
): Promise<{ readonly invoked: boolean; readonly headers: Headers }> {
  let invoked = false;
  const { resolvedHeaders } = await resolveWithCookies({
    url: new URL(`https://app.example.test/page${example.query ?? ''}`),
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

/** Whether Next.js's own server runs a middleware under the matcher, by its own reading of one. */
function serverRuns({ headers, query }: Example, { sourceRegex, has, missing }: Route): boolean {
  const request = {
    headers: { host: 'app.example.test', ...headers },
  } as unknown as BaseNextRequest;
  const parameters = new URLSearchParams(query);
  const asked: Record<string, string[]> = {};
  for (const key of parameters.keys()) {
    asked[key] = parameters.getAll(key);
  }
  try {
    return getMiddlewareRouteMatcher([
      { regexp: sourceRegex, originalSource: '/page', has, missing } as Parameters<
        typeof getMiddlewareRouteMatcher
      >[0][number],
    ])('/page', request, asked);
  } catch {
    // It answers a condition that is no pattern with an error, and never with the page.
    return true;
  }
}

describe('edge conditions agree with the installed Next.js router', () => {
  describe.each([false, true])('as a missing condition: %s', (missing) => {
    /** For every request either the router or Next.js's own server runs it for, and for no other. */
    it.each(examples)('of a middleware: $condition with $query $headers', async (example) => {
      const url = new URL(`https://app.example.test/page${example.query ?? ''}`);
      const matcher = conditioned({ sourceRegex: '^/page$' }, example, missing);
      const { invoked } = await routed(example, { middlewareMatchers: [matcher] });

      expect(middlewareApplies([matcher], url, new Headers(example.headers))).toBe(
        invoked || (example.routersAlone !== true && serverRuns(example, matcher)),
      );
    });

    it.each(examples)('of a header rule: $condition with $query $headers', async (example) => {
      const url = new URL(`https://app.example.test/page${example.query ?? ''}`);
      const headers = { [HELD]: '1' };
      const rule = { ...conditioned({ sourceRegex: '^/page$' }, example, missing), headers };
      const judged = headerRulesFor({ headerRules: [rule] }, url, new Headers(example.headers));
      const { headers: resolved } = await routed(example, { beforeMiddleware: [rule] });

      expect(new Headers(judged.headers).has(HELD)).toBe(resolved.has(HELD));
    });
  });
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
 * Next.js's own server holds a matcher's pattern to the whole of a value (`matchHas`), where the
 * router takes a part of one: the middleware is passed over only for a value the pattern covers.
 */
describe("a missing condition of a middleware's matcher", () => {
  const word = { type: 'header', key: 'x-plan', value: 'public' } as const;
  const choice = { type: 'header', key: 'x-plan', value: 'public|open' } as const;
  const malformed = { ...word, value: 'public)|(?:private' };

  it.each([
    { condition: word, plan: 'public', runs: false },
    { condition: word, plan: 'public-draft', runs: true },
    { condition: word, plan: 'notpublic', runs: true },
    { condition: choice, plan: 'open', runs: false },
    // The pattern's own text, which the router compares a value with besides.
    { condition: word, plan: '^(?:public)$', runs: true },
    { condition: choice, plan: '^(?:public|open)$', runs: true },
    // No pattern by itself, and one once it is closed in a group.
    { condition: malformed, plan: 'public', runs: true },
    { condition: malformed, plan: 'public-draft', runs: true },
    { condition: malformed, plan: 'private', runs: true },
    { condition: malformed, plan: 'public)|(?:private', runs: true },
    { condition: { ...word, value: 'public.*' }, plan: 'public-draft', runs: false },
    { condition: { type: 'header', key: 'x-plan' } as const, plan: 'any', runs: false },
    // An empty pattern asks only that the header is there, as in Next.js's own server.
    { condition: { ...word, value: '' }, plan: 'any', runs: false },
  ])('$condition.value runs the middleware for $plan: $runs', ({ condition, plan, runs }) => {
    const headers = { 'x-plan': plan };
    const matcher = conditioned({ sourceRegex: '^/page$' }, { condition }, true);

    expect(serverRuns({ condition, headers }, matcher)).toBe(runs);
    expect(
      middlewareApplies([matcher], new URL('https://app.example.test/page'), new Headers(headers)),
    ).toBe(runs);
  });

  /**
   * The server anchors a choice at its two ends alone, `^public|open$`, and passes the middleware
   * over for a value that only begins with the one or ends in the other. Held to the whole of each,
   * the middleware runs.
   */
  it.each(['public-draft', 'public|open', 'not-open'])(
    'runs it for a part of a choice: %s',
    (plan) => {
      const headers = new Headers({ 'x-plan': plan });
      const matcher = conditioned({ sourceRegex: '^/page$' }, { condition: choice }, true);

      expect(middlewareApplies([matcher], new URL('https://app.example.test/page'), headers)).toBe(
        true,
      );
    },
  );
});

/** Whether Next.js's own server has a rule hold whose one condition `condition` is (`matchHas`). */
function serverHolds(asked: Pick<Example, 'headers' | 'query'>, condition: RouteHas): boolean {
  const { headers: { cookie = '', ...headers } = {} } = asked;
  const request = {
    headers: { host: 'app.example.test', ...headers },
    cookies: getCookieParser({ cookie })(),
  } as unknown as BaseNextRequest;
  const query: Record<string, string> = Object.fromEntries(new URLSearchParams(asked.query));
  return matchHas(request, query, [condition] as Parameters<typeof matchHas>[2]) !== false;
}

/** Whether a rule holds, or that the edge leaves it to the router to say. */
type Judged = boolean | 'the router’s';

/** Whether a rule holds in the router, as a Function hands it the rule, and at the edge ahead of it. */
async function held(
  asked: Pick<Example, 'headers' | 'query'>,
  condition: RouteHas,
  missing: boolean,
): Promise<{ readonly router: boolean; readonly edge: Judged }> {
  const example = { ...asked, condition };
  const headers = { [HELD]: '1' };
  const [rule] = closedConditions([conditioned({ sourceRegex: '^/page$' }, example, missing)]);
  const carried = { sourceRegex: '^/page$', has: rule?.has, missing: rule?.missing, headers };
  const { headers: resolved } = await routed(example, {
    beforeMiddleware: routingRoutes([carried]),
  });
  const url = new URL(`https://app.example.test/page${asked.query ?? ''}`);
  let edge: Judged;
  try {
    const judged = headerRulesFor({ headerRules: [carried] }, url, new Headers(asked.headers));
    edge = new Headers(judged.headers).has(HELD);
  } catch (error) {
    if (!(error instanceof PatternBudgetExceededError)) {
      throw error;
    }
    edge = 'the router’s';
  }
  return { router: resolved.has(HELD), edge };
}

/** A rule that asks for the header `plan` by `value`. */
function planned(value: string): Route {
  return { sourceRegex: '^/page$', has: [{ type: 'header', key: 'plan', value }] };
}

/**
 * The adapter carries a rule's conditions closed at both ends, as the server closes them. Read as
 * they were written, a rule for `pro` held for `trial-pro` in the router and at the edge.
 */
describe('a condition of a rule, as the adapter carries it', () => {
  // As the edge judges a rule, which holds each test to what it may cost.
  beforeAll(() => {
    budgetPatterns();
  });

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
    const asked = { headers: { cookie: `city=${raw}` } };
    const holds = serverHolds(asked, condition);

    await expect(held(asked, condition, false)).resolves.toStrictEqual({
      router: holds,
      edge: holds,
    });
    await expect(held(asked, condition, true)).resolves.toStrictEqual({
      router: !holds,
      edge: !holds,
    });
  });

  it('keeps rule and middleware behavior for repeated cookies after decoding', async () => {
    const condition = { type: 'cookie', key: 'city', value: 'New York' } as const;
    const asked = { headers: { cookie: 'city=New%20York; city=Paris' } };

    await expect(held(asked, condition, false)).resolves.toStrictEqual({
      router: false,
      edge: false,
    });

    const url = new URL('https://app.example.test/page');
    const headers = new Headers(asked.headers);

    expect(middlewareApplies([{ sourceRegex: '^/page$', has: [condition] }], url, headers)).toBe(
      true,
    );
    expect(
      middlewareApplies([{ sourceRegex: '^/page$', missing: [condition] }], url, headers),
    ).toBe(true);
  });

  it('matches the cookies before and after middleware without changing their wire values', async () => {
    const city = (value: string, field: string): Route => ({
      sourceRegex: '^/page$',
      has: [{ type: 'cookie', key: 'city', value }],
      headers: { [field]: 'yes' },
    });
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
  )('is met by the whole of a $type alone: $pattern', async ({ type, pattern, carrying }) => {
    const condition: RouteHas = {
      type,
      key: 'plan',
      ...(pattern !== undefined && { value: pattern }),
    };
    const judged = await Promise.all(
      values.map(async (value) => {
        const asked = carrying(value);
        const holds = serverHolds(asked, condition);
        return {
          value,
          has: await held(asked, condition, false),
          missing: await held(asked, condition, true),
          as: { has: { router: holds, edge: holds }, missing: { router: !holds, edge: !holds } },
        };
      }),
    );

    expect(judged.map(({ value, has, missing }) => ({ value, has, missing }))).toStrictEqual(
      judged.map(({ value, as }) => ({ value, ...as })),
    );
  });

  /**
   * The router takes a value that is the pattern's own text for a match of it, which a visitor may
   * send as well as any other. The edge, ahead of a Function that may be of a build from before the
   * router was kept from it, leaves the request to that.
   */
  it.each(
    kinds.flatMap(({ type, carrying }) => {
      return patterns.flatMap((pattern = '') =>
        pattern === '' ? [] : [{ type, pattern, carrying }],
      );
    }),
  )('is not met by the text of the pattern of a $type: $pattern', async (example) => {
    const { type, pattern, carrying } = example;
    const condition: RouteHas = { type, key: 'plan', value: pattern };
    const [rule] = closedConditions([{ sourceRegex: '^/page$', has: [condition] }]);
    const asked = carrying(rule?.has?.[0]?.value ?? '');
    const holds = serverHolds(asked, condition);

    // One that any value meets is met by its own text as well.
    expect(holds).toBe(pattern === '.*' || pattern === '(?<plan>.*)');
    await expect(held(asked, condition, false)).resolves.toStrictEqual({
      router: holds,
      edge: holds || 'the router’s',
    });
    await expect(held(asked, condition, true)).resolves.toStrictEqual({
      router: !holds,
      edge: holds ? false : 'the router’s',
    });
  });

  it.each([
    'example',
    'app',
    'app.example.test',
    String.raw`app\.example\.test`,
    String.raw`(?<sub>[a-z]+)\.example\.test`,
    String.raw`.*\.test`,
  ])('is met by the whole of a host alone: %s', async (value) => {
    const condition: RouteHas = { type: 'host', value };
    const holds = serverHolds({}, condition);

    await expect(held({}, condition, false)).resolves.toStrictEqual({ router: holds, edge: holds });
  });

  /** A value with a line in it, which `.` does not take, met one in part of it. */
  it('is not met by the first line of a value', async () => {
    const asked = { query: '?plan=pro%0Aanything' };
    const condition: RouteHas = { type: 'query', key: 'plan', value: '(?<plan>.+)' };

    expect(serverHolds(asked, condition)).toBe(false);
    await expect(held(asked, condition, false)).resolves.toStrictEqual({
      router: false,
      edge: false,
    });
  });

  /** One no server runs, which Next.js's own answers with an error for. */
  it('stays the text it is where it is no pattern', () => {
    const rules = [planned('['), planned('pro)|(?:team')];

    expect(closedConditions(rules)).toStrictEqual(rules);
  });

  /**
   * An intercepting route is rewritten to for a navigation from the page it is under, told by a
   * pattern Next.js writes with neither end, for the server to close.
   */
  it('has an intercepting route intercept from the pages it is for alone', async () => {
    const [rewrite] = generateInterceptionRoutesRewrites(['/feed/(..)photo/[id]'], '');
    const [condition] = rewrite?.has ?? [];
    const from = (page: string): Promise<{ readonly router: boolean; readonly edge: Judged }> =>
      held({ headers: { 'next-url': page } }, condition as RouteHas, false);

    await expect(from('/feed')).resolves.toStrictEqual({ router: true, edge: true });
    await expect(from('/feed/new')).resolves.toStrictEqual({ router: true, edge: true });
    await expect(from('/en/feed')).resolves.toStrictEqual({ router: false, edge: false });
    await expect(from('/feedback')).resolves.toStrictEqual({ router: false, edge: false });
  });
});
