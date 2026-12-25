import { resolveRoutes, type Route, type RouteHas } from '@next/routing';
import { headerRulesFor } from '@stayingupwind/core/manifest';
import { middlewareApplies } from '@stayingupwind/core/paas';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination.js';
import { describe, expect, it } from 'vitest';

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
  const held = missing
    ? matchHas(asked, query, [], conditions, repeatedValues)
    : matchHas(asked, query, conditions, [], repeatedValues);
  return held !== false;
}

/** Use the installed router's decisions instead of copying its matcher into the test. */
async function routed(
  example: Example,
  routes: { readonly beforeMiddleware?: Route[]; readonly middlewareMatchers?: Route[] },
): Promise<{ readonly invoked: boolean; readonly headers: Headers }> {
  let invoked = false;
  const { resolvedHeaders } = await resolveRoutes({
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
          (await routed(example, { middlewareMatchers: matcherRoutes([matcher]) })).invoked,
        );
      },
    );

    it.each([...examples, ...MALFORMED])(
      'of a header rule, at the edge and in the Function: $condition with $query $headers $host',
      async (example) => {
        const headers = { [HELD]: '1' };
        const rule = { ...conditioned({ sourceRegex: '^/page$' }, example, missing), headers };
        const judged = headerRulesFor(
          { headerRules: [rule] },
          urlOf(example),
          new Headers(example.headers),
        );
        const { headers: resolved } = await routed(example, {
          beforeMiddleware: routingRoutes([rule]),
        });

        expect(new Headers(judged.headers).has(HELD)).toBe(resolved.has(HELD));
      },
    );

    it.each(examples.filter(({ apart }) => apart === undefined || apart === 'choice'))(
      'of a header rule, by Next.js: $condition with $query $headers $host',
      (example) => {
        const headers = { [HELD]: '1' };
        const rule = { ...conditioned({ sourceRegex: '^/page$' }, example, missing), headers };
        const judged = headerRulesFor(
          { headerRules: [rule] },
          urlOf(example),
          new Headers(example.headers),
        );

        expect(new Headers(judged.headers).has(HELD)).toBe(heldByNext(example, missing));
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
      const judged = headerRulesFor(
        { headerRules: [rule], routerReferences: 'one-pass' },
        urlOf(example),
        new Headers(example.headers),
      );
      const { headers } = await routed(example, { beforeMiddleware: routingRoutes([rule]) });

      expect(judged.headers).toStrictEqual({ [HELD]: set });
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
