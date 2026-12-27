import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { encode, type SourceMapSegment } from '@jridgewell/sourcemap-codec';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import {
  auditFunction,
  type BundleDependencies,
  type DependencyWarning,
  type FunctionDependencies,
} from '../src/dependencies.ts';
import type { EdgeEntry } from '../src/edge.ts';
import { holdersIn } from '../src/external-importers.ts';
import { type BuildFunctionInput, buildFunction } from '../src/function.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { WasmCollector } from '../src/wasm.ts';

// The Function's own bundles and its audit are the real ones; the runtime beside them is not read.
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

const roots: string[] = [];

async function project(): Promise<string> {
  const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-importers-'));
  const root = await realpath(temporary);
  roots.push(root);
  return root;
}

async function removeProjects(): Promise<void> {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
}

async function write(root: string, name: string, text: string): Promise<string> {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  return name;
}

/** A module of a chunk: its id, its code, and where the parts of that are written the map tells of. */
interface TableModule {
  readonly id: number | string;
  readonly code: string;
  readonly written?: Readonly<Record<string, readonly [source: string, line: number]>>;
}

/** The module Turbopack makes of one that is outside the build: nobody wrote it. */
function external(id: number): TableModule {
  return { id, code: '(a,b,c)=>{b.exports=a.x("node:vm",()=>require("node:vm"))}' };
}

/** Code that asks for a module by `request`, and is written in `source`. */
function asking(request: string, source: string): TableModule {
  return {
    id: request.length,
    code: `a=>{"use strict";let b=${request};}`,
    written: { [request]: [source, 1] },
  };
}

/**
 * A chunk as Turbopack writes one, and the map beside it: an index map, whose sources are named from
 * where the map is, and which says of each module's start that it is nobody's.
 */
async function writeChunk(
  root: string,
  name: string,
  modules: readonly TableModule[],
): Promise<string> {
  const sources: string[] = [];
  const segments: SourceMapSegment[] = [];
  let line = 'module.exports=[';
  for (const { id, code, written = {} } of modules) {
    segments.push([line.length]);
    line += `${JSON.stringify(id)},`;
    for (const [part, [source, at]] of Object.entries(written)) {
      segments.push([line.length + code.indexOf(part), sources.length, at - 1, 0]);
      sources.push(source);
    }
    line += `${code},`;
  }
  const map = { version: 3, sources, names: [], mappings: encode([segments]) };
  const file = await write(
    root,
    `.next/server/chunks/${name}`,
    `${line.slice(0, -1)}];\n\n//# sourceMappingURL=${encodeURIComponent(name)}.map`,
  );
  const index = { version: 3, sources: [], sections: [{ offset: { line: 0, column: 0 }, map }] };
  await write(root, `${file}.map`, JSON.stringify(index));
  return file;
}

const NOTHING: BundleDependencies = {
  buildOutput: [],
  packages: {},
  other: [],
  externals: [],
  stubs: [],
  patches: [],
  wasmModules: [],
  dynamicRequires: [],
};

/** The record of a bundle that `files`, chunks of the build, are in. */
function recordOf(files: readonly string[]): BundleDependencies {
  return { ...NOTHING, buildOutput: files.map((file) => ({ file, bytes: 1 })) };
}

