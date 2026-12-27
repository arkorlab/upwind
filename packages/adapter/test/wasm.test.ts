import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  hasTracedWebpackRustAsset,
  rustRouteKey,
  tracedWebpackRustAsset,
} from '../src/rust-routes/webpack-assets.ts';
import {
  arkorWasmGlobal,
  collectWasm,
  readWithout,
  WasmCollector,
  wasmChunks,
  wasmEntrySource,
  wasmModuleName,
} from '../src/wasm.ts';

/**
 * What the Worker publishes as WebAssembly, and under which names. The module is
 * content-addressed, so the same bytes reached from two places are one module; and a file a trace
 * merely mentioned ships only once something is found to read it.
 */

const ADD = Uint8Array.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x06, 0x01, 0x60, 0x01, 0x7f, 0x01, 0x7f,
  0x03, 0x02, 0x01, 0x00, 0x07, 0x0b, 0x01, 0x07, 0x61, 0x64, 0x64, 0x5f, 0x6f, 0x6e, 0x65, 0x00,
  0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x41, 0x01, 0x6a, 0x0b,
]);
const OTHER = Uint8Array.from([...ADD.slice(0, -1), 0x0b, 0x0b]);
/** sha256 of `ADD`; the module's name and the tail of the global it is published under. */
const ADD_SHA = '8f581f8899890a7479c20494f53cc5d60156a4d42e39d6a587a9f3089f198fe0';

describe('wasmCollector', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'adapter-wasm-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function file(name: string, bytes: Uint8Array): Promise<string> {
    const full = path.join(dir, name);
    await writeFile(full, bytes);
    return full;
  }

  it('recognizes only Webpack binaries emitted under the traced route’s own key', () => {
    const source = '/(handlers)/api/[id]/route';
    const root = path.join(dir, 'server/chunks/upwind-rust-wasm');
    const key = rustRouteKey(source);
    const binary = path.join(root, key, `${ADD_SHA}.wasm.bin`);
    const unrelated = {
      otherRoute: path.join(root, rustRouteKey('/other/route'), `${ADD_SHA}.wasm.bin`),
      ordinary: path.join(root, key, `${ADD_SHA}.wasm`),
      wrongRoot: path.join(dir, 'public', key, `${ADD_SHA}.wasm.bin`),
      invalidDigest: path.join(root, key, 'bindings_bg.wasm.bin'),
    };

    expect(hasTracedWebpackRustAsset(dir, source, unrelated)).toBe(false);
    expect(hasTracedWebpackRustAsset(dir, source, { ...unrelated, binary })).toBe(true);

    const ambiguous = { binary, second: path.join(root, key, `${'a'.repeat(64)}.wasm.bin`) };

    expect(hasTracedWebpackRustAsset(dir, source, ambiguous)).toBe(true);
    expect(() => tracedWebpackRustAsset(dir, source, ambiguous)).toThrow('expected one Webpack');
  });

  it('publishes only the Webpack binary traced to the Rust route, outside the Turbopack loader table', async () => {
    const route = '/api/[name]/route';
    const output = path.join(dir, 'server/chunks/upwind-rust-wasm', rustRouteKey(route));
    await mkdir(output, { recursive: true });
    const binary = path.join(output, `${ADD_SHA}.wasm.bin`);
    await writeFile(binary, ADD);
    const unrelated = await file('other.wasm', OTHER);
    const assets = { binary, alias: binary, unrelated };

    expect(tracedWebpackRustAsset(dir, route, assets)).toBe(binary);
    expect(() => tracedWebpackRustAsset(dir, '/other/route', assets)).toThrow(
      'expected one Webpack Wasm',
    );

    const { collector, chunks } = await collectWasm(dir, [binary], []);

    expect(collector.modules.map(({ sha256, globals }) => ({ sha256, globals }))).toStrictEqual([
      { sha256: ADD_SHA, globals: [arkorWasmGlobal(ADD_SHA)] },
    ]);
    expect(chunks).toStrictEqual([]);

    await writeFile(binary, OTHER);

    await expect(collectWasm(dir, [binary], [])).rejects.toThrow('digest mismatch');
  });

  it('ships a module only once something reads it, and never one nothing does', async () => {
    const collector = new WasmCollector();
    const read = await file('read.wasm', ADD);
    const traced = await file('traced.wasm', OTHER);

    const sha = await collector.offer(read);
    await collector.offer(traced);

    // Both were offered, and only the one with a name to publish it under travels.
    expect(collector.hasCandidates).toBe(true);
    expect(collector.modules).toStrictEqual([]);

    collector.publish(sha, arkorWasmGlobal(sha));

    expect(collector.modules.map((module) => module.sha256)).toStrictEqual([ADD_SHA]);
  });

  it('makes one module of the same bytes reached twice, under every name that reads it', async () => {
    const collector = new WasmCollector();
    // What Turbopack does with one `.wasm` imported two ways: a copy per loader.
    const first = await file('a.wasm', ADD);
    const second = await file('b.wasm', ADD);

    const one = await collector.offer(first);
    const two = await collector.offer(second);
    collector.publish(one, 'wasm_57e7');
    collector.publish(two, arkorWasmGlobal(two));
    // Asking twice for the same name does not add it twice.
    collector.publish(one, 'wasm_57e7');

    expect(one).toBe(two);
    expect(collector.modules).toHaveLength(1);
    expect(collector.modules[0]?.globals).toStrictEqual(['wasm_57e7', arkorWasmGlobal(ADD_SHA)]);
  });

  it('ships a module a package carried in its code, as one with a file of the same bytes', async () => {
    const collector = new WasmCollector();
    const read = await collector.offer(await file('read.wasm', ADD));
    collector.publish(read, 'wasm_57e7');

    collector.embed(read, ADD);
    collector.embed('of other bytes', OTHER);

    expect(
      collector.modules.map(({ bytes, globals, embedded }) => ({ bytes, globals, embedded })),
    ).toStrictEqual(
      expect.arrayContaining([
        { bytes: ADD, globals: ['wasm_57e7'], embedded: true },
        { bytes: OTHER, globals: [], embedded: true },
      ]),
    );
    expect(collector.modules).toHaveLength(2);
  });

  it('ships the module a file is, for code that reads the file, and nothing of another file', async () => {
    const collector = new WasmCollector();
    await collector.read(await file('module.wasm', ADD), 'data/module.wasm');
    await collector.read(await file('copy.wasm', ADD), 'data/copy.wasm');
    const other = await file('other.wasm', new TextEncoder().encode('a page about WebAssembly'));
    await collector.read(other, 'data/other.wasm');

    expect(collector.modules).toStrictEqual([
      { sha256: ADD_SHA, bytes: ADD, globals: [], files: ['data/module.wasm', 'data/copy.wasm'] },
    ]);
  });

  it('goes with the last file that is the module, unless something else reads it', () => {
    const files = ['a.wasm', 'b.wasm'];
    const read = { sha256: 'aa', globals: [], files };
    const named = { sha256: 'bb', globals: ['wasm_57e7'], files };
    const embedded = { sha256: 'cc', globals: [], embedded: true as const, files };
    const all = [read, named, embedded];

    expect(readWithout(all, new Set(['a.wasm']))).toStrictEqual(all);
    expect(readWithout(all, new Set(files))).toStrictEqual([named, embedded]);
  });

  it('knows a file it was offered, and says nothing of one it was not', async () => {
    const collector = new WasmCollector();
    const offered = await file('a.wasm', ADD);

    await collector.offer(offered);

    // The bundler asks by the path it resolved; a `.wasm` no trace named has no module.
    expect(collector.shaFor(offered)).toBe(ADD_SHA);
    expect(collector.shaFor(path.join(dir, 'b.wasm'))).toBeUndefined();
    expect(() => {
      collector.publish('nothing', 'x');
    }).toThrow(/no WebAssembly module was offered/u);
  });

  it('has no candidates when a build reached no WebAssembly', () => {
    expect(new WasmCollector().hasCandidates).toBe(false);
  });
});

