import { resolveRoutes, type Route, type RouteHas } from '@next/routing';
import { headerRulesFor } from '@stayingupwind/core/manifest';
import { middlewareApplies } from '@stayingupwind/core/paas';
import { describe, expect, it } from 'vitest';

import { matcherRoutes, wholeValueOnly } from '../src/routing-routes.ts';

interface Example {
  readonly condition: RouteHas;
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
  { condition: { type: 'cookie', key: 'role' }, headers: { cookie: 'role =admin' } },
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
  const { resolvedHeaders } = await resolveRoutes({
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

describe('edge conditions agree with the installed Next.js router', () => {
  describe.each([false, true])('as a missing condition: %s', (missing) => {
    it.each(examples)('of a middleware: $condition with $query $headers', async (example) => {
      const url = new URL(`https://app.example.test/page${example.query ?? ''}`);
      const matcher = conditioned({ sourceRegex: '^/page$' }, example, missing);

      expect(middlewareApplies([matcher], url, new Headers(example.headers))).toBe(
        (await routed(example, { middlewareMatchers: matcherRoutes([matcher]) })).invoked,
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
      middlewareApplies([matcher], new URL('https://app.example.test/page'), new Headers(headers)),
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
