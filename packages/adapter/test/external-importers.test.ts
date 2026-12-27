import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { encode, type SourceMapSegment } from '@jridgewell/sourcemap-codec';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { auditFunction, type FunctionDependencies } from '../src/dependencies.ts';
import type { EdgeEntry } from '../src/edge.ts';
import { importersIn } from '../src/external-importers.ts';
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

const SANDBOX =
  "import vm from 'node:vm';\nexport const run = (code) => vm.runInNewContext(code);\n";

const roots: string[] = [];

async function project(): Promise<string> {
  const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-importers-'));
  const root = await realpath(temporary);
  roots.push(root);
  return root;
}

async function write(root: string, name: string, text: string): Promise<string> {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  return file;
}

/** A module of a chunk: the id it is under, its code, and the files it was made of with their text. */
interface TableModule {
  readonly id: number;
  readonly code: string;
  readonly from: Readonly<Record<string, string | null>>;
}

/** A module Turbopack makes of an external: no file of the project's or of a package's is its source. */
function external(id: number, specifier: string): TableModule {
  return {
    id,
    code: `(a,b,c)=>{b.exports=a.x("${specifier}",()=>require("${specifier}"))}`,
    from: {},
  };
}

/**
 * A chunk as Turbopack writes one, minified, and the map beside it: an index map, whose sources are
 * named from where the map is.
 */
async function writeChunk(
  root: string,
  name: string,
  modules: readonly TableModule[],
): Promise<string> {
  const sources: string[] = [];
  const contents: (string | null)[] = [];
  const segments: SourceMapSegment[] = [];
  let line = 'module.exports=[';
  for (const { id, code, from } of modules) {
    line += `${id},`;
    for (const [at, [source, text]] of Object.entries(from).entries()) {
      segments.push([line.length + 1 + at, sources.length, 0, 0]);
      sources.push(source);
      contents.push(text);
    }
    line += `${code},`;
  }
  const map = {
    version: 3,
    sources,
    sourcesContent: contents,
    names: [],
    mappings: encode([segments]),
  };
  const file = await write(
    root,
    `.next/server/chunks/${name}`,
    `${line.slice(0, -1)}];\n\n//# sourceMappingURL=${encodeURIComponent(name)}.map`,
  );
  const index = { version: 3, sources: [], sections: [{ offset: { line: 0, column: 0 }, map }] };
  await writeFile(`${file}.map`, JSON.stringify(index));
  return file;
}

/** Who asks for `specifier` in a bundle of `files`, where the bundler met it in `met`. */
function askers(
  root: string,
  specifier: string,
  files: readonly string[],
  met: readonly string[],
): readonly string[] {
  const trace = {
    inputs: files.map((file) => ({ file, bytes: 1 })),
    externals: [specifier],
    patches: [],
    stubs: [],
    wasmModules: [],
    dynamicLoads: [],
    forbidden: [],
  };
  const importers = new Map([[specifier, new Set(met)]]);
  const paths = { projectDir: root, distDir: path.join(root, '.next') };
  return importersIn({ trace, importers }, paths)(specifier);
}

