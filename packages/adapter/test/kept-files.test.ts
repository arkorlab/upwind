import { createHash, randomUUID } from 'node:crypto';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';
import type { InputOptions, Plugin } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { noteServerFiles } from '../src/build-notes.ts';
import { bundleDependencies } from '../src/dependencies.ts';
import { functionCode } from '../src/function-code.ts';
import type { BuildFunctionInput } from '../src/function.ts';
import type { NativeAddonEntryTrace } from '../src/native-addons.ts';
import { type PatchContext, PATCHES } from '../src/patches/index.ts';
import type { Patch } from '../src/patches/types.ts';
import { arkorWasmGlobal, WasmCollector, wasmModuleName } from '../src/wasm.ts';

/**
 * A server file is compiled once: the next build has what it came to, for as long as nothing it
 * came of has changed. Whatever a build keeps, the Function it makes is the one it would have made
 * with nothing kept, which is what the tests here compare it with.
 */

/** The files that were compiled by themselves, by name, since this was last emptied. */
const compiled = vi.hoisted((): string[] => []);
/** Where they are: the build's own, and the runtimes of Next.js that render its routes. */
const APART = ['server', 'next-server'].map((name) => `${path.sep}${name}${path.sep}`);

vi.mock(import('rolldown'), async (importOriginal) => {
  const original = await importOriginal();
  const watched = (options: InputOptions | undefined): Promise<unknown> => {
    // The bundle has one entry, and the files compiled apart are as many of another's.
    const apart = typeof options?.input === 'object';
    const watch: Plugin = {
      name: 'watch',
      transform(_code, id) {
        const isApart = apart && APART.some((directory) => id.includes(directory));
        if (isApart) compiled.push(path.basename(id));
        return null;
      },
    };
    return original.rolldown({ ...options, plugins: [options?.plugins, watch] });
  };
  return { ...original, rolldown: vi.fn(watched) as unknown as typeof original.rolldown };
});

/** The Function's code, as the runtime imports it: each route's module, by its id. */
interface AppModule {
  readonly entries: Readonly<Record<string, () => unknown>>;
}

/** The least WebAssembly there is with something to call, as a package writes it in its code. */
const ENGINE = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0]);

/** A text no build has reason to have, for a patch of the tests' own to find its file by. */
const PATCHED = 'patched by the test';

/** Where a project's compiled files are kept. */
function keptIn(project: string): string {
  return path.join(project, '.next/cache/upwind/files');
}

/** A module as Turbopack writes one, that is a copy of the OpenTelemetry API. */
function otelApi(id: number): string {
  return `module.exports=[${String(id)},(e,r)=>{r.exports={key:"opentelemetry.js.api."+${String(id)}}}];`;
}

/** Next.js's tracer, which reads the API from the copy with this id. */
function tracerOf(own: number): string {
  return `module.exports=[9,(a,b,c)=>{let d;try{d=a.r(${String(own)})}catch(b){d=a.r(96756)}let{context:l,propagation:m,trace:n,SpanStatusCode:o,SpanKind:p,ROOT_CONTEXT:q}=d;c.all=[l,m,n,o,p,q]}];`;
}

/** A package as Turbopack bundles it, that loads a file from beside itself through a loader it made. */
const BUNDLED_LOADER = `module.exports = [1, (e, t, r) => {
  const i = { get url() { return e.F("node_modules/bundled/lib/index.mjs"); } };
  const load = (0, e.i(2).createRequire)(i.url);
  e.s(["data", 0, () => load("../data.json")]);
}];`;

/** A map that says a file came from `source`. */
function mapTo(source: string): string {
  return JSON.stringify({ version: 3, sources: [source], names: [], mappings: 'AAAA' });
}

