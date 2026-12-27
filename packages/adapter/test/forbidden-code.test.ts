import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown, type OutputChunk } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  auditFunction,
  functionDependencies,
  type Importers,
  noteImporter,
} from '../src/dependencies.ts';
import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import { FORBIDDEN_IN_APP, forbiddenInChunks } from '../src/forbidden-code.ts';
import { externalsPlugin } from '../src/patches/rolldown.ts';

/** What a page of a documentation site compiles to: prose, its source, and an example of each kind. */
const PAGE = [
  '// A comment: require("vm").runInNewContext(code)',
  'exports.title = "日本語の見出し 🚀";',
  String.raw`exports.prose = "Search for require(\"vm\"), require('node:vm') and runInNewContext.";`,
  'exports.hooks = `Not here: require("require-in-the-middle"), require("import-in-the-middle")`;',
  // eslint-disable-next-line no-template-curly-in-string -- The page's own template, as compiled.
  'exports.loader = (name) => `${name}: require(path.resolve(RUNTIME_ROOT, chunkPath))`;',
  String.raw`exports.pattern = /runInNewContext|require\("vm"\)/u;`,
  "exports.heading = (topic) => ({ vm: 1 })[topic === 'runInNewContext' ? 'vm' : 'other'];",
  "exports.message = (Message) => Reflect.construct(Message, ['runInNewContext']);",
  '',
].join('\n');

describe('what the audit looks for in a bundled app', () => {
  let directory: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-forbidden-code-'));
    directory = await realpath(temporary);
    await writeFile(path.join(directory, 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
    await writeFile(path.join(directory, 'page.cjs'), PAGE);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** The chunk of `source`, written as the app's is, and the audit of it with its own record. */
  async function audited(source: string, file = 'entry.cjs') {
    const entry = path.join(directory, file);
    await writeFile(entry, source);
    const externals: Importers = new Map();
    await using build = await rolldown({
      input: entry,
      platform: 'node',
      external: ['require-in-the-middle'],
      plugins: [
        externalsPlugin((specifier, importer) => {
          noteImporter(externals, specifier, importer);
        }),
      ],
      onLog() {
        // The packages left unresolved above are the point of a test, not something to report.
      },
    });
    const { output } = await build.generate({
      format: 'cjs',
      minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
      comments: { legal: false },
    });
    const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
    if (chunk === undefined) throw new Error('The fixture produced no chunk');
    const record = functionDependencies(
      directory,
      path.join(directory, '.next'),
      {
        inputs: [],
        externals: [...externals.keys()],
        atStart: chunk.imports,
        importers: externals,
        patches: [],
        stubs: [],
        wasmModules: [],
        dynamicLoads: dynamicLoadsInChunk(chunk),
        forbidden: forbiddenInChunks([chunk]),
      },
      { modules: [], size: { bytes: chunk.code.length, gzipBytes: 0 } },
    );
    return {
      code: chunk.code,
      record,
      audit: () => auditFunction('app', { app: chunk.code }, record),
    };
  }

  it('lets a page say what the audit looks for', async () => {
    const { audit, code, record } = await audited("module.exports = require('./page.cjs');\n");

    // Every one of them is in the bundle, and none of them in its code.
    expect(FORBIDDEN_IN_APP.filter(({ pattern }) => !pattern.test(code))).toStrictEqual([]);
    expect(record.forbidden).toBeUndefined();
    expect(audit()).toStrictEqual([]);
  });

  it('reads the source of a bundle only where a module has what it looks for', async () => {
    const page = await audited("module.exports = require('./page.cjs');\n");
    const hook = await audited("module.exports = () => require('require-in-the-middle');\n");
    const read = vi.fn((source: string) => source);
    const audit = ({ code, record }: typeof hook): void => {
      const sources = {
        get app() {
          return read(code);
        },
      };
      auditFunction('app', sources, record);
    };

    audit(page);

    expect(read).not.toHaveBeenCalled();
    expect(() => {
      audit(hook);
    }).toThrow('a module-loader hook survived bundling');
    expect(read).toHaveBeenCalledWith(hook.code);
  });

  it('takes the word of the record for a bundle too long to be read', async () => {
    const page = await audited("module.exports = require('./page.cjs');\n");
    const hook = await audited("module.exports = () => require('require-in-the-middle');\n");

    expect(() => {
      auditFunction('app', { app: undefined }, page.record);
    }).not.toThrow();
    expect(() => {
      auditFunction('app', { app: undefined }, hook.record);
    }).toThrow('a module-loader hook survived bundling');
  });

  it.each([
    ['a require of vm', "module.exports = () => require('vm').compileFunction('1');\n"],
    ['a require of node:vm', "module.exports = () => require('node:vm').compileFunction('1');\n"],
    [
      'vm reached without a require',
      // Text before it in the same module, whose characters are not one byte each.
      "exports.text = '日本語 🚀 runInNewContext'; exports.run = () => process.getBuiltinModule('vm').runInNewContext('1');\n",
    ],
    [
      'a method of vm named by a string',
      "exports.run = () => process.getBuiltinModule('vm')['runInNewContext']('1');\n",
    ],
    [
      'a method of vm read by reflection',
      "exports.run = () => Reflect.get(process.getBuiltinModule('vm'), 'runInNewContext')('1');\n",
    ],
  ])('tells of %s, and not of a page that says the same', async (_title, source) => {
    const { audit } = await audited(`exports.page = require('./page.cjs');\n${source}`);

    expect(audit()).toStrictEqual([{ what: 'node:vm', at: ['entry.cjs'] }]);
  });

  it('tells of an import of node:vm, which the bundler writes outside every module', async () => {
    const { audit, record } = await audited(
      "import { compileFunction } from 'node:vm';\nexport const run = () => compileFunction('1');\n",
      'entry.mjs',
    );

    expect(record.forbidden).toBeUndefined();
    expect(audit()).toStrictEqual([{ what: 'node:vm', at: ['entry.mjs'] }]);
  });

  it("refuses node:vm in Next.js's own code, which every application has", async () => {
    const server = path.join(directory, 'node_modules', 'next', 'server.js');
    await mkdir(path.dirname(server), { recursive: true });
    await writeFile(path.join(server, '..', 'package.json'), '{"name":"next","version":"16.5.3"}');
    await writeFile(server, "exports.run = () => require('node:vm').compileFunction('1');\n");
    const { audit } = await audited("exports.server = require('next/server.js');\n");

    expect(audit).toThrow('a use of node:vm survived bundling');
  });

  it('refuses a module-loader hook', async () => {
    const { audit } = await audited("module.exports = () => require('require-in-the-middle');\n");

    expect(audit).toThrow('a module-loader hook survived bundling');
  });

  it('refuses a chunk loader that resolves paths', async () => {
    const { audit } = await audited(
      [
        "const path = require('node:path');",
        'const RUNTIME_ROOT = globalThis.root;',
        'module.exports = (chunkPath) => path.resolve(RUNTIME_ROOT, chunkPath);',
        '',
      ].join('\n'),
    );

    expect(audit).toThrow('a chunk loader that resolves paths survived bundling');
  });
});
