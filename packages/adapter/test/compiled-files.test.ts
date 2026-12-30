import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { InputOptions, Plugin } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { apartFrom, BATCH_BYTES } from '../src/compiled-files.ts';
import { functionCode } from '../src/function-code.ts';
import type { BuildFunctionInput } from '../src/function.ts';
import type { PatchContext } from '../src/patches/index.ts';
import { WasmCollector, wasmModuleName } from '../src/wasm.ts';

/**
 * The files a build wrote for the server are compiled apart from the bundle that loads them, so that
 * Rolldown holds a few of them at a time however many there are. What each of them does has to be
 * what it did in the bundle, which is what Node.js's own `require` of the file does.
 */

/** The bytes of the build's own code that each bundle has held, in the order they were made. */
const held = vi.hoisted((): number[] => []);
/** And the files that those are of, by name. */
const heldFiles = vi.hoisted((): string[][] => []);

vi.mock(import('rolldown'), async (importOriginal) => {
  const original = await importOriginal();
  const weighed = (options: InputOptions | undefined): Promise<unknown> => {
    const bundle = held.length;
    const own: string[] = [];
    held.push(0);
    heldFiles.push(own);
    const weigh: Plugin = {
      name: 'weigh',
      transform(code, id) {
        if (id.includes(`${path.sep}server${path.sep}`)) {
          held[bundle] = (held[bundle] ?? 0) + code.length;
          own.push(path.basename(id));
        }
        return null;
      },
    };
    return original.rolldown({ ...options, plugins: [options?.plugins, weigh] });
  };
  return { ...original, rolldown: vi.fn(weighed) as unknown as typeof original.rolldown };
});

const MIB = 1024 ** 2;

/** WebAssembly with a memory of so many pages, which it exports as `m`. */
function memory(pages: number): Uint8Array {
  return Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, pages, 7, 5, 1, 1, 109, 2, 0);
}

/** The Function's code, as the runtime imports it: each route's module, by its id. */
interface AppModule {
  readonly entries: Readonly<Record<string, () => unknown>>;
}

