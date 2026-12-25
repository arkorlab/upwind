import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bundleEdge, type EdgeEntry } from '../src/edge.ts';
import { emitNativeEdge } from '../src/native/emit.ts';

const require = createRequire(import.meta.url);
const ENTRY_KEY = 'middleware_app/edge/page';
const NEXT_NAMES = ['__next_require__', '__next_chunk_load__'];

/** Each bundle of what Next.js built for the edge runtime, by the target it is for. */
const BUNDLES: Readonly<Record<string, (dir: string, entry: EdgeEntry) => Promise<string>>> = {
  async cloudflare(dir, entry) {
    const { outFile } = await bundleEdge({
      kind: 'app',
      projectDir: dir,
      distDir: path.join(dir, '.next'),
      workDir: dir,
      entries: [entry],
    });
    return outFile;
  },
  async node(dir, entry) {
    await emitNativeEdge(dir, [entry], (file) => path.relative(dir, file));
    return path.join(dir, 'edge.cjs');
  },
};

function entryOf(file: string): EdgeEntry {
  return {
    id: '/edge',
    entryKey: ENTRY_KEY,
    handlerExport: 'handler',
    files: [file],
    wasm: [],
    inlineAssets: [],
    env: {},
  };
}

/**
 * A page of either runtime. Its render begins (`null`) as Next.js has it begin
 * (`installGlobalModuleLoadingHandlers`), and then comes to one client component after another, which
 * React loads.
 */
const PAGE = [
  'function page(name, component) {',
  '  if (component === null) {',
  '    globalThis.__next_require__=(...args)=>[name, ...args];',
  '    globalThis.__next_chunk_load__ = (chunk) => name + ":" + chunk;',
  '    return "globalThis.__next_require__";',
  '  }',
  '  return [globalThis.__next_require__(component), globalThis.__next_chunk_load__(component)];',
  '}',
].join('\n');

describe.each(Object.entries(BUNDLES))(
  "a page on the edge runtime's loaders, for the %s target",
  (_target, bundle) => {
    let dir: string;

    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'adapter-edge-loaders-'));
    });

    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
      Reflect.deleteProperty(globalThis, '_ENTRIES');
      for (const name of [...NEXT_NAMES, '__upwind_edge_require__', '__upwind_edge_chunk_load__']) {
        Reflect.deleteProperty(globalThis, name);
      }
    });

    /** The one pair for the two runtimes was the last render's to begin: a 500 for the other's page. */
    it('are its own, which a page of the Node.js runtime neither reads nor sets', async () => {
      type Page = (component: string | null) => unknown;
      const chunk = path.join(dir, 'chunk.js');
      await writeFile(
        chunk,
        `${PAGE}\n(globalThis._ENTRIES ||= {})[${JSON.stringify(ENTRY_KEY)}] = { handler: (component) => page("edge", component) };\n`,
      );
      const nodePage = path.join(dir, 'node-page.cjs');
      await writeFile(
        nodePage,
        `${PAGE}\nmodule.exports = (component) => page("node", component);\n`,
      );
      const file = await bundle(dir, entryOf(chunk));
      const edge = (
        createRequire(file)(file) as { entries: Record<string, () => { handler: Page }> }
      ).entries['/edge']!().handler;
      const node = createRequire(nodePage)(nodePage) as Page;

      node(null);
      const said = await edge(null);
      const ofNode = node('a');
      node(null);
      const ofEdge = await edge('a');

      // What the application says of the name is its own.
      expect(said).toBe('globalThis.__next_require__');
      expect(ofNode).toStrictEqual([['node', 'a'], 'node:a']);
      expect(ofEdge).toStrictEqual([['edge', 'a'], 'edge:a']);
    });

    /** What sets them in the Next.js installed, and React's client, for each bundler. */
    it.each([
      'server/app-render/install-global-module-loading-handlers.js',
      'compiled/react-server-dom-turbopack/cjs/react-server-dom-turbopack-client.edge.production.js',
      'compiled/react-server-dom-webpack/cjs/react-server-dom-webpack-client.edge.production.js',
    ])('leave neither name of Next.js’s own in %s', async (name) => {
      const file = require.resolve(`next/dist/${name}`);
      const source = await readFile(file, 'utf8');

      const bundled = await readFile(await bundle(dir, entryOf(file)), 'utf8');

      expect(source).toContain('globalThis.__next_require__');
      expect(NEXT_NAMES.filter((written) => bundled.includes(written))).toStrictEqual([]);
      expect(bundled).toContain('globalThis.__upwind_edge_require__');
    });
  },
);