/** A Function of one route, `source`, in the project at `root`, with what else a test gives it. */
async function build(
  root: string,
  source: string,
  more: Partial<BuildFunctionInput> = {},
): Promise<void> {
  const distDir = path.join(root, '.next');
  const outDir = path.join(root, '.arkor');
  await write(root, 'package.json', '{"name":"importers-fixture"}\n');
  const entry = await write(root, '.next/server/route.cjs', source);
  const blobStore = new BlobStore(outDir);
  await blobStore.init();
  await buildFunction({
    kind: 'app',
    projectDir: root,
    outDir,
    patch: { projectDir: root, distDir, chunks: [], instrumentation: undefined, wasm: [] },
    entries: [{ id: '/route', filePath: entry }],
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
}

const REFUSED = 'is imported but not known to be provided by the deployment runtime';

const RECORD: FunctionDependencies = {
  buildOutput: [],
  packages: {},
  other: [],
  externals: ['node:fs', 'node:vm'],
  stubs: [],
  patches: [],
  wasmModules: [],
  dynamicRequires: [],
  modules: [],
  size: { bytes: 0, gzipBytes: 0 },
};

describe('who asks for an external', () => {
  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  it('is the file whose text has the import, among those Turbopack made one module of', async () => {
    const root = await project();
    const chunk = await writeChunk(root, '[root-of-the-server]__0a1._.js', [
      external(815, 'node:vm'),
    ]);
    const route = await writeChunk(root, 'app_api_0b2._.js', [
      {
        id: 379,
        code: 'a=>{"use strict";var b=a.i(815),c=a.i(436);a.s(["GET",0,()=>b.default]);}',
        from: {
          '../../../node_modules/next/dist/build/templates/app-route.js': 'export const x = 1;\n',
          '../../../app/api/%5Bid%5D/route.js': "import { run } from '../../../lib/sandbox';\n",
          '../../../lib/sandbox.js': SANDBOX,
        },
      },
      { id: 436, code: 'a=>{a.v(a.i(816))}', from: { '../../../lib/other.js': SANDBOX } },
    ]);

    expect(askers(root, 'node:vm', [chunk, route], [chunk])).toStrictEqual(['lib/sandbox.js']);
  });

  it('is the package, where the map says no more of its files than their names', async () => {
    const root = await project();
    const engine =
      '../../../node_modules/.pnpm/%40acme+engine@1.0.0/node_modules/%40acme/engine/src';
    const chunk = await writeChunk(root, 'node_modules_0c3._.js', [
      external(815, 'node:vm'),
      {
        id: 706,
        code: 'a=>{"use strict";var b=a.i(815);}',
        from: { [`${engine}/run.ts`]: null, [`${engine}/vm.ts`]: '// Compiled from TypeScript.' },
      },
    ]);

    expect(askers(root, 'node:vm', [chunk], [chunk])).toStrictEqual(['@acme/engine']);
  });

  it('is every module that asks, in any chunk, and the one the require is written in', async () => {
    const root = await project();
    const chunk = await writeChunk(root, 'externals_0d4._.js', [external(12, 'bufferutil')]);
    const first = await writeChunk(root, 'first_0e5._.js', [
      { id: 20, code: 'a=>{a.r(12)}', from: { '../../../lib/first.js': "require('bufferutil');" } },
    ]);
    const second = await writeChunk(root, 'second_0f6._.js', [
      {
        id: 21,
        code: 'a=>{a.A(12).then(a.v)}',
        from: { '../../../lib/second.js': "import('bufferutil');" },
      },
    ]);
    const own = await writeChunk(root, 'own_0g7._.js', [
      {
        id: 22,
        code: '(a,b)=>{b.exports=require("bufferutil").mask}',
        from: { '../../../lib/own.js': 'module.exports = require(`bufferutil`).mask;' },
      },
    ]);
    const all = [chunk, first, second, own];

    expect(askers(root, 'bufferutil', all, [chunk, own])).toStrictEqual([
      'lib/first.js',
      'lib/own.js',
      'lib/second.js',
    ]);
  });

  it('is the chunk itself, where its map cannot be read or it has none', async () => {
    const root = await project();
    const broken = await writeChunk(root, 'broken_0h8._.js', [
      external(1, 'node:vm'),
      { id: 2, code: 'a=>{a.i(1)}', from: { '../../../lib/run.js': SANDBOX } },
    ]);
    await writeFile(`${broken}.map`, '{"version":3,');
    const webpack = await write(
      root,
      '.next/server/app/api/run/route.js',
      '(()=>{var a={866:a=>{a.exports=require("node:vm")}};})();',
    );

    expect(askers(root, 'node:vm', [broken, webpack], [broken, webpack])).toStrictEqual([
      '.next/server/app/api/run/route.js',
      '.next/server/chunks/broken_0h8._.js',
    ]);
  });
});

describe('a build refused over an import', () => {
  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  it('names the file that has it, in a package of a package too', async () => {
    const root = await project();
    await write(root, 'node_modules/outer/index.js', "exports.run = require('sandbox/lib/run');\n");
    await write(root, 'node_modules/sandbox/lib/run.js', "exports.vm = require('node:vm');\n");
    await write(
      root,
      'node_modules/driver/index.js',
      "exports.native = require('driver-native');\n",
    );
    const route = "exports.outer = require('outer');\nexports.driver = require('driver');\n";

    await expect(build(root, route)).rejects.toThrow(
      `\n  - driver-native ${REFUSED} (imported by driver/index.js)\n  - node:vm ${REFUSED} (imported by sandbox/lib/run.js)`,
    );
  });

  it('names it in a chunk of the build, which is compiled apart from the bundle', async () => {
    const root = await project();
    const chunk = await writeChunk(root, 'sandbox_0i9._.js', [
      external(815, 'node:vm'),
      { id: 436, code: 'a=>{a.i(815)}', from: { '../../../lib/sandbox.js': SANDBOX } },
    ]);
    const patch = {
      projectDir: root,
      distDir: path.join(root, '.next'),
      chunks: [chunk],
      instrumentation: undefined,
      wasm: [],
    };

    await expect(
      build(root, "exports.table = require('./chunks/sandbox_0i9._.js');\n", { patch }),
    ).rejects.toThrow(`\n  - node:vm ${REFUSED} (imported by lib/sandbox.js)`);
  });

  it('names it in the edge bundle', async () => {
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
      files: [chunk],
      env: {},
      wasm: [],
      inlineAssets: [],
    };

    await expect(build(root, 'exports.x = 1;\n', { edgeEntries: [entry] })).rejects.toThrow(
      `\n  - node:repl ${REFUSED} (imported by .next/server/edge/chunks/route.js)`,
    );
  });

  it('names it in the packages the chunks import by name', async () => {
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

    await expect(build(root, `exports.load = () => import('${id}');\n`)).rejects.toThrow(
      `\n  - node:vm ${REFUSED} (imported by linked/index.js)`,
    );
  });
});

describe('the audit', () => {
  it('asks only about what it refuses, and names no more than three', () => {
    const app = vi.fn(() => ['a.js', 'b', 'c/d.js', 'e', 'f']);

    expect(() => {
      auditFunction('app', { app: '', importers: { app } }, RECORD);
    }).toThrow(`node:vm ${REFUSED} (imported by a.js, b, c/d.js and 2 more)`);
    expect(app.mock.calls).toStrictEqual([['node:vm']]);
  });

  it('says nothing of who asks where nobody is known to', () => {
    expect(() => {
      auditFunction('app', { app: '', importers: { app: () => [] } }, RECORD);
    }).toThrow(new RegExp(`node:vm ${REFUSED}$`, 'u'));
  });
});
