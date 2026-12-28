import { existsSync } from 'node:fs';
import path from 'node:path';

import { jsLiteral } from '../codegen.ts';
import { isUnder } from '../fs.ts';
import { occurrencesOf, type Patch, type PatchContext, Rewrite } from './types.ts';

/**
 * `next/og` — the `ImageResponse` behind an `opengraph-image` or `twitter-image` route.
 *
 * Next.js ships two builds of `@vercel/og` and leaves the choice to the runtime's conditions. A
 * Node.js build picks `index.node.js`, which Turbopack keeps external: the chunk it emits is one
 * line, `externalImport("next/dist/compiled/@vercel/og/index.node.js")`, a module named at run
 * time that no bundler can follow and that a Function therefore does not have. So every request to
 * such a route fails — and would still fail if the module were bundled, because that build reads
 * `resvg.wasm` and its fallback font off disk with `fs.readFileSync`, and then compiles the
 * WebAssembly on the spot, in every isolate, on the first request to reach one.
 *
 * `index.edge.js` is the same library built for a runtime with neither a file system nor a
 * compile budget, and it is written in exactly the form a Function wants:
 * `import resvg_wasm from "./resvg.wasm?module"`. Cloudflare compiles those two modules at
 * upload, `wasmModulePlugin` resolves the imports to the globals the Function publishes, and
 * nothing is read at run time. So the external import becomes an `import()` of that build — a
 * dynamic one, deliberately: the bundler can follow it, and the library it names is then
 * evaluated by the first request that renders an image rather than at the Function's start.
 *
 * What is left is its fallback font, which it `fetch`es from its own `import.meta.url` — a
 * `file:` URL under `node_modules`, which `fetch` in a Function will not open. The font travels
 * with the Function instead and is read back through the same virtual file system the runtime
 * reads its manifests and blobs from.
 */

const NODE_BUILD = 'next/dist/compiled/@vercel/og/index.node.js';
const EDGE_BUILD = 'next/dist/compiled/@vercel/og/index.edge.js';

/** The font file, next to the library; the build reads it from there to ship it. */
export const OG_FONT_FILE = 'Geist-Regular.ttf';
/** The module name the fallback font travels under; read back at `/bundle/<name>`. */
export const OG_FONT_MODULE = `assets/vercel-og/${OG_FONT_FILE}`;
const OG_FONT_PATH = `/bundle/${OG_FONT_MODULE}`;

/** The WebAssembly the edge build imports, next to the library too. */
const WASM_FILES: readonly string[] = ['resvg.wasm', 'yoga.wasm'];
/** The Node.js build by the path a trace gives it, whatever the platform's separators. */
const TRACED_NODE_BUILD =
  /[/\\]next[/\\]dist[/\\]compiled[/\\]@vercel[/\\]og[/\\]index\.node\.js$/u;
/** Its file name: what a traced file is asked for before the pattern is. */
const NODE_BUILD_FILE = 'index.node.js';

/** Whether a file that an output's trace names is the library's Node.js build. */
export function isOgNodeBuild(file: string): boolean {
  return file.endsWith(NODE_BUILD_FILE) && TRACED_NODE_BUILD.test(file);
}

/**
 * The edge build's WebAssembly that a trace of the Node.js build left out, given the builds a trace
 * named and the WebAssembly it named.
 *
 * The edge build imports two modules beside it. Turbopack's trace names both. Webpack's names what
 * the Node.js build reads, which is `resvg.wasm` alone, and a webpack build of an image route stopped
 * on `yoga.wasm is imported as WebAssembly but no output's trace named it`.
 *
 * Only a file that is there: a collector reads what it is offered, and a Next.js that ships the
 * library without one of the two would otherwise fail every build that traces it, on `ENOENT`.
 */
export function ogWasmLeftOut(
  nodeBuilds: readonly string[],
  traced: ReadonlySet<string>,
): string[] {
  const beside = nodeBuilds.flatMap((nodeBuild) => {
    const dir = path.dirname(nodeBuild);
    return WASM_FILES.map((name) => path.join(dir, name));
  });
  return [...new Set(beside)].filter((file) => !traced.has(file) && existsSync(file));
}

const IMPORT_PATCH = 'vercel-og';
/**
 * Turbopack's chunks for the external: the one with `externalImport(<the node build>)` and
 * nothing else, and — once more than one route reaches for `next/og` — a loader under the same
 * name that only fetches that chunk and resolves its module. The loader carries no import to
 * rewrite; the marker tells the two apart, and the loader is left as it is.
 */
const IMPORT_TARGET =
  /\/server\/chunks\/\[externals\]_next_dist_compiled_@vercel_og_index_node_[^/]*\.js$/u;
