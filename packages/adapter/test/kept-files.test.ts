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
 * A server file is compiled once, and the modules that the files ask for are bundled once: the next
 * build has what each came to, for as long as nothing it came of has changed. Whatever a build keeps,
 * the Function it makes is the one it would have made with nothing kept, which is what the tests here
 * compare it with.
 */

/** The files that were compiled by themselves, by name, since this was last emptied. */
const compiled = vi.hoisted((): string[] => []);
/** And those that the bundle around them was made of. */
const bundled = vi.hoisted((): string[] => []);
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
        if (!apart && path.isAbsolute(id)) bundled.push(path.basename(id));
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

/** The patches of every bundle, for a test to have one of its own among them. */
const OWN_PATCHES = PATCHES as Patch[];

/** Has a patch of the test's own write this into the files that ask for it, where they are its. */
function withPatch(
  textFor: (ctx: PatchContext) => string,
  isIts: (ctx: PatchContext) => boolean = () => true,
): void {
  OWN_PATCHES.push({
    name: 'of-the-test',
    target: /\/(?:server\/chunks|node_modules)\/.*\.js$/u,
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

/** What a Function carries a WebAssembly module as. */
function moduleNameOf(bytes: Buffer): string {
  return wasmModuleName(createHash('sha256').update(bytes).digest('hex'));
}

/** A native addon of a project's, and a route that has it in its trace. */
const ADDON = 'node_modules/addon/addon.node';
function tracing(project: string): Partial<BuildFunctionInput> {
  const assets = { [ADDON]: path.join(project, ADDON) };
  return { entryTraces: [{ id: '/route', assets }] satisfies NativeAddonEntryTrace[] };
}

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
    const at = OWN_PATCHES.findIndex(({ name }) => name === 'of-the-test');
    if (at !== -1) OWN_PATCHES.splice(at, 1);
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
    bundled.length = 0;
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
      /** What it bundled around them, which is nothing where it had the bundle of an earlier build. */
      bundled: [...new Set(bundled)],
      text,
      record: bundleDependencies(project, distDir, code.app.trace),
      /** The WebAssembly it carries, by name. */
      wasm: code.wasm.map(({ module }) => module.name),
      /** Whether it carries the declarations a trace lists (`stray-declarations.ts`). */
      namesDeclarations: code.app.namesDeclarations,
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
  async function buildFromNothing(
    chunks: Readonly<Record<string, string>>,
    given?: Partial<BuildFunctionInput>,
  ) {
    await rm(keptIn(projectDir), { recursive: true });
    const built = await build(chunks, given);
    await rm(keptIn(projectDir), { recursive: true });
    return built;
  }

  /** What two builds of one application may not differ in. */
  function functionOf(built: Awaited<ReturnType<typeof build>>) {
    const { text, record, wasm, namesDeclarations } = built;
    return { text, record, wasm, namesDeclarations };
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
    expect(first.bundled).toContain('index.js');
    expect(second.compiled).toStrictEqual([]);
    expect(second.bundled).toStrictEqual([]);
    expect(functionOf(second)).toStrictEqual(functionOf(first));
    // The record is of all of it: what is left to the runtime, and the load no bundler can follow.
    expect(second.record.externals).toStrictEqual(['node:path']);
    expect(second.record.dynamicRequires).toHaveLength(1);
    await expect(counted(second)).resolves.toBe(1);
  });

  it('reuses webpack chunks without an image import across identical builds', async () => {
    const patch = { bundler: 'webpack' } as PatchContext;
    const first = await build(CHUNKS, { patch });
    const same = await build(CHUNKS, { patch });

    expect(first.compiled).toStrictEqual(['asks.js', 'plain.js', 'reads.js', 'route.js']);
    expect(same.compiled).toStrictEqual([]);
    expect(functionOf(same)).toStrictEqual(functionOf(first));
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
    await rm(projectDir, { recursive: true });
    const moved = await build(CHUNKS, {}, other);

    expect(moved.compiled).toStrictEqual([]);
    expect(moved.bundled).toStrictEqual([]);
    expect(functionOf(moved)).toStrictEqual(functionOf(first));
  });

  describe('and the bundle of what they ask for', () => {
    beforeEach(async () => {
      await written({ 'node_modules/counter/other.js': 'exports.next = () => 7;' });
    });

    it('is not made again for a file that asks for the same modules', async () => {
      const changed = { ...CHUNKS, 'plain.js': "exports.plain = 'another page';" };
      await build(CHUNKS);
      const built = await build(changed);
      const fromNothing = await buildFromNothing(changed);

      expect(built.compiled).toStrictEqual(['plain.js']);
      expect(built.bundled).toStrictEqual([]);
      await expect(built.load('plain.js')).resolves.toStrictEqual({ plain: 'another page' });
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
    });

    it.each<{
      where: string;
      chunks?: Readonly<Record<string, string>>;
      files?: Readonly<Record<string, string>>;
      count: number;
    }>([
      {
        where: 'a file asks for another module',
        chunks: { 'asks.js': "exports.next = () => require('counter/other.js').next();" },
        count: 7,
      },
      {
        where: 'a file asks for one more',
        chunks: { 'plain.js': "exports.plain = require('counter/other.js');" },
        count: 1,
      },
      {
        where: 'a file of a package has changed',
        files: { 'node_modules/counter/index.js': 'exports.next = () => 42;' },
        count: 42,
      },
      {
        where: 'a package says something else of its files',
        files: { 'node_modules/counter/package.json': '{"name":"counter","main":"other.js"}' },
        count: 7,
      },
      {
        where: 'a package is installed nearer than the one it has',
        files: {
          '.next/node_modules/counter/package.json': '{"name":"counter","main":"index.js"}',
          '.next/node_modules/counter/index.js': 'exports.next = () => 9;',
        },
        count: 9,
      },
      {
        where: 'the application has another file',
        chunks: { 'more.js': "exports.more = require('counter/other.js');" },
        count: 1,
      },
    ])('is made again where $where', async ({ chunks = {}, files = {}, count }) => {
      const changed = { ...CHUNKS, ...chunks };
      await build(CHUNKS);
      await written(files);
      const built = await build(changed);
      const again = await build(changed);
      const fromNothing = await buildFromNothing(changed);

      expect(built.bundled).toContain('route.js');
      expect(again.bundled).toStrictEqual([]);
      await expect(counted(built)).resolves.toBe(count);
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
      expect(functionOf(again)).toStrictEqual(functionOf(fromNothing));
    });

    it.each<{ what: string; given: (project: string) => Partial<BuildFunctionInput> }>([
      { what: 'kind of Function', given: () => ({ kind: 'workflow', name: 'app' }) },
      { what: 'preview data', given: () => ({ previewData: false }) },
      { what: 'repository', given: (project) => ({ repoRoot: path.dirname(project) }) },
      {
        what: 'route',
        given: (project) => {
          const filePath = path.join(project, '.next/server/app/route.js');
          return { entries: [{ id: '/other', filePath }] };
        },
      },
      {
        what: 'registration of a route',
        given: (project) => {
          const filePath = path.join(project, '.next/server/app/route.js');
          const registration = path.join(project, 'registers.cjs');
          return { entries: [{ id: '/route', filePath, registration }] };
        },
      },
      {
        what: 'library beside the code',
        given: (project) => {
          const name = 'node_modules/typescript/lib/lib.d.ts';
          return { files: [{ name, filePath: path.join(project, name) }] };
        },
      },
      {
        what: 'bundler',
        given: () => ({ patch: { bundler: 'webpack' } as PatchContext }),
      },
      {
        what: 'instrumentation hook',
        given: (project) => {
          const instrumentation = path.join(project, 'registers.cjs');
          return { patch: { instrumentation } as PatchContext };
        },
      },
      {
        what: 'cache handlers',
        given: (project) => {
          const cacheHandlers = path.join(project, 'registers.cjs');
          return { patch: { cacheHandlers } as PatchContext };
        },
      },
      {
        what: 'WebAssembly',
        given: () => {
          const wasm = [{ chunkPath: 'a.wasm', global: arkorWasmGlobal('a'.repeat(64)) }];
          return { patch: { wasm } as unknown as PatchContext };
        },
      },
      {
        what: 'workflow engine',
        given: () => {
          const workflowEngine = { quickjs: 'theEngine', extensions: {} };
          return { patch: { workflowEngine } as unknown as PatchContext };
        },
      },
      {
        what: 'copy of a chunk',
        given: (project) => {
          const chunks = path.join(project, '.next/server/chunks');
          const copies = new Map([[path.join(chunks, 'plain.js'), path.join(chunks, 'asks.js')]]);
          return { patch: { copies } as unknown as PatchContext };
        },
      },
      { what: 'native addon in its traces', given: (project) => tracing(project) },
    ])('is another for a Function with another $what', async ({ given }) => {
      await written({
        'registers.cjs': 'exports.register = () => undefined;',
        'node_modules/typescript/lib/lib.d.ts': '',
      });
      const input = given(projectDir);
      await build(CHUNKS);
      const built = await build(CHUNKS, input);
      const again = await build(CHUNKS, input);
      const fromNothing = await buildFromNothing(CHUNKS, input);

      expect(built.bundled).not.toStrictEqual([]);
      expect(again.bundled).toStrictEqual([]);
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
      expect(functionOf(again)).toStrictEqual(functionOf(fromNothing));
    });

    it.each<{ part: string; other: (chunks: string) => Partial<PatchContext> }>([
      { part: 'the bundler', other: () => ({ bundler: 'turbopack' }) },
      {
        part: 'the chunks there are',
        other(chunks) {
          const names = ['asks.js', 'plain.js', 'unasked.js'];
          return { chunks: names.map((name) => path.join(chunks, name)) };
        },
      },
      {
        part: 'which chunks are copies',
        other(chunks) {
          const copy = path.join(chunks, 'unasked.js');
          return { copies: new Map([[copy, path.join(chunks, 'plain.js')]]) };
        },
      },
    ])('is another where a patch wrote $part into a package', async ({ other }) => {
      const chunks = { 'asks.js': "exports.asks = require('patched');", 'plain.js': '' };
      const patch = other(path.join(projectDir, '.next/server/chunks')) as PatchContext;
      withPatch(({ bundler, chunks: all, copies }) => String([bundler, all.length, copies?.size]));
      await written({
        'node_modules/patched/package.json': '{"name":"patched","main":"index.js"}',
        'node_modules/patched/index.js': `module.exports = '${PATCHED}';`,
      });
      const first = await build(chunks);
      const same = await build(chunks);
      const built = await build(chunks, { patch });
      const fromNothing = await buildFromNothing(chunks, { patch });

      expect(same.bundled).toStrictEqual([]);
      expect(built.bundled).toContain('index.js');
      expect(built.text).not.toBe(first.text);
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
    });

    describe('where a package imports WebAssembly', () => {
      const chunks = { 'engine.js': "module.exports = require('engine');" };
      const engine = 'node_modules/engine/engine.wasm';

      beforeEach(async () => {
        await written({
          'node_modules/engine/package.json': '{"name":"engine","main":"index.js"}',
          'node_modules/engine/index.js': "exports.load = () => import('./engine.wasm?module');",
        });
        await writeFile(path.join(projectDir, engine), ENGINE);
      });

      /** What a Function is given whose traces name it. */
      async function offered(): Promise<Partial<BuildFunctionInput>> {
        const wasm = new WasmCollector();
        await wasm.offer(path.join(projectDir, engine));
        return { wasm };
      }

      it('has it carried by a Function that did not make the bundle again', async () => {
        const first = await build(chunks, await offered());
        const second = await build(chunks, await offered());

        expect(first.wasm).toStrictEqual([moduleNameOf(ENGINE)]);
        expect(second.bundled).toStrictEqual([]);
        expect(functionOf(second)).toStrictEqual(functionOf(first));
      });

      it('is made again where it is another', async () => {
        // The same with a section of its own, which says nothing.
        const other = Buffer.concat([ENGINE, Buffer.from([0, 2, 1, 120])]);
        await build(chunks, await offered());
        await writeFile(path.join(projectDir, engine), other);
        const built = await build(chunks, await offered());
        const fromNothing = await buildFromNothing(chunks, await offered());

        expect(built.bundled).toContain('index.js');
        expect(built.wasm).toStrictEqual([moduleNameOf(other)]);
        expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
      });

      it('is refused as it always was where no trace names it any more', async () => {
        await build(chunks, await offered());

        await expect(build(chunks)).rejects.toThrow(/engine\.wasm/u);
      });

      it('is not carried once no file asks for it, whatever the kept bundle asks', async () => {
        const asking = { 'engine.js': "exports.load = () => import('engine/engine.wasm?module');" };
        const first = await build(asking, await offered());
        const second = await build({ 'engine.js': 'exports.load = 0;' }, await offered());

        expect(first.wasm).toStrictEqual([moduleNameOf(ENGINE)]);
        expect(second.wasm).toStrictEqual([]);
      });
    });

    it('is made in every build where a package looks for its modules on disk', async () => {
      const chunks = { 'words.js': "module.exports = require('words');" };
      await written({
        'node_modules/words/package.json': '{"name":"words","main":"index.js"}',
        'node_modules/words/index.js': "exports.word = (name) => require('./all/' + name + '.js');",
        'node_modules/words/all/hello.js': "module.exports = 'hello';",
      });
      const first = await build(chunks);
      const second = await build(chunks);
      await written({ 'node_modules/words/all/bye.js': "module.exports = 'bye';" });
      const third = await build(chunks);

      expect(second.bundled).toContain('hello.js');
      expect(functionOf(second)).toStrictEqual(functionOf(first));
      expect(third.bundled).toContain('bye.js');
    });

    it('is made in every build where one of its modules needs a native addon', async () => {
      const chunks = { 'loads.js': "exports.load = () => require('addon');" };
      const loader = [
        "exports.load = () => { throw new Error('Failed to load native binding'); };",
        'exports.load();',
      ].join('\n');
      await written({
        'node_modules/addon/package.json': '{"name":"addon","main":"index.js"}',
        'node_modules/addon/index.js': loader,
      });
      const first = await build(chunks);
      const second = await build(chunks);

      expect(second.bundled).toContain('index.js');
      expect(functionOf(second)).toStrictEqual(functionOf(first));
    });

    it('is made again once a file of the application needs one', async () => {
      const loader = "exports.load = () => { throw new Error('Failed to load native binding'); };";
      const changed = { ...CHUNKS, 'plain.js': loader };
      await build(CHUNKS);
      const built = await build(changed);
      const fromNothing = await buildFromNothing(changed);

      expect(built.bundled).toContain('route.js');
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
    });

    it('is not made again for the native addon of a package that nothing in it loads', async () => {
      const chunks = {
        'asks.js': "exports.asked = require('speaks').name;",
        // Read as an analysis of addons reads it, which `process` could be loading one by.
        'plain.js': 'const own = process; exports.plain = own.title;',
      };
      await written({
        [ADDON]: '',
        'node_modules/speaks/package.json': '{"name":"speaks","main":"index.js"}',
        'node_modules/speaks/index.js': 'const own = process; exports.name = own.title;',
      });
      const first = await build(chunks, tracing(projectDir));
      const second = await build(chunks, tracing(projectDir));

      expect(first.bundled).toContain('index.js');
      expect(second.compiled).toStrictEqual([]);
      expect(second.bundled).toStrictEqual([]);
      expect(functionOf(second)).toStrictEqual(functionOf(first));
    });

    it.each([
      { where: 'loads one in some route', condition: "process.platform === 'none-there-is'" },
      { where: 'was looked at for one that it never loads', condition: 'false' },
    ])('is made in every build where a module of it $where', async ({ condition }) => {
      const chunks = { 'asks.js': "exports.asked = require('may').name;" };
      const code = `if (${condition}) require('../addon/addon.node');\nexports.name = 'may';`;
      await written({
        [ADDON]: '',
        'node_modules/may/package.json': '{"name":"may","main":"index.js"}',
        'node_modules/may/index.js': code,
      });
      const first = await build(chunks, tracing(projectDir));
      const second = await build(chunks, tracing(projectDir));

      expect(second.bundled).toContain('index.js');
      expect(functionOf(second)).toStrictEqual(functionOf(first));
    });

    it('is made again for a file that spells what stands for one, which is refused', async () => {
      const marker = "exports.load = () => __UPWIND_NATIVE_CAPABILITY__('one');";
      await build(CHUNKS);

      await expect(build({ ...CHUNKS, 'plain.js': marker })).rejects.toThrow(/native capability/u);
    });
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
      // Asked for where nothing catches its absence, which the audit then refuses the Function for.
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
    const chunks = {
      'patched.js': `exports.what = '${PATCHED}';`,
      'plain.js': 'exports.plain = 1;',
    };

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

  it('rechecks the Workflow SDK’s shared node:vm import when another chunk starts using it', async () => {
    const sdk = {
      'vm.js': 'module.exports=[81543,(a,b,c)=>{b.exports=a.x("node:vm",()=>require("node:vm"))}];',
      'registry.js':
        'module.exports=[29868,a=>{"use strict";var b=a.i(81543);a.s(["r",0,n=>new b.Script("globalThis.__private_workflows?.get("+n+")")])}];',
    };
    const application = {
      ...sdk,
      'templates.js':
        'module.exports=[555,(a,b,c)=>{let d=a.r(81543);b.exports=e=>new d.Script(e).runInThisContext()}];',
    };
    const first = await build(sdk);
    const changed = await build(application);
    const cold = await buildFromNothing(application);

    expect(first.record.stubs).toContain('node:vm');
    expect(changed.record.externals).toContain('node:vm');
    expect(changed.compiled).toContain('vm.js');
    expect(functionOf(changed)).toStrictEqual(functionOf(cold));
  });

  it('rechecks bundled package loaders whose targets can appear between builds', async () => {
    const chunks = {
      'loads.js': `const m = { get url() { return a.F("node_modules/counter/index.js") } };
        const load = require('node:module').createRequire(m.url);
        exports.load = () => load('./extra.js');`,
      'plain.js': 'exports.plain = 1;',
    };
    await build(chunks);
    await written({ 'node_modules/counter/extra.js': 'module.exports = 42;' });
    const second = await build(chunks);

    expect(second.compiled).toStrictEqual(['loads.js']);
    expect(functionOf(second)).toStrictEqual(functionOf(await buildFromNothing(chunks)));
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
    // What is in a map comes of more files than the bundle is made of.
    expect(second.bundled).toContain('route.js');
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

  describe('and the middleware’s, which has React alone of the page runtime', () => {
    const runtime = 'next/dist/compiled/next-server/app-page-turbo.runtime.prod.js';
    const given = { kind: 'middleware', name: 'app' } as const;
    /** A chunk that reads this of the runtime, as Turbopack writes one. */
    const reading = (member: string): string => {
      const declared = `(e,r)=>{r.exports=e.x("${runtime}",()=>require("${runtime}"))}`;
      return `module.exports=[1,${declared},2,(e,r)=>{r.exports=e.r(1).vendored["react-rsc"].${member}}];`;
    };
    const chunks = { 'reads.js': reading('React') };

    beforeEach(async () => {
      const next = path.dirname(createRequire(import.meta.url).resolve('next/package.json'));
      await symlink(next, path.join(projectDir, 'node_modules/next'));
    });

    it('is not made again', async () => {
      const first = await build(chunks, given);
      const second = await build(chunks, given);

      expect(first.compiled).toStrictEqual(['reads.js']);
      expect(first.record.stubs).toStrictEqual([runtime]);
      expect(first.bundled).not.toContain(path.basename(runtime));
      expect(second.compiled).toStrictEqual([]);
      expect(second.bundled).toStrictEqual([]);
      expect(functionOf(second)).toStrictEqual(functionOf(first));
    });

    it('is made with the runtime once the middleware reads more of it', async () => {
      const more = { 'reads.js': reading('ReactDOM') };
      await build(chunks, given);
      const built = await build(more, given);
      const again = await build(more, given);
      const fromNothing = await buildFromNothing(more, given);

      expect(built.bundled).toContain(path.basename(runtime));
      expect(built.record.stubs).not.toContain(runtime);
      expect(again.bundled).toStrictEqual([]);
      expect(functionOf(built)).toStrictEqual(functionOf(fromNothing));
      expect(functionOf(again)).toStrictEqual(functionOf(fromNothing));
    });

    it('is made with the runtime where a package asks for it, and kept so', async () => {
      const asked = { ...chunks, 'asks.js': "module.exports = require('asks-next');" };
      await written({
        'node_modules/asks-next/package.json': '{"name":"asks-next","main":"index.js"}',
        'node_modules/asks-next/index.js': `module.exports = require('${runtime}');`,
      });
      const first = await build(asked, given);
      const second = await build(asked, given);

      expect(first.bundled).toContain(path.basename(runtime));
      expect(first.record.stubs).not.toContain(runtime);
      expect(second.bundled).toStrictEqual([]);
      expect(functionOf(second)).toStrictEqual(functionOf(first));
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
