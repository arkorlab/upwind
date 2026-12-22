import { describe, expect, it } from 'vitest';

import { edgeServedRewrites } from '../src/bundle/build-serving.ts';
import type { DeploymentBundle } from '../src/bundle/schema.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/** Too large to travel with the Function, so only the edge can answer a rewrite to it. */
const LARGE = 100_000_000;

function firstOf<T>(outputs: readonly T[]): T {
  const [first] = outputs;
  if (first === undefined) {
    throw new Error('the fixture has one');
  }
  return first;
}

function bundleOf(rules: DeploymentBundle['routing']['afterFiles']): DeploymentBundle {
  const bundle = fixtureBundle();
  const file = firstOf(bundle.staticFiles);
  const blob = { ...file.blob, byteLength: LARGE };
  bundle.staticFiles = [
    { ...file, pathname: '/icon%402x.png', blob },
    { ...file, pathname: '/taken%402x.png', blob },
  ];
  bundle.routing.beforeMiddleware = [];
  bundle.routing.beforeFiles = [];
  bundle.routing.afterFiles = rules;
  return bundle;
}

function rule(
  source: string,
  destination: string,
): Record<'source' | 'sourceRegex' | 'destination', string> {
  return { source, sourceRegex: `^${source}$`, destination };
}

describe('the rewrites the edge serves as files', () => {
  it('finds a file its destination names unescaped, as the rule is written', () => {
    const served = edgeServedRewrites(bundleOf([rule('/icon', '/icon@2x.png')]));

    expect(served.map(({ pathname, file }) => [pathname, file.pathname])).toStrictEqual([
      ['/icon', '/icon%402x.png'],
    ]);
  });

  it('leaves a destination a later beforeFiles rule rewrites on to the router', () => {
    const bundle = bundleOf([]);
    const icon = rule('/icon', '/icon@2x.png');
    bundle.routing.beforeFiles = [icon];

    expect(edgeServedRewrites(bundle)).toHaveLength(1);

    bundle.routing.beforeFiles = [icon, rule('/icon@2x.png', '/elsewhere')];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('leaves a source a file already answers to that file', () => {
    const bundle = bundleOf([rule('/taken@2x.png', '/icon@2x.png')]);

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('leaves a source a page of its own answers to that page, as Next.js finds one escaped', () => {
    const bundle = bundleOf([rule('/about@us', '/icon@2x.png')]);
    const page = firstOf(bundle.entrypoints);
    bundle.entrypoints = [...bundle.entrypoints, { ...page, pathname: '/about%40us' }];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('serves a source that is a member’s name only once escaped, which Next.js finds no member by', () => {
    const bundle = bundleOf([rule('/post/a@b', '/icon@2x.png')]);
    const member = firstOf(bundle.prerenders);
    bundle.prerenders = [{ ...member, pathname: '/post/a%40b', route: '/post/[slug]' }];

    expect(edgeServedRewrites(bundle).map(({ pathname }) => pathname)).toStrictEqual(['/post/a@b']);
  });
});
