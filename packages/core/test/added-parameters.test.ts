import { describe, expect, it } from 'vitest';

import { deploymentBundleSchema, type Route } from '../src/bundle/schema.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/** `/blog/:path*` to `/page`, whose query `next build` put the parameter in by itself. */
const UNNAMED: Route = {
  source: '/blog/:path*',
  sourceRegex: '^/blog(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$',
  destination: '/page?path=$1',
};
const NAMED: Route = { ...UNNAMED, added: { path: '/' } };

/** The fixture's build with one rewrite, as it is read before it is served. */
function readWith(rewrite: unknown) {
  const { routing, ...bundle } = fixtureBundle();
  return deploymentBundleSchema.safeParse({
    ...bundle,
    routing: { ...routing, afterFiles: [rewrite] },
  });
}

/**
 * Lost on the way to what serves the build, they would have every page given the text of a list
 * (`a/b`), with nothing refused and nothing said of it.
 */
describe('the parameters a rewrite’s query was given by `next build`', () => {
  it('are read with the bundle that names them', () => {
    expect(readWith(NAMED).data?.routing.afterFiles).toStrictEqual([NAMED]);
  });

  it('are none in a bundle from before they were named', () => {
    expect(readWith(UNNAMED).data?.routing.afterFiles).toStrictEqual([UNNAMED]);
  });

  it('are refused where what stands between two values is no text', () => {
    expect(readWith({ ...NAMED, added: { path: 1 } }).success).toBe(false);
  });
});
