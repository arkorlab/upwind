import { describe, expect, it, vi } from 'vitest';

import {
  followedPath,
  FollowedRoute,
  GateAllowance,
  type Landing,
} from '../src/bundle/followed-routes.ts';
import { gatedPathnamesOf } from '../src/bundle/gates.ts';
import { BuildPatternBudgetExceededError } from '../src/bundle/pattern-budget.ts';
import {
  type DeploymentBundle,
  deploymentBundleSchema,
  MAX_ROUTING_RULES,
  type Prerender,
  type Route,
} from '../src/bundle/schema.ts';
import type { PatternFlags } from '../src/request/compiled-patterns.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/**
 * What the checks of a build's gates cost to run, whoever built it: each pathname it prerendered is
 * followed through its dynamic routes, and each of its rewrites read against its gates.
 */

const OPEN = '/open/[slug]';
const GATED = '/members/[slug]';
const REFUSAL = 'the build exceeds the routing pattern execution budget';
/** One the upload takes, and that tries some sixty-six million ways to split two hundred characters. */
const SLOW = '^/(.*)(.*)(.*)(.*)!$';
const LONG = `/${'a'.repeat(200)}`;
/** How Next.js ends the pattern of a page and its data, from 16.4. */
const PAGE_OR_DATA = String.raw`(\.rsc|\.segments/.+\.segment\.rsc|)(?:/)?$`;
/** And how it ends those of a page's data alone, from 16.4 and before it. */
const DATA = String.raw`(\.rsc|\.segments/.+\.segment\.rsc)(?:/)?$`;
const NAMED_DATA = String.raw`(?<rscSuffix>\.rsc|\.segments/.+\.segment\.rsc)(?:/)?$`;

interface Built {
  readonly dynamicRoutes?: Route[];
  readonly afterFiles?: Route[];
  readonly pathnames?: readonly string[];
}

/** A build of an open class and a gated one, the pathnames given prerendered as the open one's. */
function buildOf({ dynamicRoutes = [], afterFiles = [], pathnames = [] }: Built): DeploymentBundle {
  const bundle = fixtureBundle();
  return {
    ...bundle,
    gates: { [GATED]: 'checker' },
    entrypoints: [OPEN, GATED].map((pathname) => {
      return {
        id: pathname,
        kind: 'app-page' as const,
        pathname,
      };
    }),
    prerenders: pathnames.map((pathname, index): Prerender => {
      return {
        id: String(index),
        pathname,
        route: OPEN,
        parentOutputId: OPEN,
        groupId: index,
      };
    }),
    staticFiles: [],
    routing: { ...bundle.routing, beforeMiddleware: [], onMatch: [], dynamicRoutes, afterFiles },
  };
}

/** What the schema says is wrong with a bundle, by message. */
function refusals(bundle: DeploymentBundle): string[] {
  const parsed = deploymentBundleSchema.safeParse(bundle);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}

/** How often a pattern written as `source` is run while `reading` reads a bundle. */
function timesRun(source: string, reading: () => void): number {
  const exec = vi.spyOn(RegExp.prototype, 'exec');
  try {
    reading();
    return exec.mock.contexts.filter(
      (pattern) =>
        pattern instanceof RegExp && pattern.source.replaceAll(String.raw`\/`, '/') === source,
    ).length;
  } finally {
    exec.mockRestore();
  }
}

/** Where `rule` sends a path, its pattern run whole, as `@next/routing` runs it. */
function sentByRouter(rule: Landing, pathname: string, flags: PatternFlags): string | undefined {
  // eslint-disable-next-line security/detect-non-literal-regexp -- as the runtime compiles it
  const match = new RegExp(rule.sourceRegex, flags).exec(pathname);
  return match === null
    ? undefined
    : rule.destination?.replaceAll(
        /\$(?<reference>\d+|[A-Za-z_]\w*)/gu,
        (_, reference: string) => match[Number(reference)] ?? match.groups?.[reference] ?? '',
      );
}

