import { describe, expect, it } from 'vitest';

import { edgeServedRewrites } from '../src/bundle/build-serving.ts';
import type { DeploymentBundle } from '../src/bundle/schema.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/** Too large to travel with the Function, so only the edge can answer a rewrite to it. */
const LARGE = 100_000_000;

function bundleOf(rules: DeploymentBundle['routing']['afterFiles']): DeploymentBundle {
  const bundle = fixtureBundle();
  const [file] = bundle.staticFiles;
  if (file === undefined) {
    throw new Error('the fixture ships a file');
  }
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
});