describe('the files of a build compiled apart from their bundle', () => {
  let projectDir: string;
  let distDir: string;
  let outDir: string;
  let blobStore: BlobStore;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-compiled-files-'));
    projectDir = await realpath(temporary);
    distDir = path.join(projectDir, '.next');
    outDir = path.join(projectDir, '.arkor');
    blobStore = new BlobStore(outDir);
    await blobStore.init();
    await mkdir(path.join(outDir, 'work'), { recursive: true });
    await written({
      'package.json': '{"name":"upwind-compiled-files-fixture"}\n',
      '.next/package.json': '{"type":"commonjs"}\n',
    });
    held.length = 0;
    heldFiles.length = 0;
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  /** Writes files of the project, each by its path in it. */
  async function written(files: Readonly<Record<string, string>>): Promise<void> {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(projectDir, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    }
  }

  function chunk(name: string): string {
    return path.join(distDir, 'server/chunks', name);
  }

  /**
   * The Function of a build with these chunks, by name, and one route that hands them out: `/route`
   * answers a function that requires the chunk it is asked for.
   */
  async function built(
    chunks: Readonly<Record<string, string>>,
    given: Partial<BuildFunctionInput> = {},
  ) {
    const names = Object.keys(chunks);
    const loads = names.map(
      (name) => `${JSON.stringify(name)}: () => require('../chunks/${name}')`,
    );
    const entry = path.join(distDir, 'server/app/route.js');
    await written({
      ...Object.fromEntries(
        Object.entries(chunks).map(([name, code]) => [`.next/server/chunks/${name}`, code]),
      ),
      '.next/server/app/route.js': `const chunks = { ${loads.join(', ')} };\nmodule.exports = (name) => chunks[name]();\n`,
    });
    const code = await functionCode(
      {
        kind: 'app',
        projectDir,
        outDir,
        patch: {
          projectDir,
          distDir,
          chunks: names.map((name) => chunk(name)),
          instrumentation: undefined,
          wasm: [],
        },
        entries: [{ id: '/route', filePath: entry }],
        edgeEntries: [],
        wasm: new WasmCollector(),
        manifests: [],
        runtimeManifest: '{}',
        cacheHostModule: undefined,
        blobs: [],
        files: [],
        blobStore,
        ...given,
      },
      path.join(outDir, 'work'),
    );
    const outFile = path.join(outDir, 'work/app-app.cjs');
    const { entries } = createRequire(import.meta.url)(outFile) as AppModule;
    const load = entries['/route']?.() as (name: string) => unknown;
    return { code, load, text: await readFile(outFile, 'utf8') };
  }

  it('are never in one bundle together, however many there are', async () => {
    const largest = 3 * MIB;
    const names = Array.from({ length: 5 }, (_, at) => `chunk-${String(at)}.js`);
    const { load } = await built(
      Object.fromEntries(
        names.map((name, at) => [name, `/*${'x'.repeat(largest)}*/ exports.at = ${String(at)};`]),
      ),
    );

    expect(names.map((name) => load(name))).toStrictEqual(names.map((_, at) => ({ at })));
    // Rolldown takes about eighty bytes of memory for each byte it holds: an application whose
    // chunks were all in one bundle took as many gigabytes as it had tens of megabytes of code.
    expect(largest * names.length).toBeGreaterThan(BATCH_BYTES + largest);
    expect(Math.max(...held)).toBeLessThanOrEqual(BATCH_BYTES + largest);
  });

  it.each([
    ['its exports as `this`', 'exports.own = this === exports; exports.kind = typeof this;'],
    [
      'the strictness it was written with',
      '"use strict"; exports.strict = (function () { return this === undefined; })();',
    ],
    [
      'the looseness it was written with',
      'exports.strict = (function () { return this === undefined; })(); implied = 1; exports.implied = delete globalThis.implied;',
    ],
    ['exports of its own', 'module.exports = { replaced: true }; exports.lost = true;'],
    ['a name for a module that is not there', 'exports.type = typeof require_other;'],
    [
      'names the bundle has too',
      'function __commonJSMin() { return 1; } const upwind = 2, entries = 3; exports.sum = __commonJSMin() + upwind + entries;',
    ],
    [
      'the globals that throw',
      `const read = (value) => { try { return decodeURIComponent(value); } catch { return 'malformed'; } }; exports.read = [read('%41'), read('%')]; exports.point = String.fromCodePoint(128_512);`,
    ],
    ['characters outside ASCII', "exports.text = '日本語 \\u{1F600} ' + `é`;"],
    ['a comment last that the bundler keeps', 'exports.last = 1\n// #__PURE__'],
    ['a map named last', 'exports.last = 1\n//# sourceMappingURL=one.js.map'],
    ['a hashbang first', '#!/usr/bin/env node\nexports.first = 1;'],
    ['nothing at all', ''],
  ])('are each a module of their own, with %s', async (_what, code) => {
    const { load, text } = await built({ 'one.js': code, 'other.js': 'exports.other = true;' });

    expect(load('one.js')).toStrictEqual(createRequire(import.meta.url)(chunk('one.js')));
    expect(/\P{ASCII}/u.test(text)).toBe(false);
  });

  it('are run once each, when they are first required, and see one another half loaded', async () => {
    const order = vi.fn();
    vi.stubGlobal('order', order);
    const { load } = await built({
      'a.js': "order('a'); exports.early = 1; exports.b = require('./b.js'); exports.late = 2;",
      'b.js': "order('b'); exports.sawOfA = Object.keys(require('./a.js'));",
      'never.js': "order('never');",
    });

    expect(order).not.toHaveBeenCalled();
    expect(load('a.js')).toStrictEqual({ early: 1, b: { sawOfA: ['early'] }, late: 2 });
    expect(load('b.js')).toStrictEqual({ sawOfA: ['early'] });
    expect(order.mock.calls).toStrictEqual([['a'], ['b']]);

    vi.unstubAllGlobals();
  });

  it('share the modules they ask the Function for, by `require` and by `import()`', async () => {
    await written({
      'node_modules/counter/package.json': '{"name":"counter","main":"index.js"}',
      'node_modules/counter/index.js': 'let count = 0; exports.next = () => (count += 1);',
      'node_modules/words/package.json': '{"name":"words","type":"module","exports":"./index.js"}',
      'node_modules/words/index.js': "export const word = 'word'; export default 'the default';",
    });
    const asks = `const counter = () => require('counter');
      exports.next = () => counter().next() + counter().next();
      exports.words = async () => { const { word, default: other } = await import('words'); return [word, other, require('words').word]; };
      exports.builtIn = async () => [require('node:path').sep, (await import('node:path')).posix.sep];`;
    const { load, text, code } = await built({ 'a.js': asks, 'b.js': `${asks} exports.b = 1;` });
    const [a, b] = ['a.js', 'b.js'].map(
      (name) => load(name) as Record<'builtIn' | 'next' | 'words', () => unknown>,
    );

    expect([a?.next(), b?.next(), a?.next()]).toStrictEqual([3, 7, 11]);
    await expect(a?.words()).resolves.toStrictEqual(['word', 'the default', 'word']);
    await expect(b?.words()).resolves.toStrictEqual(['word', 'the default', 'word']);
    await expect(a?.builtIn()).resolves.toStrictEqual([path.sep, '/']);
    expect(text.split('count+=1')).toHaveLength(2);
    expect(code.app.trace.externals).toStrictEqual(['node:path']);
  });

  it('have what only Next.js depends on from beside it, where the project cannot see it', async () => {
    // As pnpm installs them: the project sees Next.js, and Next.js what it depends on.
    const store = 'node_modules/.pnpm/next@16.5.3/node_modules';
    await written({
      [`${store}/next/package.json`]: '{"name":"next","version":"16.5.3"}',
      [`${store}/styled-jsx/index.js`]: "exports.style = 'the style beside it';",
      [`${store}/styled-jsx/style.js`]: "module.exports = require('./index.js').style;",
    });
    await symlink(
      '.pnpm/next@16.5.3/node_modules/next',
      path.join(projectDir, 'node_modules/next'),
    );
    const { load, code } = await built({
      'page.js': "exports.styles = [require('styled-jsx/style.js'), require('styled-jsx').style];",
    });

    expect(load('page.js')).toStrictEqual({
      styles: ['the style beside it', 'the style beside it'],
    });
    expect(code.app.trace.unresolved).toStrictEqual([]);
  });

  it('have a module of Workers itself from the bundle, which asks `process` for it', async () => {
    const asked = "exports.named = () => typeof require('cloudflare:sockets').connect;";
    const { load, text, code } = await built({ 'a.js': asked, 'b.js': `${asked} exports.b = 1;` });
    const connect = vi.fn();
    const builtIn = vi.spyOn(process, 'getBuiltinModule').mockReturnValue({ connect });
    const [a, b] = ['a.js', 'b.js'].map((name) => load(name) as { named: () => string });

    // `require` answers it with nothing in a CommonJS module of a Function (`workersModulesPlugin`).
    expect([a?.named(), b?.named()]).toStrictEqual(['function', 'function']);
    expect(builtIn.mock.calls).toStrictEqual([['cloudflare:sockets']]);
    expect(text).not.toContain('require("cloudflare:sockets")');
    expect(code.app.trace.externals).toStrictEqual(['cloudflare:sockets']);

    builtIn.mockRestore();
  });

  it('meet a module nobody installed where they ask for it, and one they need is reported', async () => {
    const { load, code } = await built({
      'optional.js': `let found = 'found';
        try { require('not-installed'); } catch (error) { found = error.code; }
        exports.found = found;`,
      'needed.js': "exports.load = () => require('not-installed-either');",
    });
    const needed = load('needed.js') as { load: () => unknown };

    expect(load('optional.js')).toStrictEqual({ found: 'MODULE_NOT_FOUND' });
    expect(() => needed.load()).toThrow(/not-installed-either/u);
    expect(code.app.trace.unresolved).toStrictEqual(['not-installed-either']);
    expect(code.app.trace.importers?.get('not-installed-either')).toStrictEqual(
      new Set([chunk('needed.js')]),
    );
  });

  it('are in the bundle itself where they cannot be called as a function', async () => {
    await written({
      'node_modules/data/package.json': '{"name":"data","main":"index.js"}',
      'node_modules/data/index.js': 'exports.value = 1;',
    });
    const { load, text } = await built({
      'plain.js': 'exports.plain = 1;',
      'module.js': "import { value } from 'data'; export const twice = value * 2;",
      'exporting.js': "export default 'exported';",
      'options.js': "exports.load = () => import('data', {});",
    });
    const { load: loadData } = load('options.js') as { load: () => Promise<{ value: number }> };

    expect(load('plain.js')).toStrictEqual({ plain: 1 });
    expect(load('module.js')).toMatchObject({ twice: 2 });
    expect(load('exporting.js')).toMatchObject({ default: 'exported' });
    await expect(loadData()).resolves.toMatchObject({ value: 1 });
    // Only what can be is compiled apart: this route's entrypoint is Turbopack's, and is not.
    expect(text.split('(function(exports,module')).toHaveLength(2);
  });

  it('are in the bundle where two of them need one helper of the bundler, with what it helps', async () => {
    const seen = vi.fn();
    vi.stubGlobal('seen', seen);
    const names = ['a.js', 'b.js', 'c.js'];
    const code = "import * as all from 'node:path'; seen(all.sep);";
    const { load } = await built(Object.fromEntries(names.map((name) => [name, code])));
    for (const name of names) load(name);

    expect(seen.mock.calls).toStrictEqual(names.map(() => [path.sep]));

    vi.unstubAllGlobals();
  });

  it('have the WebAssembly in them carried, and recorded once for each file it was in', async () => {
    const [shared, own] = [1, 2].map((pages) => Buffer.from(memory(pages)).toString('base64'));
    const engine = path.join(projectDir, 'node_modules/engine/index.js');
    await written({ 'node_modules/engine/index.js': `exports.engine = '${String(own)}';` });
    const { code, text } = await built(
      {
        'one.js': `exports.engine = '${String(shared)}';`,
        // Alone in its batch, and an ES module, which is left to the bundle.
        'two.js': `/*${'x'.repeat(BATCH_BYTES)}*/exports.engine = '${String(shared)}';`,
        'module.js': `export const engine = '${String(shared)}';`,
      },
      {
        // The bundle has the package of its own while the files are compiled.
        entries: [
          { id: '/route', filePath: path.join(distDir, 'server/app/route.js') },
          { id: '/engine', filePath: engine },
        ],
      },
    );
    const recorded = code.app.trace.compiledWasmModules ?? [];
    const names = [1, 2].map((pages) =>
      wasmModuleName(createHash('sha256').update(memory(pages)).digest('hex')),
    );

    expect(text).not.toContain(shared);
    expect(text).not.toContain(own);
    expect(new Set(code.wasm.map(({ module }) => module.name))).toStrictEqual(new Set(names));
    expect(Object.fromEntries(recorded.map(({ file, module }) => [file, module]))).toStrictEqual({
      [chunk('one.js')]: names[0],
      [chunk('two.js')]: names[0],
      [chunk('module.js')]: names[0],
      [engine]: names[1],
    });
    expect(recorded).toHaveLength(4);
  });

  it('have no WebAssembly carried for them that only the file compiled by itself still had', async () => {
    const engine = Buffer.from(memory(1)).toString('base64');
    const names = ['importing.js', 'module.js'];
    await written({
      '.next/server/chunks/module.js': `export const helper = 'helped'; export const engine = '${engine}';`,
    });
    const { code, load } = await built(
      {
        'importing.js':
          "import { helper } from './module.js'; export const twice = helper + helper;",
      },
      {
        patch: {
          projectDir,
          distDir,
          chunks: names.map((name) => chunk(name)),
          instrumentation: undefined,
          wasm: [],
        },
      },
    );

    expect(load('importing.js')).toMatchObject({ twice: 'helpedhelped' });
    expect(code.wasm).toStrictEqual([]);
    expect(code.app.trace).not.toHaveProperty('compiledWasmModules');
  });

  it('have each native addon they load told of, and stood in for as they load it', async () => {
    const addons = ['caught', 'other', 'uncaught'].map((name) => `native/${name}.node`);
    await written(Object.fromEntries(addons.map((name) => [name, 'not JavaScript'])));
    const traced = [...addons, '.next/server/chunks/one.js', '.next/server/chunks/two.js'];
    const fallback = `let caught;
      try { caught = require('../../../native/caught.node'); } catch (error) { caught = error.message; }`;
    const { code, load } = await built(
      {
        'one.js': `${fallback}
          exports.caught = caught;
          exports.uncaught = () => require('../../../native/uncaught.node');`,
        // A function's body may return, which no program may.
        'two.js': `exports.other = () => require('../../../native/other.node');
          if (exports.other) return;
          exports.never = true;`,
      },
      {
        entryTraces: [
          {
            id: '/route',
            assets: Object.fromEntries(traced.map((name) => [name, path.join(projectDir, name)])),
          },
        ],
      },
    );
    const one = load('one.js') as { caught: string; uncaught: () => unknown };
    const two = load('two.js') as { other: () => unknown };

    expect(one.caught).toBe('Workers cannot load the native addon caught.node');
    expect(() => one.uncaught()).toThrow('Workers cannot load the native addon uncaught.node');
    expect(() => two.other()).toThrow('Workers cannot load the native addon other.node');
    expect(two).not.toHaveProperty('never');
    expect(
      [...code.native.sites.values()].flat().map(({ id, importer }) => [id, importer]),
    ).toStrictEqual([
      ['.next/server/chunks/one.js#1', chunk('one.js')],
      ['.next/server/chunks/two.js#1', chunk('two.js')],
    ]);
  });

  it('have a package that is in them told of where its addon would fail', async () => {
    const { code } = await built({
      'napi.js': `const load = () => { throw new Error('Failed to load native binding'); };
        exports.load = load;`,
      'plain.js': 'exports.plain = 1;',
    });

    expect(code.native.packages).toMatchObject([
      { name: 'an addon napi.js loads', root: chunk('napi.js'), fails: true },
    ]);
  });

  it('have what they use that Workers lack, and what they read of a package, found in them', async () => {
    await written({ 'node_modules/data/one.json': '{}', 'node_modules/unread/one.json': '{}' });
    const traced = ['data', 'unread'].map((name) => `node_modules/${name}/one.json`);
    const { code } = await built(
      {
        'one.js': "exports.run = (text) => require('vm').runInNewContext(text);",
        'two.js': "exports.run = (vm) => vm['runInNewContext']('1');",
        'three.js': "exports.data = (cwd) => cwd + '/node_modules/data/one.json';",
        'four.js': "exports.text = 'runInNewContext is of node:vm';",
      },
      {
        entryTraces: [
          {
            id: '/route',
            assets: Object.fromEntries(traced.map((name) => [name, path.join(projectDir, name)])),
          },
        ],
      },
    );

    expect(code.app.trace.forbidden.get(String(/runInNewContext/u))).toStrictEqual([
      chunk('one.js'),
      chunk('two.js'),
    ]);
    expect(code.app.trace.importers?.get('vm')).toStrictEqual(new Set([chunk('one.js')]));
    expect(code.packageFiles.map(({ name }) => name)).toStrictEqual(['node_modules/data/one.json']);
  });

  it('are not in the Function where nothing in it asks for them', async () => {
    const { text, load } = await built(
      {
        'used.js':
          "exports.used = 'used'; if (process.env.NODE_ENV !== 'production') require('./dev.js');",
      },
      {
        patch: {
          projectDir,
          distDir,
          chunks: ['asked-by-none.js', 'dev.js', 'used.js'].map((name) => chunk(name)),
          instrumentation: undefined,
          wasm: [],
        },
      },
    );

    expect(load('used.js')).toStrictEqual({ used: 'used' });
    expect(text.split('(function(exports')).toHaveLength(2);
  });

  it('are compiled apart all the same where one of them does not compile, which the build names', async () => {
    const files = {
      'a.js': 'exports.a = 1;',
      'broken.js': 'exports.b = (;',
      'c.js': 'exports.c=1;',
    };

    await expect(built(files)).rejects.toThrow(/broken\.js/u);

    // Whichever of them are compiled together at first. The bundle they are asked for by is made
    // before any other, and is left to say what is wrong.
    const compiled = heldFiles.slice(1).filter((each) => !each.includes('broken.js'));

    expect(new Set(compiled.flat())).toStrictEqual(new Set(['a.js', 'c.js']));
  });

  it('are written the same whatever they are compiled with', async () => {
    const chunks = Array.from({ length: 12 }, (_, at) => {
      const asked = at % 2 === 0 ? "require('node:path')" : "require('counter').count";
      return [`chunk-${String(at)}.js`, `exports.at = () => [${String(at)}, ${asked}];`] as const;
    });
    await written({ 'node_modules/counter/index.js': 'exports.count = 1;' });
    const together = await built(Object.fromEntries(chunks));
    const bundles = held.length;
    // A comment is no part of what is written, and makes a batch of its own of each file it is in.
    const padding = `/*${'x'.repeat(BATCH_BYTES / 2)}*/`;
    const apart = await built(
      Object.fromEntries(
        chunks.map(([name, code], at) => [name, at < 4 ? `${padding}${code}` : code]),
      ),
    );

    expect(held.length - bundles).toBeGreaterThan(bundles);
    expect(apart.text).toBe(together.text);
  });

  it('keep the maps that lead back to them', async () => {
    const { code, text } = await built(
      {
        'one.js': "\n\nexports.one = () => { throw new Error('from one'); };",
        'two.js': "exports.two =\n  () => { throw new Error('from two'); };",
      },
      { sourceMaps: true },
    );
    const map = JSON.parse(await readFile(path.join(outDir, 'work/app-app.cjs.map'), 'utf8')) as {
      sources: string[];
    };
    const traced = new TraceMap(map as unknown as ConstructorParameters<typeof TraceMap>[0]);
    const placeOf = (needle: string) => {
      const before = text.slice(0, text.indexOf(needle)).split('\n');
      const { source, line } = originalPositionFor(traced, {
        line: before.length,
        column: before.at(-1)?.length ?? 0,
      });
      return { file: source === null ? null : path.basename(source), line };
    };

    expect(code.sourceMaps).toHaveLength(1);
    expect(placeOf('from one')).toStrictEqual({ file: 'one.js', line: 3 });
    expect(placeOf('from two')).toStrictEqual({ file: 'two.js', line: 2 });
    // The bundle's own modules, which are after them.
    expect(placeOf('chunks[name]')).toStrictEqual({ file: 'route.js', line: 2 });
  });

  it('are the entrypoints as well where webpack wrote them', async () => {
    const { load, text } = await built(
      { '161.js': '"use strict"; exports.id = 161; exports.modules = {};' },
      {
        patch: {
          bundler: 'webpack',
          projectDir,
          distDir,
          chunks: [chunk('161.js')],
          instrumentation: undefined,
          wasm: [],
        },
      },
    );

    expect(load('161.js')).toStrictEqual({ id: 161, modules: {} });
    expect(text.split('(function(exports,module')).toHaveLength(3);
  });
});

