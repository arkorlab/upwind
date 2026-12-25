import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { type OutputChunk, rolldown } from 'rolldown';
import { afterEach, assert, describe, expect, it } from 'vitest';

import { carryEmbeddedWasm } from '../src/embedded-wasm.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { WASM_ENTRY_MODULE, WasmCollector, wasmEntrySource, wasmModuleName } from '../src/wasm.ts';

/**
 * A package that holds its WebAssembly in its own JavaScript compiles it as it runs, which workerd
 * refuses. What the bundle holds is carried as modules of the Function's, and the package is answered
 * with those.
 */

/** A module that exports `add_one`, and as many bytes more, in a section nothing reads, as a real one has. */
function addOne(padding: number): Uint8Array<ArrayBuffer> {
  const code = [
    0, 97, 115, 109, 1, 0, 0, 0, 1, 6, 1, 96, 1, 127, 1, 127, 3, 2, 1, 0, 7, 11, 1, 7, 97, 100, 100,
    95, 111, 110, 101, 0, 0, 10, 9, 1, 7, 0, 32, 0, 65, 1, 106, 11,
  ];
  // A custom section: its size in two bytes of LEB128, a name of one letter, and what is left over.
  const size = padding + 2;
  const section = [0, (size % 128) + 128, Math.floor(size / 128), 1, 112];
  const bytes = new Uint8Array(code.length + section.length + padding);
  bytes.set([...code, ...section]);
  return bytes;
}

const MODULE = addOne(400);
const COMPRESSED = addOne(500);
const LISTED = addOne(600);
const FROM_A_URL = addOne(700);
const UNUSED = addOne(800);
/** What a package compiles to ask whether an engine has SIMD, as `wasm-feature-detect` does. */
const SNIPPET = Uint8Array.from([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
const sizes = (modules: readonly Uint8Array[]): number[] =>
  modules.map(({ byteLength }) => byteLength).toSorted((a, b) => a - b);

/** Packages as they are published: each decodes what it holds with code of its own. */
const PACKAGES = `
export const plain = () => Buffer.from("${base64(MODULE)}", 'base64');
export const compressed = async () =>
  new Response(
    new Blob([Uint8Array.from(atob("${base64(gzipSync(COMPRESSED))}"), (c) => c.charCodeAt(0))])
      .stream().pipeThrough(new DecompressionStream('gzip')),
  ).bytes();
export const listed = () => new Uint8Array([${LISTED.join(', ')}]);
export const fromUrl = async () => {
  const url = 'data:application/octet-stream;base64,${base64(FROM_A_URL)}';
  return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;
};
export const snippet = () => new Uint8Array([${SNIPPET.join(', ')}]);
export const unused = "${base64(UNUSED)}";
export const prose = 'A module begins with AGFzbQEAAAA, and gzip with H4sI: "H4sIAAAA" is one.';
export const truncated = "${base64(MODULE).slice(0, 400)}";
`;

const directories: string[] = [];
const runtimes: Miniflare[] = [];

/** `source` bundled beside the packages, as a Function's code is. */
async function bundled(source: string): Promise<{ chunk: OutputChunk; packages: string }> {
  const directory = await mkdtemp(path.join(tmpdir(), 'upwind-embedded-wasm-'));
  directories.push(directory);
  const packages = path.join(directory, 'packages.mjs');
  const entry = path.join(directory, 'entry.mjs');
  await writeFile(packages, PACKAGES);
  await writeFile(entry, source);
  await using bundle = await rolldown({ input: entry, platform: 'node' });
  const { output } = await bundle.generate({
    format: 'esm',
    minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
  });
  const [chunk] = output;
  // The file as the bundler names it, which on macOS is not under the directory's own name.
  const file = Object.keys(chunk.modules).find((each) => path.basename(each) === 'packages.mjs');
  assert.ok(file !== undefined);
  return { chunk, packages: file };
}

/** What a Worker answers whose `fetch` is `body`, with the packages in reach as `packages`. */
async function answered(body: string, options: { readonly carrying: boolean }): Promise<unknown> {
  const { chunk } = await bundled(`
import * as packages from './packages.mjs';
export default {
  async fetch() {
    const refusal = async (compiles) => {
      try { await compiles(); return 'compiled'; } catch (error) { return error.message; }
    };
    ${body}
  },
};`);
  const wasm = new WasmCollector();
  await carryEmbeddedWasm([chunk], wasm);
  const carried = options.carrying ? wasm.modules : [];
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      name: 'embedded-wasm',
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      modulesRoot: '/bundle',
      modules: [
        {
          type: 'ESModule',
          path: '/bundle/main.mjs',
          contents: `import './${WASM_ENTRY_MODULE}'; export { default } from './code.mjs';`,
        },
        { type: 'ESModule', path: '/bundle/code.mjs', contents: chunk.code },
        {
          type: 'ESModule',
          path: `/bundle/${WASM_ENTRY_MODULE}`,
          contents: wasmEntrySource(carried),
        },
        ...carried.map(({ sha256, bytes }) => {
          return {
            type: 'CompiledWasm' as const,
            path: `/bundle/${wasmModuleName(sha256)}`,
            contents: Uint8Array.from(bytes),
          };
        }),
      ],
      cf: false,
      telemetry: { enabled: false },
      log: new Log(LogLevel.NONE),
    }),
  );
  runtimes.push(runtime);
  const response = await runtime.dispatchFetch('https://embedded.test/', {
    signal: AbortSignal.timeout(5000),
  });
  const value: unknown = await response.json();
  return value;
}