describe('the server files an earlier build compiled', () => {
  let root: string;
  let projectDir: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-kept-files-'));
    root = await realpath(temporary);
    projectDir = path.join(root, 'project');
    await written({
      'package.json': '{"name":"upwind-kept-files-fixture"}\n',
      '.next/package.json': '{"type":"commonjs"}\n',
      'node_modules/counter/package.json': '{"name":"counter","main":"index.js"}',
      'node_modules/counter/index.js': 'let count = 0; exports.next = () => (count += 1);',
    });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Writes files of the project, each by its path in it. */
  async function written(files: Readonly<Record<string, string>>, project = projectDir) {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(project, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    }
  }

  /** One build of these chunks, by name, with a route that requires the one it is asked for. */
  async function build(
    chunks: Readonly<Record<string, string>>,
    given: Partial<BuildFunctionInput> = {},
    project = projectDir,
  ) {
    const distDir = path.join(project, '.next');
    const outDir = path.join(project, '.arkor');
    const names = Object.keys(chunks);
    const loads = names.map(
      (name) => `${JSON.stringify(name)}: () => require('../chunks/${name}')`,
    );
    // As `next build` does, which writes what it wrote before all over again.
    await rm(path.join(distDir, 'server'), { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
    await mkdir(path.join(outDir, 'work'), { recursive: true });
    for (const [name, code] of Object.entries(chunks)) {
      await written({ [`.next/server/chunks/${name}`]: code }, project);
    }
    const route = `const chunks = { ${loads.join(', ')} };\nmodule.exports = (name) => chunks[name]();\n`;
    await written({ '.next/server/app/route.js': route }, project);
    const blobStore = new BlobStore(outDir);
    await blobStore.init();
    compiled.length = 0;
    const code = await functionCode(
      {
        kind: 'app',
        projectDir: project,
        outDir,
        entries: [{ id: '/route', filePath: path.join(distDir, 'server/app/route.js') }],
        edgeEntries: [],
        wasm: new WasmCollector(),
        manifests: [],
        runtimeManifest: '{}',
        cacheHostModule: undefined,
        blobs: [],
        files: [],
        blobStore,
        ...given,
        patch: {
          projectDir: project,
          distDir,
          chunks: names.map((name) => path.join(distDir, 'server/chunks', name)),
          instrumentation: undefined,
          wasm: [],
          ...given.patch,
        },
      },
      path.join(outDir, 'work'),
    );
    const text = await readFile(path.join(outDir, 'work/app-app.cjs'), 'utf8');
    return {
      /** What this build compiled itself. */
      compiled: [...new Set(compiled)].toSorted((a, b) => a.localeCompare(b)),
      text,
      record: bundleDependencies(project, distDir, code.app.trace),
      /** The WebAssembly it carries, by name. */
      wasm: code.wasm.map(({ module }) => module.name),
      /** Whether it carries the declarations a trace lists (`stray-declarations.ts`). */
      namesDeclarations: code.app.namesDeclarations,
      /** The files it carries of the packages it has a path into (`package-files.ts`). */
      packageFiles: code.packageFiles.map(({ name }) => name),
      async load(name: string): Promise<unknown> {
        // Under a name of its own: the next build writes over this one, and Node.js reads a file once.
        const file = path.join(root, `${randomUUID()}.cjs`);
        await writeFile(file, text);
        const { entries } = createRequire(import.meta.url)(file) as AppModule;
        const load = entries['/route']?.() as (name: string) => unknown;
        return load(name);
      },
    };
  }

  /** The same build with nothing kept, which keeps nothing for the next one either. */
  async function buildFromNothing(chunks: Readonly<Record<string, string>>) {
    await rm(keptIn(projectDir), { recursive: true });
    const built = await build(chunks);
    await rm(keptIn(projectDir), { recursive: true });
    return built;
  }

  /** What two builds of one application may not differ in. */
  function functionOf(built: Awaited<ReturnType<typeof build>>) {
    const { text, record, wasm, namesDeclarations, packageFiles } = built;
    return { text, record, wasm, namesDeclarations, packageFiles };
  }

  /** What the package `asks.js` asks for counts to, the first time it is asked. */
  async function counted(built: Awaited<ReturnType<typeof build>>): Promise<number> {
    const { next } = (await built.load('asks.js')) as { next: () => number };
    return next();
  }

  const CHUNKS = {
    'asks.js': "exports.next = () => require('counter').next();",
    'plain.js': 'exports.plain = 1;',
    'reads.js': "exports.sep = require('node:path').sep; exports.load = (name) => require(name);",
  };

  it('are not compiled again, and make the same Function', async () => {
    const first = await build(CHUNKS);
    const second = await build(CHUNKS);

    expect(first.compiled).toStrictEqual(['asks.js', 'plain.js', 'reads.js']);
    expect(second.compiled).toStrictEqual([]);
    expect(functionOf(second)).toStrictEqual(functionOf(first));
    // The record is of all of it: what is left to the runtime, and the load no bundler can follow.
    expect(second.record.externals).toStrictEqual(['node:path']);
    expect(second.record.dynamicRequires).toHaveLength(1);
    await expect(counted(second)).resolves.toBe(1);
  });

  it('are compiled again one by one, as each is changed', async () => {
    await build(CHUNKS);
    const changed = { ...CHUNKS, 'plain.js': 'exports.plain = 2;' };
    const built = await build(changed);
    const fromNothing = await buildFromNothing(changed);

    expect(built.compiled).toStrictEqual(['plain.js']);
    await expect(built.load('plain.js')).resolves.toStrictEqual({ plain: 2 });
    expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
  });

  it('are counted, for the command that runs the build to say', async () => {
    const notes = path.join(root, 'notes.jsonl');
    // Those of the tests before this one, which nobody asked for.
    noteServerFiles();
    vi.stubEnv(UPWIND_BUILD_NOTES_ENV, notes);
    await build(CHUNKS);
    noteServerFiles();
    await build({ ...CHUNKS, 'plain.js': 'exports.plain = 2;' });
    noteServerFiles();
    vi.unstubAllEnvs();
    const lines = (await readFile(notes, 'utf8')).trimEnd().split('\n');

    expect(lines.map((line) => JSON.parse(line) as unknown)).toStrictEqual([
      { serverFiles: { compiled: 3, reused: 0 } },
      { serverFiles: { compiled: 1, reused: 2 } },
    ]);
  });

  it('have the WebAssembly that was in them carried by every Function they are in', async () => {
    const chunks = {
      'engine.js': `exports.engine = '${ENGINE.toString('base64')}';`,
      'plain.js': 'exports.plain = 1;',
    };
    const name = wasmModuleName(createHash('sha256').update(ENGINE).digest('hex'));
    const first = await build(chunks);
    const second = await build(chunks);

    expect(second.compiled).toStrictEqual([]);
    expect(second.text).not.toContain(ENGINE.toString('base64'));
    expect(second.wasm).toStrictEqual([name]);
    expect(second.record.compiledWasmModules).toStrictEqual([
      { file: '.next/server/chunks/engine.js', module: name },
    ]);
    expect(functionOf(second)).toStrictEqual(functionOf(first));

    const without = await build({ ...chunks, 'engine.js': 'exports.engine = undefined;' });

    expect(without.wasm).toStrictEqual([]);
    expect(without.record.compiledWasmModules).toBeUndefined();
  });

  it('have the declarations they name carried as well', async () => {
    const chunks = {
      'opens.js': "exports.declares = (name) => name.endsWith('.d.mts');",
      'plain.js': 'exports.plain = 1;',
    };
    const first = await build(chunks);
    const second = await build(chunks);

    expect(second.compiled).toStrictEqual([]);
    expect(second.namesDeclarations).toBe(true);
    expect(functionOf(second)).toStrictEqual(functionOf(first));

    const without = await build({ 'plain.js': chunks['plain.js'] });

    expect(without.namesDeclarations).toBe(false);
  });

  it('have the code no Worker runs that is in them told of in every build', async () => {
    const chunks = {
      'runs.js': 'exports.run = (vm, code) => vm.runInNewContext(code);',
      'plain.js': 'exports.plain = 1;',
    };
    const first = await build(chunks);
    const second = await build(chunks);

    expect(second.compiled).toStrictEqual([]);
    expect(second.record.forbidden).toStrictEqual({
      '/runInNewContext/u': ['.next/server/chunks/runs.js'],
    });
    expect(functionOf(second)).toStrictEqual(functionOf(first));
  });

  it('have the files of the packages they name carried as well', async () => {
    const words = path.join(projectDir, 'node_modules/words/words.txt');
    await written({
      'node_modules/words/package.json': '{"name":"words"}',
      'node_modules/words/words.txt': 'one two',
    });
    const chunks = {
      'reads.js': "exports.at = require('node:path').resolve('node_modules/words/words.txt');",
      'plain.js': 'exports.plain = 1;',
    };
    const entryTraces: NativeAddonEntryTrace[] = [
      { id: '/route', assets: { 'node_modules/words/words.txt': words }, importers: [] },
    ];
    const first = await build(chunks, { entryTraces });
    const second = await build(chunks, { entryTraces });

    expect(second.compiled).toStrictEqual([]);
    expect(second.packageFiles).toStrictEqual(['node_modules/words/words.txt']);
    expect(functionOf(second)).toStrictEqual(functionOf(first));

    const without = await build({ 'plain.js': chunks['plain.js'] }, { entryTraces });

    expect(without.packageFiles).toStrictEqual([]);
  });

  it('are gone from the Function with the route that had them', async () => {
    await build(CHUNKS);
    const built = await build({ 'asks.js': CHUNKS['asks.js'], 'reads.js': CHUNKS['reads.js'] });

    expect(built.compiled).toStrictEqual([]);
    expect(built.text).not.toContain('exports.plain');
    expect(built.record.buildOutput.map(({ file }) => path.basename(file))).toStrictEqual([
      'route.js',
      'asks.js',
      'reads.js',
    ]);
  });

  it('are the same in another checkout of the project, which has another path', async () => {
    const first = await build(CHUNKS);
    const other = path.join(root, 'elsewhere/checkout');
    await cp(projectDir, other, { recursive: true });
    const moved = await build(CHUNKS, {}, other);

    expect(moved.compiled).toStrictEqual([]);
    expect(functionOf(moved)).toStrictEqual(functionOf(first));
  });

  describe('are compiled again where the modules they ask for', () => {
    const asking = {
      'asks.js': `exports.load = () => require('added');`,
      'tries.js': `try { exports.added = require('added'); } catch { exports.added = undefined; }`,
      'plain.js': 'exports.plain = 1;',
    };
    const added = {
      'node_modules/added/package.json': '{"name":"added","main":"index.js"}',
      'node_modules/added/index.js': "module.exports = 'added';",
    };

    it('have been installed since', async () => {
      const before = await build(asking);
      await written(added);
      const built = await build(asking);
      const fromNothing = await buildFromNothing(asking);

      expect(before.record.unresolved).toStrictEqual(['added']);
      expect(built.compiled).toStrictEqual(['asks.js', 'tries.js']);
      expect(built.record.unresolved).toStrictEqual([]);
      await expect(built.load('tries.js')).resolves.toStrictEqual({ added: 'added' });
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
    });

    it('have been removed since', async () => {
      await written(added);
      await build(asking);
      await rm(path.join(projectDir, 'node_modules/added'), { recursive: true });
      const built = await build(asking);
      const fromNothing = await buildFromNothing(asking);

      expect(built.compiled).toStrictEqual(['asks.js', 'tries.js']);
      // Asked for where nothing catches its absence, which the build then tells of.
      expect(built.record.unresolved).toStrictEqual(['added']);
      await expect(built.load('tries.js')).resolves.toStrictEqual({ added: undefined });
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
    });

    it('but not where only what is in them has changed, which the bundle reads itself', async () => {
      await build(CHUNKS);
      await written({ 'node_modules/counter/index.js': 'exports.next = () => 42;' });
      const built = await build(CHUNKS);
      const fromNothing = await buildFromNothing(CHUNKS);

      expect(built.compiled).toStrictEqual([]);
      await expect(counted(built)).resolves.toBe(42);
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
    });

    it('and report the ones nobody installed in every build', async () => {
      const first = await build(asking);
      const second = await build(asking);

      expect(second.compiled).toStrictEqual([]);
      expect(second.record.unresolved).toStrictEqual(['added']);
      expect(second.record.importedBy).toStrictEqual({
        added: ['.next/server/chunks/asks.js'],
      });
      expect(functionOf(second)).toStrictEqual(functionOf(first));
    });
  });

  it('are compiled again where a package they import is linked, or no longer', async () => {
    const id = 'esm-package-1bee965fe4e3c79d';
    const chunks = {
      'imports.js': `module.exports = [1, (e) => e.y("${id}")];`,
      'plain.js': 'exports.plain = 1;',
    };
    await written({
      [`.next/node_modules/${id}/package.json`]: '{"name":"esm-package","type":"module"}',
      [`.next/node_modules/${id}/index.js`]: 'export const linked = true;',
    });
    const linked = await build(chunks);
    const again = await build(chunks);
    await rm(path.join(projectDir, '.next/node_modules'), { recursive: true });
    const unlinked = await build(chunks);

    // Named for the module it is carried as, which only a package that is linked is.
    expect(linked.text).toContain(`${id}/index.mjs`);
    expect(again.compiled).toStrictEqual([]);
    expect(functionOf(again)).toStrictEqual(functionOf(linked));
    expect(unlinked.compiled).toStrictEqual(['imports.js']);
    expect(unlinked.text).not.toContain(`${id}/index.mjs`);
  });

  it('are compiled again where the tracer has another module for the OpenTelemetry API', async () => {
    const chunks = {
      'api.js': otelApi(32_528),
      'other.js': otelApi(11),
      'tracer.js': tracerOf(32_528),
    };
    const first = await build(chunks);
    const moved = { ...chunks, 'tracer.js': tracerOf(11) };
    const built = await build(moved);
    const fromNothing = await buildFromNothing(moved);

    expect(first.text.split('opentelemetry.js.api.')).toHaveLength(2);
    // Neither copy has changed: which of them the tracer reads has.
    expect(built.compiled).toStrictEqual(['api.js', 'other.js', 'tracer.js']);
    expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
  });

  describe('are compiled again where what a patch wrote into them', () => {
    const patches = PATCHES as Patch[];
    const chunks = {
      'patched.js': `exports.what = '${PATCHED}';`,
      'plain.js': 'exports.plain = 1;',
    };

    /** Has a patch of the test's own write this into the chunks that ask for it, where they are its. */
    function withPatch(
      textFor: (ctx: PatchContext) => string,
      isIts: (ctx: PatchContext) => boolean = () => true,
    ): void {
      patches.push({
        name: 'of-the-test',
        target: /\/server\/chunks\/.*\.js$/u,
        matchesFile: (_file, ctx) => isIts(ctx),
        marker: (source) => source.includes(PATCHED),
        reaches: ['build-output'],
        apply: (source, _file, ctx) => {
          return {
            contents: source.replace(PATCHED, () => textFor(ctx)),
            edits: 1,
            notes: ['written'],
          };
        },
      });
    }

    afterEach(() => {
      const at = patches.findIndex(({ name }) => name === 'of-the-test');
      if (at !== -1) patches.splice(at, 1);
    });

    it('was read out of a part of the build that is now another', async () => {
      const [one = '', another = ''] = ['a', 'b'].map((digit) => arkorWasmGlobal(digit.repeat(64)));
      const patch = { wasm: [{ chunkPath: 'a.wasm', global: one }] } as unknown as PatchContext;
      withPatch(({ wasm }) => wasm[0]?.global ?? 'no WebAssembly');
      const first = await build(chunks, { patch });
      const same = await build(chunks, { patch });
      const other = await build(chunks, {
        patch: { ...patch, wasm: [{ chunkPath: 'a.wasm', global: another }] },
      });

      expect(same.compiled).toStrictEqual([]);
      expect(functionOf(same)).toStrictEqual(functionOf(first));
      expect(same.record.patches).toStrictEqual([
        {
          patch: 'of-the-test',
          file: '.next/server/chunks/patched.js',
          edits: 1,
          notes: ['written'],
        },
      ]);
      expect(other.compiled).toContain('patched.js');
      await expect(other.load('patched.js')).resolves.toStrictEqual({ what: another });
    });

    it('was read out of a part no key says, in every build', async () => {
      withPatch((ctx) => `${String(ctx.chunks.length)} chunks`);
      const first = await build(chunks);
      const second = await build({ ...chunks, 'more.js': 'exports.more = 1;' });

      await expect(first.load('patched.js')).resolves.toStrictEqual({ what: '2 chunks' });
      expect(second.compiled).toStrictEqual(['more.js', 'patched.js']);
      await expect(second.load('patched.js')).resolves.toStrictEqual({ what: '3 chunks' });
    });

    it('was nothing, for want of a part that this build has', async () => {
      const workflowEngine = { quickjs: 'theEngine', extensions: {} };
      const engine = { workflowEngine } as unknown as PatchContext;
      withPatch(
        (ctx) => String(ctx.workflowEngine?.quickjs),
        (ctx) => ctx.workflowEngine !== undefined,
      );
      const without = await build(chunks);
      const same = await build(chunks);
      const given = await build(chunks, { patch: engine });
      const again = await build(chunks, { patch: engine });

      await expect(without.load('patched.js')).resolves.toStrictEqual({ what: PATCHED });
      expect(same.compiled).toStrictEqual([]);
      expect(given.compiled).toContain('patched.js');
      await expect(given.load('patched.js')).resolves.toStrictEqual({ what: 'theEngine' });
      expect(again.compiled).toStrictEqual([]);
      expect(functionOf(again)).toStrictEqual(functionOf(given));
    });

    it('was nothing, because of a part no key says', async () => {
      withPatch(
        (ctx) => `${String(ctx.chunks.length)} chunks`,
        (ctx) => ctx.chunks.length > 2,
      );
      const first = await build(chunks);
      const second = await build({ ...chunks, 'more.js': 'exports.more = 1;' });

      await expect(first.load('patched.js')).resolves.toStrictEqual({ what: PATCHED });
      await expect(second.load('patched.js')).resolves.toStrictEqual({ what: '3 chunks' });
    });
  });

  it('are compiled in every build where the native addons’ analysis has to read them', async () => {
    const binary = path.join(projectDir, 'node_modules/addon/addon.node');
    await written({
      'node_modules/addon/package.json': '{"name":"addon","main":"addon.node"}',
      'node_modules/addon/addon.node': '',
    });
    const chunks = {
      'loads.js': "exports.load = () => require('addon/addon.node');",
      'plain.js': 'exports.plain = 1;',
    };
    const importer = path.join(projectDir, '.next/server/chunks/loads.js');
    const entryTraces: NativeAddonEntryTrace[] = [
      { id: '/route', assets: { 'node_modules/addon/addon.node': binary }, importers: [importer] },
    ];
    await build(chunks, { entryTraces });
    const second = await build(chunks, { entryTraces });

    expect(second.compiled).toStrictEqual(['loads.js']);
  });

  it('are compiled in every build where a package in them loads what is beside it', async () => {
    const chunks = { 'bundled.js': BUNDLED_LOADER, 'plain.js': 'exports.plain = 1;' };
    const before = await build(chunks);
    await written({ 'node_modules/bundled/data.json': '{"found":"beside it"}' });
    const built = await build(chunks);
    await rm(path.join(projectDir, 'node_modules/bundled'), { recursive: true });
    const after = await build(chunks);

    expect(built.compiled).toStrictEqual(['bundled.js']);
    expect(built.text).toContain('beside it');
    expect(after.compiled).toStrictEqual(['bundled.js']);
    expect(functionOf(after)).toStrictEqual(functionOf(before));
  });

  it('keep their maps, and are compiled again where the map beside them is another', async () => {
    const chunks = {
      'mapped.js': 'exports.mapped = () => 1;\n//# sourceMappingURL=mapped.js.map',
      'plain.js': 'exports.plain = 1;',
    };
    const map = path.join(projectDir, '.next/maps/mapped.js.map');
    /** The build with this map of the one chunk, and the sources of the map it writes. */
    const withMap = async (source: string) => {
      await written({ '.next/maps/mapped.js.map': mapTo(source) });
      const built = await build(chunks, {
        sourceMaps: true,
        keptMaps: {
          mapFor(chunk) {
            const file = path.basename(chunk) === 'mapped.js' ? map : undefined;
            return { seen: file !== undefined, file, origin: file };
          },
        },
      });
      const text = await readFile(path.join(projectDir, '.arkor/work/app-app.cjs.map'), 'utf8');
      const { sources } = JSON.parse(text) as { sources: string[] };
      return { ...built, sources: sources.map((each) => path.basename(each)) };
    };
    const first = await withMap('one.ts');
    const second = await withMap('one.ts');

    expect(first.sources).toContain('one.ts');
    expect(second.compiled).toStrictEqual([]);
    expect(second.sources).toStrictEqual(first.sources);
    expect(functionOf(second)).toStrictEqual(functionOf(first));

    const third = await withMap('two.ts');

    expect(third.compiled).toStrictEqual(['mapped.js']);
    expect(third.sources).toContain('two.ts');
    // And a build that carries no maps has code without them, compiled for it.
    await expect(build(chunks)).resolves.toMatchObject({ compiled: ['mapped.js', 'plain.js'] });
  });

  describe('and the runtimes of Next.js that render its routes', () => {
    const runtime = 'app-route-turbo.runtime.prod.js';
    const other = 'app-page-turbo.runtime.prod.js';
    const chunks = {
      'plain.js': 'exports.plain = 1;',
      'renders.js': `module.exports = require('next/dist/compiled/next-server/${runtime}');`,
    };
    /** What Next.js traced of the route: the runtime it loads, and one that it may. */
    let entryTraces: NativeAddonEntryTrace[];

    beforeEach(async () => {
      const next = path.dirname(createRequire(import.meta.url).resolve('next/package.json'));
      await symlink(next, path.join(projectDir, 'node_modules/next'));
      const directory = path.join(await realpath(next), 'dist/compiled/next-server');
      const assets = { runtime: path.join(directory, runtime), other: path.join(directory, other) };
      entryTraces = [{ id: '/route', assets, importers: [] }];
    });

    it('are compiled once, whichever Function has them', async () => {
      const first = await build(chunks, { entryTraces });

      // Begun before the bundle asks for it, and not again then.
      expect(compiled.filter((name) => name === runtime)).toHaveLength(1);

      const second = await build(chunks, { entryTraces });
      const another = await build({ 'renders.js': chunks['renders.js'] }, { entryTraces });

      // The route's own, and not the one that only a page is rendered by.
      expect(first.compiled).toStrictEqual([runtime, 'plain.js', 'renders.js']);
      expect(second.compiled).toStrictEqual([]);
      expect(functionOf(second)).toStrictEqual(functionOf(first));
      expect(another.compiled).toStrictEqual([]);
      await expect(second.load('renders.js')).resolves.toHaveProperty('AppRouteRouteModule');

      // Patched as they are in the bundle, and what each patch did is in the record all the same.
      const patches = second.record.patches.filter(({ file }) => file.endsWith(runtime));

      expect(patches.map(({ patch }) => patch)).toContain('cache-handlers');
    });

    it('are in no record of a Function that does not ask for them after all', async () => {
      const asking = { 'plain.js': chunks['plain.js'] };
      const first = await build(asking, { entryTraces });
      const second = await build(asking, { entryTraces });
      const without = await build(asking);

      expect(first.compiled).toStrictEqual([runtime, 'plain.js']);
      expect(second.compiled).toStrictEqual([]);
      expect(functionOf(first)).toStrictEqual(functionOf(without));
      expect(functionOf(second)).toStrictEqual(functionOf(without));
    });

    it('load the cache handlers of the application, of the build that has them', async () => {
      const handlers = path.join(projectDir, 'handlers.cjs');
      await written({ 'handlers.cjs': "exports.load = async () => 'the handler';" });
      await build(chunks, { entryTraces });
      const patch = { cacheHandlers: handlers } as PatchContext;
      const built = await build(chunks, { entryTraces, patch });
      const after = await build(chunks, { entryTraces });

      expect(built.compiled).toContain(runtime);
      expect(built.text).toContain('the handler');
      expect(after.compiled).toStrictEqual([]);
      expect(after.text).not.toContain('the handler');
    });
  });

  it('are compiled again where what was kept of them cannot be read', async () => {
    const first = await build(CHUNKS);
    const kept = await readdir(keptIn(projectDir));
    for (const name of kept) await writeFile(path.join(keptIn(projectDir), name), '{"key":');
    const built = await build(CHUNKS);

    expect(built.compiled).toStrictEqual(['asks.js', 'plain.js', 'reads.js']);
    expect(functionOf(built)).toStrictEqual(functionOf(first));
    await expect(build(CHUNKS)).resolves.toMatchObject({ compiled: [] });
  });

  it('are left to the bundle where they cannot be compiled apart, in every build', async () => {
    const chunks = { ...CHUNKS, 'module.js': 'export const exported = 1;' };
    const first = await build(chunks);
    const second = await build(chunks);

    expect(second.compiled).toStrictEqual(['module.js']);
    await expect(second.load('module.js')).resolves.toMatchObject({ exported: 1 });
    expect(functionOf(second)).toStrictEqual(functionOf(first));
  });

  it('fail the build with the message they always failed it with', async () => {
    await build(CHUNKS);

    await expect(build({ ...CHUNKS, 'broken.js': 'exports.b = (;' })).rejects.toThrow(
      /broken\.js/u,
    );
  });
});