describe('which files of a build are compiled apart', () => {
  const server = path.join(path.sep, 'app', '.next', 'server');
  const file = (name: string): string => path.join(server, name);
  const patch = (given: Partial<PatchContext>): PatchContext => {
    return {
      projectDir: path.join(path.sep, 'app'),
      distDir: path.dirname(server),
      chunks: [],
      instrumentation: undefined,
      wasm: [],
      ...given,
    };
  };

  it('are the chunks, once each where two hold one code, and not the runtime that loads them', () => {
    const names = ['b.js', 'a.js', 'ssr/a.js', 'ssr/[turbopack]_runtime.js'];
    const chunks = names.map((name) => file(`chunks/${name}`));
    const copies = new Map([[file('chunks/ssr/a.js'), file('chunks/a.js')]]);

    expect(
      apartFrom(patch({ bundler: 'turbopack', chunks, copies }), [file('app/page.js')]),
    ).toStrictEqual([file('chunks/a.js'), file('chunks/b.js')]);
  });

  it('are the entrypoints too with webpack, which has its routes’ code in them', () => {
    const names = ['chunks/161.js', 'webpack-runtime.js', 'webpack-api-runtime.js'];
    const chunks = names.map((name) => file(name));
    const outside = path.join(path.sep, 'app', '.arkor', 'work', 'hook.js');

    // What the adapter wrote itself is not the build's: a hook it registers a route through, say.
    expect(
      apartFrom(patch({ bundler: 'webpack', chunks }), [file('app/page.js'), outside]),
    ).toStrictEqual([file('app/page.js'), file('chunks/161.js')]);
  });
});