describe('webAssembly held by JavaScript', () => {
  afterEach(async () => {
    for (const runtime of runtimes.splice(0)) await runtime.dispose();
    for (const directory of directories.splice(0)) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('is carried however a package writes it down, with the file it came from', async () => {
    const { chunk, packages } = await bundled(`
import { compressed, fromUrl, listed, plain } from './packages.mjs';
export const all = [compressed, fromUrl, listed, plain];`);
    const wasm = new WasmCollector();
    const record = await carryEmbeddedWasm([chunk], wasm);
    const carried = wasm.modules;

    expect(sizes(carried.map(({ bytes }) => bytes))).toStrictEqual(
      sizes([MODULE, COMPRESSED, LISTED, FROM_A_URL]),
    );
    expect(record.toSorted((a, b) => a.module.localeCompare(b.module))).toStrictEqual(
      carried.map(({ sha256 }) => ({ file: packages, module: wasmModuleName(sha256) })),
    );
  });

  it('is left alone where it is a question for the engine, only text, or in what nothing imports', async () => {
    const { chunk } = await bundled(`
import { prose, snippet, truncated } from './packages.mjs';
export const all = [prose, snippet, truncated];`);
    const wasm = new WasmCollector();

    await expect(carryEmbeddedWasm([chunk], wasm)).resolves.toStrictEqual([]);
    // So that the Function is the one it would have been.
    expect(wasm.hasCandidates).toBe(false);
  });

  it('is refused by workerd while a request runs, which is why any of this is done', async () => {
    const body = `return Response.json([
      await refusal(() => new WebAssembly.Module(packages.plain())),
      await refusal(() => WebAssembly.compile(packages.plain())),
      await refusal(() => WebAssembly.instantiate(packages.plain())),
    ]);`;
    const refused = expect.stringContaining(
      'Wasm code generation disallowed by embedder',
    ) as string;

    await expect(answered(body, { carrying: false })).resolves.toStrictEqual([
      refused,
      refused,
      refused,
    ]);
  });

  it('is compiled for the package once it is carried, whichever way the package asks', async () => {
    const body = `
    const module = new WebAssembly.Module(packages.plain());
    const compiled = await WebAssembly.compile(await packages.compressed());
    const listed = await WebAssembly.instantiate(packages.listed(), {});
    const fromUrl = await WebAssembly.instantiate(await packages.fromUrl(), {});
    const again = await WebAssembly.instantiate(compiled, {});
    return Response.json({
      modules: [module, compiled, listed.module, fromUrl.module].map((each) => [
        each instanceof WebAssembly.Module,
        WebAssembly.Module.exports(each).map(({ name }) => name).join(),
      ]),
      answers: [new WebAssembly.Instance(module, {}), listed.instance, fromUrl.instance, again].map(
        ({ exports }) => exports.add_one(41),
      ),
    });`;

    await expect(answered(body, { carrying: true })).resolves.toStrictEqual({
      modules: Array.from({ length: 4 }, () => [true, 'add_one']),
      answers: [42, 42, 42, 42],
    });
  });

  it('answers for the bytes it carries and for no others', async () => {
    const body = `
    const changed = packages.plain();
    changed[changed.length - 1] = 1;
    return Response.json([
      await refusal(() => new WebAssembly.Module(changed)),
      await refusal(() => WebAssembly.instantiate(packages.snippet())),
      WebAssembly.validate(packages.snippet()),
      packages.plain().byteLength,
    ]);`;

    await expect(answered(body, { carrying: true })).resolves.toStrictEqual([
      expect.stringContaining('disallowed by embedder'),
      expect.stringContaining('disallowed by embedder'),
      true,
      MODULE.byteLength,
    ]);
  });
});