describe('what the checks of a build’s gates may cost', () => {
  it('refuses a build whose dynamic route costs too much to follow, and does not run it', () => {
    const bundle = buildOf({
      dynamicRoutes: [{ sourceRegex: SLOW, destination: OPEN }],
      pathnames: [LONG],
    });

    expect(timesRun(SLOW, () => refusals(bundle))).toBe(0);
    expect(refusals(bundle)).toStrictEqual([REFUSAL]);
    // Asked of a bundle no schema read, as an assembly is.
    expect(() => gatedPathnamesOf(bundle)).toThrow(BuildPatternBudgetExceededError);
  });

  /** The same build is taken where it gates nothing: no path of it is followed. */
  it('asks nothing of the patterns of a build that declares no gate', () => {
    const { gates, ...bundle } = buildOf({
      dynamicRoutes: [{ sourceRegex: SLOW, destination: OPEN }],
      pathnames: [LONG],
    });

    expect(gates).toBeDefined();
    expect(refusals(bundle)).toStrictEqual([]);
  });

  it('runs none of a build’s patterns that carries more rules than a deployment may', () => {
    const source = '^/open/(?<nxtPslug>[^/]+?)(?:/)?$';
    const rules = Array.from({ length: MAX_ROUTING_RULES + 1 }, () => {
      return {
        sourceRegex: source,
        destination: OPEN,
      };
    });
    const pathnames = ['/open/demo'];
    const within = buildOf({ dynamicRoutes: rules.slice(0, 1), pathnames });
    const past = buildOf({ dynamicRoutes: rules, pathnames });

    expect(timesRun(source, () => refusals(within))).toBeGreaterThan(0);
    expect(timesRun(source, () => refusals(past))).toBe(0);
    expect(refusals(past)).toStrictEqual([
      expect.stringMatching(/^a deployment may carry at most \d+ routing rules/u),
    ]);
  });

  /** A page's data may begin at each `.segments/` a path holds, and is read from each of them. */
  it('refuses a rewrite that takes too long to read against the gates', () => {
    const destination = `/${'x.segments/'.repeat(8000)}x`;
    const bundle = buildOf({ afterFiles: [{ sourceRegex: '^/from$', destination }] });

    expect(refusals(bundle)).toStrictEqual([REFUSAL]);
  });

  /** As an adapter writes a rule with parameters a request may leave out (`slashed-groups.ts`). */
  it('reads each path of a rewrite with parameters left out, however many rules there are', () => {
    const rewriteOf = (index: number, to: string): Route => {
      return {
        sourceRegex: `^/old-${index}(?<withSlasha>/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?<withSlashb>/([^/]+?))?(?:/)?$`,
        destination: `${to}$withSlasha$withSlashb`,
      };
    };
    const rewrites = Array.from({ length: 1000 }, (_, index) => rewriteOf(index, `/new-${index}`));
    const onto = rewriteOf(1000, '/members');

    expect(refusals(buildOf({ afterFiles: rewrites }))).toStrictEqual([]);
    expect(refusals(buildOf({ afterFiles: [...rewrites, onto] }))).toStrictEqual([
      expect.stringMatching(/^gates names \/members\/\[slug\], which the rewrite of .+ may send/u),
    ]);
  });

  it('says a hundred of a build’s issues, and looks for no more', () => {
    const conditioned: Route = {
      sourceRegex: '^/open/(?<nxtPslug>[^/]+?)(?:/)?$',
      destination: GATED,
      has: [{ type: 'query', key: 'q' }],
    };
    const pathnames = Array.from({ length: 150 }, (_, index) => `/open/${index}`);
    const said = refusals(buildOf({ dynamicRoutes: [conditioned], pathnames }));

    expect(said).toHaveLength(100);
    expect(said.at(-1)).toContain('/open/99 may be served as /open/[slug] or /members/[slug]');
  });

  /**
   * A build of many pages with a parameter ahead of them, each member's name long: bounded as they
   * are written, its patterns come to far more than its engine takes for them. None is refused for
   * that, and a member that may be served as a gated route is still found among them.
   */
  it('follows every member of a large build, however long its names', () => {
    const sections = Array.from({ length: 240 }, (_, index) => `section-${index}`);
    const pages = sections.map((section): Route => {
      return {
        sourceRegex: `^[/]?/(?<nxtPlocale>[^/]+?)/${section}/(?<nxtPslug>[^/]+?)${PAGE_OR_DATA}`,
        destination: `/[locale]/${section}/[slug]$3?nxtPslug=$nxtPslug`,
      };
    });
    const pathnames = sections.flatMap((section) => {
      const members = Array.from(
        { length: 2 },
        (_, index) => `/en/${section}/${'an-ordinary-title-'.repeat(15)}${index}`,
      );
      return members.flatMap((member) => {
        return [
          member,
          `${member}.rsc`,
          `${member}.segments/_tree.segment.rsc`,
          `${member}.segments/$d$locale/$d$slug/__PAGE__.segment.rsc`,
        ];
      });
    });
    const last = pathnames.at(-1) ?? '';
    const conditioned: Route = {
      sourceRegex: `^[/]?/(?<nxtPlocale>[^/]+?)/section-239/(?<nxtPslug>[^/]+?-1)${DATA}`,
      destination: GATED,
      has: [{ type: 'query', key: 'q' }],
    };

    expect(refusals(buildOf({ dynamicRoutes: pages, pathnames }))).toStrictEqual([]);
    expect(
      refusals(buildOf({ dynamicRoutes: [conditioned, ...pages], pathnames })).at(-1),
    ).toContain(`${last} may be served as`);
  });
});