describe('wasmEntrySource', () => {
  it('imports each module once and publishes it under every name that reads it', () => {
    const source = wasmEntrySource([
      { sha256: 'aa', globals: ['wasm_57e7', '__arkorWasm_aa'] },
      { sha256: 'bb', globals: ['__arkorWasm_bb'] },
    ]);

    expect(source).toContain("import wasm0 from './wasm/aa.wasm';");
    expect(source).toContain('globalThis.wasm_57e7 ??= wasm0;');
    expect(source).toContain('globalThis.__arkorWasm_aa ??= wasm0;');
    expect(source).toContain("import wasm1 from './wasm/bb.wasm';");
    expect(source).toContain('globalThis.__arkorWasm_bb ??= wasm1;');
    // Nothing is exported: importing it is the whole of what it does.
    expect(source).not.toContain('export');
  });

  it.each([
    ['taken out of a package’s code', { embedded: true as const }],
    ['in a file the Function reads', { files: ['data/module.wasm'] }],
  ])('publishes a module %s by its digest, for the runtime to answer', (_title, read) => {
    const source = wasmEntrySource([
      { sha256: 'aa', globals: [], ...read },
      { sha256: 'bb', globals: ['__arkorWasm_bb'] },
    ]);

    expect(source).toContain("import wasm0 from './wasm/aa.wasm';");
    expect(source).toContain("(globalThis.__arkorEmbeddedWasm ??= new Map()).set('aa', wasm0);");
    // The other is read by its name alone.
    expect(source).not.toContain("'bb'");
  });

  it('is a module with nothing in it when nothing was published', () => {
    // The runtime imports it in every Function, those that reach no WebAssembly among them.
    const source = wasmEntrySource([]);

    expect(source).not.toMatch(/^import /mu);
    expect(source).not.toContain('globalThis.');
  });
});

describe('wasmChunks', () => {
  it('names each path once, however many traces reached the file', () => {
    // A route's traced assets and the instrumentation hook's trace may be the same `.wasm`, and
    // the table is a `switch` on the path: a second case for it would never be reached, and the
    // count the build reports would be wrong.
    expect(
      wasmChunks('/project/.next', [
        { filePath: '/project/.next/server/chunks/add.wasm', sha256: ADD_SHA },
        { filePath: '/project/.next/server/chunks/add.wasm', sha256: ADD_SHA },
      ]),
    ).toStrictEqual([{ chunkPath: 'server/chunks/add.wasm', global: arkorWasmGlobal(ADD_SHA) }]);
  });

  it('keys the table by the path Turbopack asks for, relative to the build directory', () => {
    // The loader's argument is the `.wasm` relative to the runtime root, which is `distDir`.
    expect(
      wasmChunks('/project/.next', [
        { filePath: '/project/.next/server/chunks/add.wasm', sha256: ADD_SHA },
      ]),
    ).toStrictEqual([{ chunkPath: 'server/chunks/add.wasm', global: arkorWasmGlobal(ADD_SHA) }]);
  });
});

describe('wasmModuleName', () => {
  it('names a module by its content, so two deployments of the same bytes agree', () => {
    expect(wasmModuleName(ADD_SHA)).toBe(`wasm/${ADD_SHA}.wasm`);
    expect(arkorWasmGlobal(ADD_SHA)).toBe('__arkorWasm_8f581f8899890a7479c20494f53cc5d6');
  });
});
