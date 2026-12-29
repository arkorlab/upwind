import { type Route } from '@next/routing';
import { headerRulesFor } from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { resolveWithCookies } from '../src/routing-cookies.ts';
import { routingRoutes } from '../src/routing-routes.ts';

/**
 * A header rule of `next.config` may put what its conditions took of the request into a header:
 * `:from`, for a `has` whose pattern names the group or whose key is `from`. The adapter leaves
 * `$from` in the rule, and whatever judges it fills it in: the installed router, in the
 * application's Function, and the edge, on what it answers itself.
 */

/** A rule as the deployment's Function hands it to the router. */
type Rule = Parameters<typeof routingRoutes>[0][number];

interface Example {
  readonly says: string;
  readonly has: NonNullable<Rule['has']>;
  /** What the rule says of its headers, as the adapter leaves it. */
  readonly headers: Record<string, string>;
  /** The query and the headers the request is sent with. */
  readonly query?: string;
  readonly sent?: Readonly<Record<string, string>>;
  readonly sets: Readonly<Record<string, string>>;
}

const from = { type: 'query', key: 'from', value: '(?<from>.+)' } as const;

const EXAMPLES: readonly Example[] = [
  {
    says: 'the original spelling of a group matched on a decoded cookie',
    has: [{ type: 'cookie', key: 'city', value: '東京/(?<name>New York)' }],
    headers: { 'x-where': '$name', 'x-city': '$city' },
    sent: { cookie: `city=${encodeURIComponent('東京/New York')}` },
    sets: { 'x-where': 'New%20York', 'x-city': encodeURIComponent('東京/New York') },
  },
  {
    says: 'a named group of a query condition',
    has: [from],
    headers: { 'x-embedded-by': 'by $from' },
    query: '?from=https%3A%2F%2Fpartner.example%2F%3Fa%3D1%26b',
    sets: { 'x-embedded-by': 'by https://partner.example/?a=1&b' },
  },
  {
    says: 'the value of a condition with no pattern, by its key',
    has: [{ type: 'header', key: 'x-plan-name' }],
    headers: { 'x-served-to': '$xplanname' },
    sent: { 'x-plan-name': 'team' },
    sets: { 'x-served-to': 'team' },
  },
  {
    says: 'what the pattern matched, by the condition’s key',
    has: [{ type: 'cookie', key: 'role', value: 'editor|admin' }],
    headers: { 'x-role': '$role' },
    sent: { cookie: 'role=user; role=admin' },
    sets: { 'x-role': 'admin' },
  },
  {
    says: 'a named group of a host',
    has: [{ type: 'host', value: String.raw`(?<team>[^.]+)\.example\.test` }],
    headers: { 'x-team': '$team' },
    sets: { 'x-team': 'app' },
  },
  {
    says: 'a header’s name',
    has: [from],
    headers: { 'x-from-$from': 'yes' },
    query: '?from=partner',
    sets: { 'x-from-partner': 'yes' },
  },
  {
    says: 'beside what the path captured',
    has: [from],
    headers: { 'x-both': '$1 for $from, $from' },
    query: '?from=partner',
    sets: { 'x-both': 'start for partner, partner' },
  },
  {
    says: 'as it is, `$` and all',
    has: [from],
    headers: { 'x-embedded-by': '$from' },
    query: '?from=%241%24%26%24from',
    sets: { 'x-embedded-by': '$1$&$from' },
  },
  {
    says: 'the longest name a reference spells',
    has: [from, { type: 'query', key: 'fromage', value: '(?<fromage>.+)' }],
    headers: { 'x-named': '$fromage $from' },
    query: '?from=partner&fromage=brie',
    sets: { 'x-named': 'brie partner' },
  },
  {
    says: 'the later of two conditions that name it',
    has: [from, { type: 'header', key: 'from', value: '(?<from>.+)' }],
    headers: { 'x-embedded-by': '$from' },
    query: '?from=query',
    sent: { from: 'header' },
    sets: { 'x-embedded-by': 'header' },
  },
  {
    says: 'nothing for a group that took none, which is left as it was written',
    has: [{ type: 'query', key: 'q', value: '(?:a(?<rest>.*)|b)' }],
    headers: { 'x-rest': '[$rest]', 'x-whole': '[$q]' },
    query: '?q=b',
    sets: { 'x-rest': '[$rest]', 'x-whole': '[b]' },
  },
  {
    says: 'nothing where no condition is of that name',
    has: [from],
    headers: { 'x-price': 'US$other' },
    query: '?from=partner',
    sets: { 'x-price': 'US$other' },
  },
];

/** What the installed router sets for a rule, as it is handed it, on a request for `/docs/start`. */
async function routed(
  beforeMiddleware: Route[],
  { query = '', sent = {} }: Example,
): Promise<Record<string, string>> {
  const { resolvedHeaders } = await resolveWithCookies({
    url: new URL(`https://app.example.test/docs/start${query}`),
    headers: new Headers(sent),
    requestBody: new ReadableStream({
      start(controller) {
        controller.close();
      },
    }),
    buildId: 'build',
    basePath: '',
    pathnames: ['/docs/start'],
    routes: {
      beforeMiddleware,
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
    },
    invokeMiddleware: () => Promise.resolve({}),
  });
  return Object.fromEntries(resolvedHeaders ?? []);
}

describe('a header a rule makes of what its conditions took', () => {
  it.each(EXAMPLES)('is filled in at the edge as in the router: $says', async (example) => {
    const { has, headers, query = '', sent = {}, sets } = example;
    const rule: Rule = { sourceRegex: '^/docs/([^/]+)$', has, headers };
    const atEdge = (routesAsWritten: true | undefined): Readonly<Record<string, string>> => {
      return headerRulesFor(
        { headerRules: [{ ...rule, headers }], routerReferences: 'one-pass', routesAsWritten },
        new URL(`https://app.example.test/docs/start${query}`),
        new Headers(sent),
      ).headers;
    };

    expect(atEdge(true)).toStrictEqual(sets);
    await expect(routed(routingRoutes([rule]), example)).resolves.toStrictEqual(sets);
    // Of a build an earlier adapter made, whose Functions hand the router the rule as it is written.
    expect(atEdge(undefined)).toStrictEqual(sets);
    await expect(routed([rule as Route], example)).resolves.toStrictEqual(sets);
  });
});