const VM = /\(["']node:vm["']/u;

describe('who has the code of a chunk', () => {
  afterEach(removeProjects);

  it('is who asks for the module Turbopack made there, by its id, in whichever chunk', async () => {
    const root = await project();
    const engine = '../../../node_modules/.pnpm/%40acme+engine@1.0.0/node_modules/%40acme/engine';
    const outside = await writeChunk(root, '[externals]__0a1._.js', [external(81_543)]);
    const others = await writeChunk(root, 'app_api_0b2._.js', [
      asking('a.i(81543)', '../../../lib/%5Bname%5D/sandbox.ts'),
      asking('a.r(81543)', `${engine}/src/run.js`),
      asking('a.i(815)', '../../../lib/other.js'),
    ]);

    expect(
      holdersIn(root, recordOf([outside, others]))(outside, VM).toSorted((a, b) =>
        String(a.at).localeCompare(String(b.at)),
      ),
    ).toStrictEqual([
      { package: '@acme/engine', at: ['@acme/engine/src/run.js'] },
      { at: ['lib/[name]/sandbox.ts'] },
    ]);
  });

  it('is who has the `import()`, whose module loads the chunks the other is in', async () => {
    const root = await project();
    const outside = await writeChunk(root, '[externals]_node_vm_0c3._.js', [external(81_543)]);
    const loader = {
      id: 961,
      code: `a=>{a.v(b=>Promise.all(["${outside.slice('.next/'.length)}"].map(b=>a.l(b))).then(()=>b(81543)))}`,
    };
    const route = await writeChunk(root, 'app_api_0d4._.js', [
      loader,
      asking('a.A(961)', '../../../lib/later.js'),
    ]);

    expect(holdersIn(root, recordOf([outside, route]))(outside, VM)).toStrictEqual([
      { at: ['lib/later.js'] },
    ]);
  });

  it('is found where the build is not minified, and names its modules', async () => {
    const root = await project();
    const vm = '[externals]/node:vm [external] (node:vm, cjs)';
    const loader = '[project]/lib/later.js [app-route] (ecmascript, async loader)';
    const chunk = await writeChunk(root, '[root-of-the-server]__0e5._.js', [
      {
        id: vm,
        code: '((__turbopack_context__, module, exports) => {\n\nconst mod = __turbopack_context__.x("node:vm", () => require("node:vm"));\n\nmodule.exports = mod;\n})',
      },
      {
        id: loader,
        code: `((__turbopack_context__) => {\n\n__turbopack_context__.v((parentImport) => {\n    return Promise.resolve().then(() => {\n        return parentImport(${JSON.stringify(vm)});\n    });\n});\n})`,
      },
    ]);
    const route = await writeChunk(root, 'app_api_0f6._.js', [
      asking(`__turbopack_context__.A(${JSON.stringify(loader)})`, '../../../app/api/route.js'),
    ]);

    expect(holdersIn(root, recordOf([chunk, route]))(chunk, VM)).toStrictEqual([
      { at: ['app/api/route.js'] },
    ]);
  });

  it('is who wrote it, where that is the code itself', async () => {
    const root = await project();
    const chunk = await writeChunk(root, 'node_modules_0g7._.js', [
      {
        id: 22,
        code: '(a,b)=>{b.exports=require("node:vm").Script}',
        written: { 'require("node:vm")': ['../../../node_modules/engine/index.js', 1] },
      },
      {
        id: 23,
        code: '(a,b)=>{let c=a.r(22);b.exports=d=>c.runInNewContext(d)}',
        written: { runInNewContext: ['../../../lib/run.js', 7] },
      },
    ]);
    const holdersOf = holdersIn(root, recordOf([chunk]));

    expect(holdersOf(chunk, VM)).toStrictEqual([{ package: 'engine', at: ['engine/index.js'] }]);
    expect(holdersOf(chunk, /runInNewContext/u)).toStrictEqual([{ at: ['lib/run.js'] }]);
  });

  it('is the chunk itself, where its map cannot be read or it has none', async () => {
    const root = await project();
    const broken = await writeChunk(root, 'broken_0h8._.js', [
      external(1),
      asking('a.i(1)', '../../../lib/run.js'),
    ]);
    await write(root, `${broken}.map`, '{"version":3,');
    const webpack = await write(
      root,
      '.next/server/app/api/run/route.js',
      '(()=>{var a={866:a=>{a.exports=require("node:vm")}};})();',
    );
    const holdersOf = holdersIn(root, recordOf([broken, webpack]));

    expect(holdersOf(broken, VM)).toStrictEqual([{ at: [broken] }]);
    expect(holdersOf(webpack, VM)).toStrictEqual([{ at: [webpack] }]);
  });

  it('is nobody, where nothing asks for the module, or the file is no chunk of the bundle', async () => {
    const root = await project();
    const chunk = await writeChunk(root, '[root-of-the-server]__0i9._.js', [
      external(12),
      // Numbers, and the id of a module the bundle has, but not what asks for one.
      asking('[f(12),"x".padStart(12)]', '../../../lib/numbers.js'),
    ]);
    const holdersOf = holdersIn(root, recordOf([chunk]));

    expect(holdersOf(chunk, VM)).toStrictEqual([]);
    expect(holdersOf('engine/index.js', VM)).toStrictEqual([]);
    expect(holdersOf('.next/server/chunks/gone.js', VM)).toStrictEqual([]);
  });

  it('is looked for among the chunks of its own bundle, whose ids the other’s say nothing of', async () => {
    const root = await project();
    const app = await writeChunk(root, 'app_0j0._.js', [
      external(5),
      asking('a.i(5)', '../../../lib/app.js'),
    ]);
    const edge = await writeChunk(root, 'edge_0k1._.js', [
      external(5),
      asking('a.i(5)', '../../../lib/edge.js'),
    ]);
    const holdersOf = holdersIn(root, { ...recordOf([app]), edge: recordOf([edge]) });

    expect(holdersOf(app, VM)).toStrictEqual([{ at: ['lib/app.js'] }]);
    expect(holdersOf(edge, VM)).toStrictEqual([{ at: ['lib/edge.js'] }]);
  });
});

/** What a build goes on without: a Function of one route, `source`, with what else a test gives it. */
async function warningsOf(
  root: string,
  source: string,
  more: Partial<BuildFunctionInput> = {},
): Promise<readonly DependencyWarning[] | undefined> {
  const distDir = path.join(root, '.next');
  const outDir = path.join(root, '.arkor');
  await write(root, 'package.json', '{"name":"importers-fixture"}\n');
  const entry = await write(root, '.next/server/route.cjs', source);
  const blobStore = new BlobStore(outDir);
  await blobStore.init();
  const { dependencies } = await buildFunction({
    kind: 'app',
    projectDir: root,
    outDir,
    patch: { projectDir: root, distDir, chunks: [], instrumentation: undefined, wasm: [] },
    entries: [{ id: '/route', filePath: path.join(root, entry) }],
    edgeEntries: [],
    wasm: new WasmCollector(),
    manifests: [],
    runtimeManifest: '{}',
    cacheHostModule: undefined,
    blobs: [],
    files: [],
    blobStore,
    ...more,
  });
  return dependencies.warnings;
}

describe('what a build says of a module it goes on without', () => {
  afterEach(removeProjects);

  it('names the package that asks for it, in a package of a package too', async () => {
    const root = await project();
    await write(root, 'node_modules/outer/index.js', "exports.run = require('sandbox/lib/run');\n");
    await write(root, 'node_modules/sandbox/lib/run.js', "exports.vm = require('node:vm');\n");

    await expect(warningsOf(root, "exports.outer = require('outer');\n")).resolves.toStrictEqual([
      { package: 'sandbox', what: 'node:vm', at: ['sandbox/lib/run.js'] },
    ]);
  });

  it('names who asks for it in the build’s own chunks', async () => {
    const root = await project();
    const chunk = await writeChunk(root, 'sandbox_0l2._.js', [
      external(815),
      asking('a.i(815)', '../../../lib/sandbox.js'),
      asking('a.r(815)', '../../../node_modules/sandbox/lib/run.js'),
    ]);
    const patch = {
      projectDir: root,
      distDir: path.join(root, '.next'),
      chunks: [path.join(root, chunk)],
      instrumentation: undefined,
      wasm: [],
    };

    await expect(
      warningsOf(root, "exports.table = require('./chunks/sandbox_0l2._.js');\n", { patch }),
    ).resolves.toStrictEqual([
      { what: 'node:vm', at: ['lib/sandbox.js'] },
      { package: 'sandbox', what: 'node:vm', at: ['sandbox/lib/run.js'] },
    ]);
  });

  it('names the chunk in the edge bundle, where it has no map', async () => {
    const root = await project();
    const chunk = await write(
      root,
      '.next/server/edge/chunks/route.js',
      "globalThis._ENTRIES = { route: { handler: () => require('node:repl') } };\n",
    );
    const entry: EdgeEntry = {
      id: '/edge',
      entryKey: 'route',
      handlerExport: 'handler',
      files: [path.join(root, chunk)],
      env: {},
      wasm: [],
      inlineAssets: [],
    };

    await expect(
      warningsOf(root, 'exports.x = 1;\n', { edgeEntries: [entry] }),
    ).resolves.toStrictEqual([{ what: 'node:repl', at: [chunk] }]);
  });

  it('names a package the chunks import by name', async () => {
    const root = await project();
    const id = 'linked-0123456789abcdef';
    await write(
      root,
      'node_modules/linked/package.json',
      '{"name":"linked","type":"module","exports":"./index.js"}',
    );
    await write(root, 'node_modules/linked/index.js', "export { Script } from 'node:vm';\n");
    await mkdir(path.join(root, '.next/server/chunks'), { recursive: true });
    await mkdir(path.join(root, '.next/node_modules'));
    await symlink('../../node_modules/linked', path.join(root, '.next/node_modules', id));

    await expect(
      warningsOf(root, `exports.load = () => import('${id}');\n`),
    ).resolves.toStrictEqual([{ package: 'linked', what: 'node:vm', at: ['linked/index.js'] }]);
  });
});

/** The record of a Function that asks for a module no Worker has as it starts, in `files`. */
function refused(files: readonly string[]): FunctionDependencies {
  return {
    ...NOTHING,
    externals: ['node:sea'],
    atStart: ['node:sea'],
    importedBy: { 'node:sea': files },
    modules: [],
    size: { bytes: 0, gzipBytes: 0 },
  };
}

describe('what a build is refused over', () => {
  const REFUSED = 'is imported but not known to be provided by the deployment runtime';

  it('names who has it, and no more than three of them', () => {
    const holdersOf = vi.fn((file: string) => [{ at: [`${file}/1`] }, { at: [`${file}/2`] }]);

    expect(() => {
      auditFunction('app', { app: '', holdersOf }, refused(['a.js', 'b.js']));
    }).toThrow(`node:sea ${REFUSED} (in a.js/1, a.js/2, b.js/1 and 1 more)`);
    expect(holdersOf).toHaveBeenCalledTimes(2);
  });

  it('names the file, where that is all that is known', () => {
    expect(() => {
      auditFunction('app', { app: '', holdersOf: () => [] }, refused(['a.js']));
    }).toThrow(`node:sea ${REFUSED} (in a.js)`);
  });

  it('says nothing of who has it where nobody is known to', () => {
    expect(() => {
      auditFunction('app', { app: '' }, refused([]));
    }).toThrow(new RegExp(`node:sea ${REFUSED}$`, 'u'));
  });
});
