import type { Route } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { bundleRouting, needsEdgePagesHeaders } from '../src/bundle-routing.ts';
import type { BuildContext } from '../src/collect.ts';

/**
 * The conditions of the rules a build carries, closed at both ends as Next.js's own server closes
 * them. What each then holds for is asked of that server, the router and the edge together
 * (`runtime/test/condition-parity.test.ts`).
 */

const TABLES = [
  'beforeMiddleware',
  'beforeFiles',
  'afterFiles',
  'dynamicRoutes',
  'onMatch',
  'fallback',
] as const;

const CONDITIONED: Route = {
  sourceRegex: '^/page$',
  has: [
    { type: 'header', key: 'x-plan', value: 'pro' },
    { type: 'header', key: 'x-any' },
    { type: 'query', key: 'empty', value: '' },
  ],
  missing: [
    { type: 'cookie', key: 'session' },
    { type: 'cookie', key: 'theme', value: '.*' },
    { type: 'host', value: 'example.test' },
  ],
};
const UNCONDITIONED: Route = { sourceRegex: '^/other$', destination: '/there' };

function routing(): BuildContext['routing'] {
  const table = [CONDITIONED, UNCONDITIONED];
  return {
    ...Object.fromEntries(TABLES.map((name) => [name, table])),
    middlewareMatchers: [CONDITIONED],
    shouldNormalizeNextData: false,
    rsc: {},
  } as unknown as BuildContext['routing'];
}

describe('the routing tables a bundle carries', () => {
  it.each([
    [true, 'pages', true, true],
    [true, 'pagesApi', true, true],
    [true, 'appPages', true, false],
    [false, 'pages', true, false],
    [true, 'pages', false, false],
  ] as const)(
    'decides whether to ship the header matcher with middleware %s, %s and headers %s',
    (middleware, kind, headers, expected) => {
      const ctx = {
        outputs: { middleware: middleware ? {} : undefined, pages: [], pagesApi: [], [kind]: [{}] },
        routing: { beforeMiddleware: headers ? [{ headers: { 'x-choice': 'shop' } }] : [] },
      } as unknown as BuildContext;

      expect(needsEdgePagesHeaders(ctx)).toBe(expected);
    },
  );

  it.each(TABLES)('closes the conditions of each rule: %s', (name) => {
    const [conditioned, unconditioned] = bundleRouting(routing(), undefined)[name];

    expect(conditioned).toStrictEqual({
      sourceRegex: '^/page$',
      has: [
        { type: 'header', key: 'x-plan', value: '^pro$' },
        { type: 'header', key: 'x-any', value: undefined },
        { type: 'query', key: 'empty', value: undefined },
      ],
      missing: [
        // An empty cookie is one that is not there.
        { type: 'cookie', key: 'session', value: '^.+$' },
        { type: 'cookie', key: 'theme', value: '(?!^$)(?:^.*$)' },
        { type: 'host', value: '^example.test$' },
      ],
    });
    expect(unconditioned).toStrictEqual(UNCONDITIONED);
  });

  it('leaves the middleware’s matchers as they were written', () => {
    expect(bundleRouting(routing(), undefined).middlewareMatchers).toStrictEqual([CONDITIONED]);
  });
});