/**
 * `<context>.y("next/dist/compiled/@vercel/og/index.node.js")` — the whole call, receiver
 * included, so that what replaces it is a complete expression and not something glued to the
 * identifier in front of it.
 */
const EXTERNAL_IMPORT =
  // eslint-disable-next-line sonarjs/super-linear-regex -- run once per build over a file `next build` wrote, never over anything a request carries
  /[\w$]+\.y\("next\/dist\/compiled\/@vercel\/og\/index\.node\.js"\)/gu;
/** Nothing may be left touching the import: `e` + `import(…)` is `eimport(…)`, and bundles. */
const GLUED_IMPORT = /[\w$]import\(/u;

export const vercelOgPatch: Patch = {
  name: IMPORT_PATCH,
  target: IMPORT_TARGET,
  marker: (source) => source.includes(NODE_BUILD),
  // The chunk a build emitted for the external import; a published package holds nothing for it.
  reaches: ['build-output'],
  apply(source, file) {
    const result = new Rewrite(IMPORT_PATCH, file, source)
      .replace(EXTERNAL_IMPORT, `import(${jsLiteral(EDGE_BUILD)})`, 1, 'the external import')
      .forbid([NODE_BUILD], "the library's Node.js build")
      .forbid([GLUED_IMPORT], 'a call glued to the import');
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [`${NODE_BUILD} -> ${EDGE_BUILD}`],
    };
  },
};

const WEBPACK_IMPORT_PATCH = 'vercel-og-webpack';
/**
 * Webpack's server files. It writes no chunk of its own for the external: the module that stands
 * for it, `module.exports = import("next/dist/compiled/@vercel/og/index.node.js")`, goes into each
 * file that asks for the library: a route's own, a chunk routes share, or the proxy's, which is
 * `server/middleware.js` whatever the application calls its file. So no name says which file it is
 * in, and the marker does.
 *
 * Left as it was, the Function's bundler follows that import into the library's Node.js build. That
 * build reads its font with `readFileSync` from a file beside it, and a Function has no such file:
 * an image drawn for a request was a 500, `no such file or directory, readAll '/Geist-Regular.ttf'`,
 * and one drawn in the proxy ended the Worker with that error uncaught. It brings `sharp` as well,
 * whose loads no bundler can follow: up to 0.10.0 that stopped the build of any application with an
 * image route, on `a load the bundler could not follow: sharp/dist/libvips.mjs`, a message that
 * names neither `next/og` nor webpack.
 */
const WEBPACK_TARGET = /\/server\/(?:(?:app|pages|chunks)\/.+|middleware)\.js$/u;
/**
 * The import as webpack writes it, minified or not: the request is printed as a JSON string.
 * Either quote, and space around it, because those are a minifier's to choose.
 */
