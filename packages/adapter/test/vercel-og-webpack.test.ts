import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { type PatchContext, PatchError, targets } from '../src/patches/types.ts';
import { isOgNodeBuild, vercelOgWebpackPatch } from '../src/patches/vercel-og.ts';

/**
 * `next/og` in what `next build --webpack` writes. The shapes below were read off builds of
 * `fixtures/next-webpack` with an image route, on Next.js 16.5.3: the minified one a build writes by
 * default, the one `experimental.serverMinification: false` leaves, and the one
 * `optimization.moduleIds: 'named'` gives.
 */

const NODE_BUILD = 'next/dist/compiled/@vercel/og/index.node.js';
const EDGE_IMPORT = 'import("next/dist/compiled/@vercel/og/index.edge.js")';

const projectDir = path.resolve('webpack-og-project');
const distDir = path.join(projectDir, '.next');
const route = path.join(distDir, 'server', 'app', 'api', 'og', 'route.js');
const context: PatchContext = {
  bundler: 'webpack',
  projectDir,
  distDir,
  chunks: [],
  wasm: [],
  instrumentation: undefined,
};

const MINIFIED = `78335:()=>{},83725:a=>{"use strict";a.exports=import("${NODE_BUILD}")},86439:a=>{"use strict";a.exports=require("next/dist/shared/lib/no-fallback-error.external")}`;
const UNMINIFIED = [
  '/***/ 83725:',
  '/***/ ((module) => {',
  '',
  '"use strict";',
  `module.exports = import("${NODE_BUILD}");;`,
  '',
  '/***/ }),',
].join('\n');
const NAMED = `crypto:a=>{"use strict";a.exports=require("crypto")},"${NODE_BUILD}":a=>{"use strict";a.exports=import("${NODE_BUILD}")},7:(a,b,c)=>{c.a(a,async(a,d)=>{var e=c("${NODE_BUILD}");d()})}`;

/** `source` as the patch should leave it: the one import changed and nothing else. */
function withEdgeBuild(source: string): string {
  return source.split(`import("${NODE_BUILD}")`).join(EDGE_IMPORT);
}

function patched(source: string): string {
  expect(vercelOgWebpackPatch.marker?.(source)).toBe(true);

  const result = vercelOgWebpackPatch.apply(source, route, context);

  expect(result.edits).toBe(1);
  expect(result.notes).toStrictEqual([
    `${NODE_BUILD} -> next/dist/compiled/@vercel/og/index.edge.js`,
  ]);

  return result.contents;
}