/** A path is followed by a pattern run on it a part at a time: to where the whole of it leads. */
describe('a dynamic route a path is followed through', () => {
  const SEGMENT = '.segments/$d$slug/__PAGE__.segment.rsc';
  const PATHS = [
    '/blog/one',
    '/blog/one/',
    '/BLOG/One.RSC',
    '/blog/one.rsc/',
    `/blog/one${SEGMENT}`,
    `/blog/one${SEGMENT}/`,
    `/blog/one${SEGMENT.toUpperCase()}`,
    `/BLOG/one${SEGMENT}`,
    // A name that holds what a segment begins with, and one that ends as a segment does.
    `/blog/one.segments/two.segments/three${SEGMENT}`,
    '/blog/.segments/one.segment.rsc',
    '/blog/one.segments/.segment.rsc',
    '/blog/one.segment.rsc',
    `/blog/a/b.segments/c${SEGMENT}`,
    `/blog${SEGMENT}`,
    `/blog/one\n${SEGMENT}`,
    '/blog/one.segments/a\nb.segment.rsc',
    // More places a segment may begin than are read apart, and the character that stands for one.
    `/blog/one${'.segments/x'.repeat(20)}.segment.rsc`,
    '/blog/one\u{E000}',
    `/blog/\u{E000}one${SEGMENT}`,
    '/blog/one/two/three',
    '/other/one',
    '/',
  ];

  it.each([
    ['a parameter', '^[/]?/blog/(?<nxtPslug>[^/]+?)', '/blog/[slug]', 2],
    ['one under a name in capitals', '^/BLOG/(?<nxtPslug>[^/]+?)', '/BLOG/[slug]', 2],
    ['two', '^/(?<nxtPa>[^/]+?)/(?<nxtPb>[^/]+?)', '/[a]/[b]', 3],
    ['a catch-all', '^/blog/(?<nxtPrest>.+?)', '/blog/[...rest]', 2],
    ['an optional one', '^/blog(?:/(?<nxtPrest>.+?))?', '/blog/[[...rest]]', 2],
    ['a parameter and a catch-all', '^/(?<nxtPa>[^/]+?)/(?<nxtPrest>.+?)', '/[a]/[...rest]', 3],
    ['no parameter', '^/blog', '/blog', 1],
    // None Next.js writes, each of which its suffix cannot be read apart from.
    ['a greedy repetition', '^/blog/(.+)', '/blog/[slug]', 2],
    ['a lookahead', '^/blog/(?!.*?__PAGE__)([^/]+?)', '/blog/[slug]', 2],
  ])('leads where its pattern run whole does, for %s', (_, ahead, name, suffix) => {
    const rules: Landing[] = [
      { sourceRegex: `${ahead}${PAGE_OR_DATA}`, destination: `${name}$${suffix}` },
      { sourceRegex: `${ahead}${DATA}`, destination: `${name}$${suffix}/$1` },
      { sourceRegex: `${ahead}${NAMED_DATA}`, destination: `${name}$rscSuffix$rscSuffix` },
      { sourceRegex: `${ahead}(?:/)?$`, destination: `${name}/$1` },
    ];
    // As the Functions of an earlier adapter match it, and as those of a newer one do.
    for (const flags of ['i', ''] as const) {
      const allowance = new GateAllowance(1);
      const led = rules.map((rule) => {
        const route = new FollowedRoute(rule, flags);
        return PATHS.map((path) =>
          route.destinationFor(followedPath(path, flags, allowance), allowance),
        );
      });

      expect(led).toStrictEqual(
        rules.map((rule) => PATHS.map((path) => sentByRouter(rule, path, flags))),
      );
      expect(led.flat().some((destination) => destination?.includes(SEGMENT) === true)).toBe(true);
    }
  });

  it('pays for what a destination puts back of a segment, each time it does', () => {
    const rule = {
      sourceRegex: `^/([^/]+?)${PAGE_OR_DATA}`,
      destination: `/${'$2'.repeat(4000)}`,
    };
    const route = new FollowedRoute(rule, '');
    const allowance = new GateAllowance(1);
    const path = followedPath(`/a.segments/${'s'.repeat(20_000)}.segment.rsc`, '', allowance);

    expect(() => route.destinationFor(path, allowance)).toThrow(BuildPatternBudgetExceededError);
  });
});