const WEBPACK_EXTERNAL =
  /\bimport\(\s*(["'])next\/dist\/compiled\/@vercel\/og\/index\.node\.js\1\s*\)/gu;
/**
 * A `require` of the same file would be a load of the Node.js build the rewrite left in place.
 *
 * The path by itself is not one, and is not forbidden: under `optimization.moduleIds: 'named'` it is
 * also the id webpack gives the module, written as a key and in each `__webpack_require__("…")`
 * that asks its own table for it.
 */
const WEBPACK_REQUIRE =
  /\brequire\(\s*(["'])next\/dist\/compiled\/@vercel\/og\/index\.node\.js\1\s*\)/u;

/** A dependency may have a `server/app` of its own: only what this build wrote is its output. */
function isWebpackOutput(file: string, ctx: PatchContext): boolean {
  return ctx.bundler === 'webpack' && isUnder(path.join(ctx.distDir, 'server'), file);
}

export const vercelOgWebpackPatch: Patch = {
  name: WEBPACK_IMPORT_PATCH,
  target: WEBPACK_TARGET,
  matchesFile: isWebpackOutput,
  marker: (source) => source.includes(NODE_BUILD) && occurrencesOf(source, WEBPACK_EXTERNAL) > 0,
  reaches: ['build-output'],
  apply(source, file) {
    // The import is replaced by an import, so nothing is glued to it that was not before.
    const result = new Rewrite(WEBPACK_IMPORT_PATCH, file, source)
      .replace(WEBPACK_EXTERNAL, `import(${jsLiteral(EDGE_BUILD)})`, 1, 'the external import')
      .forbid([WEBPACK_REQUIRE], "a require of the library's Node.js build");
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [`${NODE_BUILD} -> ${EDGE_BUILD}`],
    };
  },
};

const IMAGE_RESPONSE_PATCH = 'vercel-og-image-response';
/**
 * `next/dist/server/og/image-response.js` — what an application's own `import … from '@vercel/og'`
 * is, since `next build` aliases the package to it (`create-compiler-aliases`, `'@vercel/og$'`).
 * Turbopack keeps it external (`e.x("next/dist/server/og/image-response", …)`), so the Function
 * bundles it from `node_modules`, where two things in it reach for what a Function does not have.
 */
const IMAGE_RESPONSE_TARGET = /\/next\/dist\/server\/og\/image-response\.js$/u;
/**
 * The library, by the build `NEXT_RUNTIME` picks — the Node.js one, since the app Function is
 * bundled with `NEXT_RUNTIME` pinned to `"nodejs"`. That is the build the patch above keeps out,
 * for the reasons it gives; it also brings `sharp`, a native module whose loader the bundler
 * cannot follow.
 */
const RUNTIME_PICK = `import(process.env.NEXT_RUNTIME === 'edge' ? '${EDGE_BUILD}' : '${NODE_BUILD}')`;
/**
 * The Cache Components path, behind a flag `next build` writes into what it bundles
 * (`define-env`) and a module left out of the bundle reads from the process's environment, where
 * nothing of Next.js's sets it: on `next start` the branch never runs, and the modules it would
 * require — `react-server-dom-webpack/static` and `/client` — are not installed for it to find.
 * Bundled here, the branch is followed all the same and names two modules a Function has not got.
 */
const CACHED_BODY =
  /\nif \(process\.env\.NEXT_RUNTIME !== 'edge' && process\.env\.__NEXT_CACHE_COMPONENTS\) \{\n {4}getCachedImageResponseBody = require\('\.\/cache-image-response'\)\.getCachedImageResponseBody;\n\}/gu;

export const vercelOgImageResponsePatch: Patch = {
  name: IMAGE_RESPONSE_PATCH,
  target: IMAGE_RESPONSE_TARGET,
  // Next.js's own file, and no copy of it anywhere else.
  reaches: ['module'],
  apply(source, file) {
    const rewrite = new Rewrite(IMAGE_RESPONSE_PATCH, file, source);
    // The Cache Components path arrived in 16.3; a 16.2 build has no such branch and there is
    // nothing to leave out. More than one would mean this matched something it never meant to.
    const cached = occurrencesOf(source, CACHED_BODY);
    if (cached > 1) {
      throw rewrite.fail(
        `expected the Cache Components path at most once, found ${String(cached)}`,
      );
    }
    const result = rewrite
      .replace(RUNTIME_PICK, `import(${jsLiteral(EDGE_BUILD)})`, 1, "the library's import")
      .replace(CACHED_BODY, '', cached, 'the Cache Components path')
      .forbid([NODE_BUILD], "the library's Node.js build")
      .forbid(['cache-image-response'], 'the Cache Components path');
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [
        `${NODE_BUILD} -> ${EDGE_BUILD}`,
        cached === 0 ? 'no Cache Components path' : 'Cache Components path left out',
      ],
    };
  },
};

const FONT_PATCH = 'vercel-og-font';
const FONT_TARGET = /\/next\/dist\/compiled\/@vercel\/og\/index\.edge\.js$/u;
/** `fetch(\n  new URL("./Geist-Regular.ttf", import.meta.url)\n).then((res) => res.arrayBuffer())`. */
const FALLBACK_FONT =
  /fetch\(\n {2}new URL\("\.\/Geist-Regular\.ttf", import\.meta\.url\)\n\)\.then\(\(res\) => res\.arrayBuffer\(\)\)/gu;
const FONT_IMPORT = 'import { readFileSync as __arkorReadFile } from "node:fs";\n';
/**
 * A `Buffer` shares a pooled `ArrayBuffer` with whatever else was read near it, so the bytes are
 * copied out at their own offset; the library hands the result to satori as a font file.
 */
const FONT_READER = [
  '',
  'function __arkorOgFallbackFont() {',
  `  const bytes = __arkorReadFile(${jsLiteral(OG_FONT_PATH)});`,
  '  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);',
  '}',
  '',
].join('\n');

export const vercelOgFontPatch: Patch = {
  name: FONT_PATCH,
  target: FONT_TARGET,
  // The vendored `@vercel/og` in Next.js's `compiled/`.
  reaches: ['vendored'],
  apply(source, file) {
    const result = new Rewrite(FONT_PATCH, file, FONT_IMPORT + source)
      .replace(
        FALLBACK_FONT,
        'Promise.resolve(__arkorOgFallbackFont())',
        1,
        'the fallback font fetch',
      )
      .forbid([/Geist-Regular\.ttf", import\.meta\.url/u], 'a font read from a file URL')
      .append(FONT_READER);
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [`fallback font: ${OG_FONT_PATH}`],
    };
  },
};
