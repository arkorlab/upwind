import { describe, expect, it } from 'vitest';

import type { RouteHas } from '../src/bundle/carried.ts';
import {
  type DeploymentBundle,
  deploymentBundleSchema,
  type Entrypoint,
  type Prerender,
} from '../src/bundle/schema.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/** An application's list of `count` agents: forty come to some five hundred characters. */
function listOf(count: number): string {
  return Array.from({ length: count }, (_, index) => `Company${String(index)}Bot`).join('|');
}

/** Past a condition's thousand characters, and within the four thousand a list may have. */
const LONG_LIST = listOf(150);
const SHORT_LIST = listOf(40);
/** A condition `next build` writes beside the list's, of a Server Action without JavaScript. */
const MULTIPART: RouteHas = {
  type: 'header',
  key: 'content-type',
  value: 'multipart/form-data;.*',
};

function agentCondition(value: string): RouteHas {
  return { type: 'header', key: 'user-agent', value };
}

/** The list as Next.js 16.4 writes it into a page's `bypassFor`: found anywhere in the agent. */
function written(list: string): RouteHas {
  return agentCondition(`.*(?:${list}).*`);
}

interface Carried {
  readonly list?: string;
  readonly conditions: RouteHas[];
  readonly page?: Partial<Prerender>;
  readonly kind?: Entrypoint['kind'];
}

/** The fixture's build with every one of its prerenders carrying `conditions`. */
function bundleCarrying({ list, conditions, page, kind }: Carried): DeploymentBundle {
  const fixture = fixtureBundle();
  return {
    ...fixture,
    config: {
      ...fixture.config,
      cacheComponents: true,
      ...(list !== undefined && { htmlLimitedBots: list }),
    },
    // A real build names an entrypoint for the error page as well, which the fixture leaves out.
    entrypoints: [
      ...fixture.entrypoints,
      { id: 'app/_global-error/page', kind: 'app-page' as const, pathname: '/_global-error' },
    ].map((entry) => ({ ...entry, kind: kind ?? entry.kind })),
    prerenders: fixture.prerenders.map((prerender) => {
      return {
        ...prerender,
        // As Next.js writes every output of a page it partially prerenders.
        renderingMode: 'PARTIALLY_STATIC' as const,
        bypassFor: conditions,
        ...page,
      };
    }),
  };
}

/** The refusals of the first prerender's conditions, by the condition each is of. */
function refusals(carried: Carried): [unknown, string][] {
  const parsed = deploymentBundleSchema.safeParse(bundleCarrying(carried));
  return parsed.success
    ? []
    : parsed.error.issues
        .filter(({ path }) => path[0] === 'prerenders' && path[1] === 0)
        .map(({ path, message }) => [path.slice(2).join('.'), message]);
}

const TOO_LONG = 'unusable condition pattern: longer than 1000 characters';

describe("the conditions of a bundle's prerenders", () => {
  it.each([
    { spelling: 'wrapped, as Next.js 16.4 writes it', condition: written(LONG_LIST) },
    { spelling: 'as it is, as Next.js 16.3 writes it', condition: agentCondition(LONG_LIST) },
  ])("admit the bundle's own list past a condition's length, $spelling", ({ condition }) => {
    expect(condition.value?.length).toBeGreaterThan(1000);

    const bundle = bundleCarrying({ list: LONG_LIST, conditions: [condition, MULTIPART] });
    const parsed = deploymentBundleSchema.parse(bundle);

    // Carried as it was written: what the edge knows the list by, and the runtime runs.
    expect(parsed.prerenders[0]?.bypassFor).toStrictEqual([condition, MULTIPART]);
  });

  it('refuse any other condition of that length, on the agent or not', () => {
    const other = `${LONG_LIST}|OtherBot`;

    expect(
      refusals({
        list: LONG_LIST,
        conditions: [
          written(other),
          { type: 'header', key: 'x-tenant', value: `.*(?:${LONG_LIST}).*` },
          written(LONG_LIST),
        ],
      }),
    ).toStrictEqual([
      ['bypassFor.0.value', TOO_LONG],
      ['bypassFor.1.value', TOO_LONG],
    ]);
  });

  it('refuse the same condition in a bundle that records no list', () => {
    expect(refusals({ conditions: [written(LONG_LIST)] })).toStrictEqual([
      ['bypassFor.0.value', TOO_LONG],
    ]);
  });

  it.each([
    { of: 'a page that is not partially prerendered', page: { renderingMode: 'STATIC' } },
    { of: "a Pages Router page's fallback", kind: 'pages' },
    { of: 'a route handler', kind: 'app-route' },
  ] as const)('refuse it on $of, whose conditions the edge runs', (where) => {
    expect(refusals({ list: LONG_LIST, conditions: [written(LONG_LIST)], ...where })).toStrictEqual(
      [['bypassFor.0.value', TOO_LONG]],
    );
  });

  it('hold the list to the shape of any other condition, whatever its length', () => {
    const backtracking = '(a+)+b';

    expect(refusals({ conditions: [written(backtracking)] })).toStrictEqual([
      [
        'bypassFor.0.value',
        'unusable condition pattern: a quantifier inside a quantified group can backtrack catastrophically',
      ],
    ]);

    // The list is refused where the bundle records it, and so is the condition written from it.
    const parsed = deploymentBundleSchema.safeParse(
      bundleCarrying({ list: `${LONG_LIST}|${backtracking}`, conditions: [MULTIPART] }),
    );

    expect(parsed.error?.issues.map(({ path }) => path.join('.'))).toStrictEqual([
      'config.htmlLimitedBots',
    ]);
  });

  it('admit what they admitted', () => {
    for (const list of [undefined, SHORT_LIST]) {
      const conditions = [written(SHORT_LIST), MULTIPART, { type: 'header', key: 'next-action' }];

      expect(
        refusals({ conditions: conditions as RouteHas[], ...(list !== undefined && { list }) }),
      ).toStrictEqual([]);
    }
  });
});
