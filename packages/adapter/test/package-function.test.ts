import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { sha256Hex } from '@stayingupwind/core/artifact';
import { fromHex } from '@stayingupwind/core/util';
import type { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { type FunctionCode, functionCode } from '../src/function-code.ts';
import { WasmCollector, wasmModuleName } from '../src/wasm.ts';
import { type Files, type Project, projectWith } from './packages.ts';
import { functionInWorkerd } from './workerd.ts';

/** A module whose `run(value)` answers what the `env.scale` it was instantiated with makes of `value`. */
const SCALE =
  fromHex(
    [
      '0061736d0100000001060160017f017f020d0103656e76057363616c650000',
      '030201000707010372756e00010a08010600200010000b',
    ].join(''),
  ) ?? new Uint8Array();
const HASH = '0123456789abcdef';

/**
 * Packages that read what they are installed with, each as one that is much used does: bundled from
 * where it is installed (`serverExternalPackages`), or loaded by the runtime as an ES module.
 */
const PACKAGES: Files = {
  // tiktoken's: WebAssembly beside it, looked for in a list of places.
  'node_modules/tokens/package.json': '{"name":"tokens","main":"index.cjs"}',
  'node_modules/tokens/index.cjs': `
    const fs = require('fs');
    const path = require('path');
    const places = [__dirname, path.join(__dirname, 'node_modules', 'tokens')];
    const place = places.find((each) => fs.existsSync(path.join(each, './tokens_bg.wasm')));
    const compiled = new WebAssembly.Module(fs.readFileSync(path.join(place, './tokens_bg.wasm')));
    const instance = new WebAssembly.Instance(compiled, { env: { scale: (n) => n * 2 } });
    exports.answer = () => instance.exports.run(21);`,
  'node_modules/tokens/tokens_bg.wasm': SCALE,
  // jsdom's: a style sheet read as the module is loaded, and a module loaded by a name put together.
  'node_modules/document/package.json': '{"name":"document","main":"lib/api.js"}',
  'node_modules/document/lib/api.js': `
    const sheet = require('fs').readFileSync(__dirname + '/../style/default.css', 'utf8');
    exports.answer = () => ['one', 'two'].map((name) => require('./' + name + '.js')(sheet));`,
  'node_modules/document/lib/one.js': 'module.exports = (sheet) => sheet;',
  'node_modules/document/lib/two.js': 'module.exports = (sheet) => sheet.length;',
  'node_modules/document/style/default.css': 'html { display: block }',
  // PDFKit's, an ES module: a font by its URL, and data through a loader it makes.
  'node_modules/fonts/package.json': '{"name":"fonts","type":"module","exports":"./index.js"}',
  'node_modules/fonts/index.js': `
    import { readFileSync } from 'node:fs';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const metrics = require('./metrics.json');
    export const answer = () => {
      return [readFileSync(new URL('./sans.ttf', import.meta.url), 'latin1'), metrics.width];
    };`,
  'node_modules/fonts/sans.ttf': 'a font',
  'node_modules/fonts/metrics.json': '{"width":600}',
  // kuromoji's: a directory the application tells it of.
  'node_modules/words/package.json': '{"name":"words"}',
  'node_modules/words/dictionary/base.dat': 'words',
};

const ROUTES: Files = {
  '.next/server/app/tokens/route.js': "exports.answer = () => require('tokens').answer();",
  '.next/server/app/document/route.js': "exports.answer = () => require('document').answer();",
  '.next/server/app/fonts/route.js':
    "exports.answer = () => import('fonts').then((m) => m.answer());",
  '.next/server/chunks/linked.js': `
    const a = { y: (id) => import(id) };
    exports.answer = () => a.y("fonts-${HASH}").then((m) => m.answer());`,
  '.next/server/app/words/route.js': `
    const { readFileSync } = require('fs');
    const { join } = require('path');
    const dictionary = join(process.cwd(), 'node_modules', 'words', 'dictionary');
    exports.answer = () => readFileSync(join(dictionary, 'base.dat'), 'utf8');`,
};

describe('a Function whose packages read files of their own', { timeout: 60_000 }, () => {
  let project: Project;
  let code: FunctionCode;
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    project = await projectWith({ ...PACKAGES, ...ROUTES });
    await project.link({ [`.next/node_modules/fonts-${HASH}`]: 'node_modules/fonts' });
    const { root } = project;
    const [outDir, workDir] = [path.join(root, '.arkor'), path.join(root, 'work')];
    await mkdir(workDir);
    const blobStore = new BlobStore(outDir);
    await blobStore.init();
    const files = Object.keys({ ...PACKAGES, ...ROUTES });
    code = await functionCode(
      {
        kind: 'app',
        projectDir: root,
        outDir,
        patch: {
          projectDir: root,
          distDir: path.join(root, '.next'),
          chunks: [],
          instrumentation: undefined,
          wasm: [],
        },
        entries: Object.keys(ROUTES).map((name) => {
          return {
            id: `/${path.basename(path.dirname(name))}`,
            filePath: path.join(root, name),
          };
        }),
        entryTraces: [
          {
            id: '/',
            assets: Object.fromEntries(files.map((name) => [name, path.join(root, name)])),
          },
        ],
        edgeEntries: [],
        wasm: new WasmCollector(),
        manifests: [],
        runtimeManifest: '{}',
        cacheHostModule: undefined,
        blobs: [],
        files: [],
        blobStore,
      },
      workDir,
    );
    runtime = await functionInWorkerd({ code, outDir, workDir });
  });

  afterAll(async () => {
    await runtime?.dispose();
    await project[Symbol.asyncDispose]();
  });

  it.each([
    ['WebAssembly beside it', '/tokens', 42],
    ['a style sheet, and modules by their names', '/document', ['html { display: block }', 23]],
    ['a font, bundled with the application', '/fonts', ['a font', 600]],
    ['a font, loaded by the runtime', '/chunks', ['a font', 600]],
    ['a dictionary the application points it at', '/words', 'words'],
  ])('finds %s in workerd', async (_title, route, answer) => {
    const response = await runtime?.dispatchFetch(`https://app.test${route}`);

    await expect(response?.text()).resolves.toBe(JSON.stringify(answer));
  });

  it('carries what the packages read, each at its path in the project, and none of their code', () => {
    expect(code.packageFiles.map(({ name }) => name)).toStrictEqual([
      'node_modules/document/package.json',
      'node_modules/document/style/default.css',
      'node_modules/fonts/metrics.json',
      'node_modules/fonts/package.json',
      'node_modules/fonts/sans.ttf',
      'node_modules/tokens/package.json',
      'node_modules/tokens/tokens_bg.wasm',
      'node_modules/words/dictionary/base.dat',
      'node_modules/words/package.json',
    ]);
  });

  it('carries WebAssembly as the file it is, which may be for a browser, and compiled', async () => {
    const name = 'node_modules/tokens/tokens_bg.wasm';
    const sha256 = await sha256Hex(SCALE);
    const file = code.files.find((each) => each.name === name);
    const module = {
      name: wasmModuleName(sha256),
      type: 'wasm',
      blob: { sha256, byteLength: SCALE.byteLength, contentType: 'application/wasm' },
    };

    expect(file?.blob.sha256).toBe(sha256);
    expect(code.wasm).toStrictEqual([{ sha256, globals: [], files: [name], module }]);
  });
});