describe('next/og in a webpack build', () => {
  it('points the external a minified route file imports at the edge build', () => {
    expect(patched(MINIFIED)).toBe(withEdgeBuild(MINIFIED));
  });

  it('does the same where the server was not minified', () => {
    const contents = patched(UNMINIFIED);

    expect(contents).toContain(`module.exports = ${EDGE_IMPORT};;`);
    expect(contents).not.toContain(NODE_BUILD);
  });

  it.each([`import('${NODE_BUILD}')`, `import( "${NODE_BUILD}" )`])(
    'reads %s as the same import',
    (written) => {
      expect(patched(`a.exports=${written}`)).toBe(`a.exports=${EDGE_IMPORT}`);
    },
  );

  it('leaves the path where it is the id webpack gave the module', () => {
    // `moduleIds: 'named'`: the key and each `__webpack_require__` of it ask webpack's own table,
    // and load nothing by that path. Forbidding the path stopped such a build as unsupported.
    const contents = patched(NAMED);

    expect(contents).toBe(withEdgeBuild(NAMED));
    expect(contents).toContain(`"${NODE_BUILD}":a=>`);
    expect(contents).toContain(`c("${NODE_BUILD}")`);
  });

  it('is for the files this webpack build wrote, and for no other', () => {
    const server = path.join(distDir, 'server');
    const written = [
      route,
      path.join(server, 'pages', 'api', 'og.js'),
      path.join(server, 'chunks', 'lazy', '412.js'),
      // The proxy's file, by the name webpack gives it.
      path.join(server, 'middleware.js'),
    ];
    for (const file of written) {
      expect(targets(vercelOgWebpackPatch, file)).toBe(true);
      expect(vercelOgWebpackPatch.matchesFile?.(file, context)).toBe(true);
    }

    // Turbopack's chunk for the external is `vercel-og`'s, and a build with no server has none.
    expect(vercelOgWebpackPatch.matchesFile?.(route, { ...context, bundler: 'turbopack' })).toBe(
      false,
    );
    expect(vercelOgWebpackPatch.matchesFile?.(route, { ...context, bundler: undefined })).toBe(
      false,
    );
  });

  it('is not for a file outside the build, or one that is not a route, a chunk or the proxy', () => {
    const elsewhere = path.join(projectDir, 'node_modules', 'pkg', 'server', 'app', 'index.js');

    expect(targets(vercelOgWebpackPatch, elsewhere)).toBe(true);
    expect(vercelOgWebpackPatch.matchesFile?.(elsewhere, context)).toBe(false);
    expect(targets(vercelOgWebpackPatch, path.join(distDir, 'server', 'webpack-runtime.js'))).toBe(
      false,
    );
    expect(targets(vercelOgWebpackPatch, String.raw`C:\app\.next\server\app\og\route.js`)).toBe(
      true,
    );
  });

  it.each([
    ['a file that imports nothing of the library', 'a.exports=require("crypto")'],
    ['the edge build', `a.exports=${EDGE_IMPORT}`],
    ['the path as a string and nothing more', `const name="${NODE_BUILD}"`],
    ['a require of the Node.js build', `a.exports=require("${NODE_BUILD}")`],
  ])('leaves %s alone', (_what, source) => {
    expect(vercelOgWebpackPatch.marker?.(source)).toBe(false);
  });

  it('refuses a file with the import in it twice', () => {
    const twice = `${MINIFIED},${MINIFIED}`;

    expect(vercelOgWebpackPatch.marker?.(twice)).toBe(true);
    expect(() => vercelOgWebpackPatch.apply(twice, route, context)).toThrow(PatchError);
    expect(() => vercelOgWebpackPatch.apply(twice, route, context)).toThrow(
      'expected the external import 1 time(s), found 2',
    );
  });

  it('refuses a file that would still load the Node.js build', () => {
    const both = `${MINIFIED},9:a=>{a.exports=require("${NODE_BUILD}")}`;

    expect(() => vercelOgWebpackPatch.apply(both, route, context)).toThrow(
      "a require of the library's Node.js build is still there after the rewrite",
    );
  });

  it('counts from the top of each file it is asked about', () => {
    // The pattern is global, and a marker is asked about every file a build wrote.
    expect(vercelOgWebpackPatch.marker?.(MINIFIED)).toBe(true);
    expect(vercelOgWebpackPatch.marker?.(MINIFIED)).toBe(true);
    expect(vercelOgWebpackPatch.marker?.('a.exports=require("crypto")')).toBe(false);
    expect(vercelOgWebpackPatch.marker?.(MINIFIED)).toBe(true);
  });
});

describe("next/og's Node.js build among the files a trace names", () => {
  it.each([
    '/app/node_modules/next/dist/compiled/@vercel/og/index.node.js',
    String.raw`C:\app\node_modules\next\dist\compiled\@vercel\og\index.node.js`,
  ])('is %s', (file) => {
    expect(isOgNodeBuild(file)).toBe(true);
  });

  it.each([
    '/app/node_modules/next/dist/compiled/@vercel/og/index.edge.js',
    '/app/node_modules/next/dist/compiled/@vercel/og/index.node.js.map',
    '/app/node_modules/other/dist/compiled/@vercel/og/index.node.js',
    '/app/node_modules/other/index.node.js',
  ])('is not %s', (file) => {
    expect(isOgNodeBuild(file)).toBe(false);
  });
});
