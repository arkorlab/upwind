import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { sha256Hex } from '@stayingupwind/core/artifact';
import { compareCodeUnits } from '@stayingupwind/core/util';

import type { EdgeEntry } from './edge.ts';
import { webpackRustAssetDigest } from './rust-routes/webpack-assets.ts';

/**
 * The WebAssembly a build produced, and how it reaches the code that asks for it.
 *
 * A Function carries each module as a module of its own (`wasm/<sha256>.wasm`, uploaded as
 * `CompiledWasm`), which Cloudflare compiles when the Function is uploaded. So what a route awaits
 * at request time is already a `WebAssembly.Module`: nothing is read, nothing is compiled, and a
 * route that never touches WebAssembly never pays for it. The alternative — shipping the bytes
 * and calling `WebAssembly.compile()` — would pay the compile again in every isolate, on the
 * first request that reaches one.
 *
 * Getting from the module to the code is the one awkward part. `app.cjs` and `edge.cjs` are
 * CommonJS, and a CommonJS module cannot statically import a compiled-WebAssembly module; and
 * Turbopack's own edge runtime already reads the module off a global (`() => wasm_<hash>`, see
 * `edge/loadWasm.ts` in `turbopack-wasm`). So a generated ES module — `wasm.mjs`, imported by the
 * runtime — imports each module once and publishes it under every name that reads it:
 *
 * - `wasm_<hash>`, Turbopack's own, for an entrypoint built for the edge runtime. The name comes
 *   from `wasmAssets` and the chunks read it as a bare global; nothing else is needed.
 * - `__arkorWasm_<sha256>`, ours, for the Node.js runtime — where Turbopack's loader reads the
 *   file off disk, and the `wasm-loader` patch turns that read into this global — and for a
 *   `?module` import the app bundler resolved itself (`@vercel/og`'s, for one).
 *
 * A module a package holds the bytes of in its own source (`embedded-wasm.ts`) is read from neither:
 * the package asks `WebAssembly` to compile those bytes, and `wasm.mjs` answers it with the module
 * they are of.
 *
 * The same bytes reached twice are one module with two names: the file is content-addressed, so
 * two outputs that bundle the same WebAssembly ship it once.
 */

const WASM_MODULE_DIR = 'wasm';
export const WASM_ENTRY_MODULE = 'wasm.mjs';
/** Long enough that a collision would be news; short enough to read in a generated file. */
const GLOBAL_DIGEST_LENGTH = 32;

export interface WasmModule {
  /** sha256 of the bytes, hex; names the module inside the Function. */
  readonly sha256: string;
  readonly bytes: Uint8Array;
  /** Every global the Function publishes the compiled module under, in the order they were asked. */
  readonly globals: readonly string[];
  /** Whether the code holds the bytes too, and compiles them as it runs (`embedded-wasm.ts`). */
  readonly embedded?: boolean | undefined;
}

/** The name `wasm.mjs` publishes a module under for the Node.js runtime and for `?module`. */
export function arkorWasmGlobal(sha256: string): string {
  return `__arkorWasm_${sha256.slice(0, GLOBAL_DIGEST_LENGTH)}`;
}

export function wasmModuleName(sha256: string): string {
  return `${WASM_MODULE_DIR}/${sha256}.wasm`;
}

/**
 * Where the Turbopack loader for the Node.js runtime looks a module up. Its argument is the
 * path of the `.wasm` relative to the runtime root, which is the `distDir` — the same form the
 * chunk table in `patches/turbopack-runtime.ts` is keyed by.
 */
export interface WasmChunk {
  /** `server/chunks/fixtures_next-minimal_src_add_0athij3.wasm`. */
  readonly chunkPath: string;
  readonly global: string;
}

/**
 * Collects the WebAssembly one Function carries.
 *
 * A file is `offer`ed and only ships once something `publish`es a name for it, because a trace
 * reaches more WebAssembly than a Function runs: `@vercel/og` puts `resvg.wasm` and `yoga.wasm`
 * (1.6 MB between them) in the trace of every page that imports anything of Next.js's metadata,
 * whether or not the page renders an image. What ships is what some piece of code was found to
 * read, never what a trace merely mentioned.
 */
export class WasmCollector {
  readonly #bySha = new Map<string, { bytes: Uint8Array; globals: string[]; embedded?: true }>();
  readonly #byFile = new Map<string, string>();

  /** Read `filePath` and remember its bytes; the digest names it everywhere from here on. */
  async offer(filePath: string): Promise<string> {
    const resolved = path.resolve(filePath);
    const known = this.#byFile.get(resolved);
    if (known !== undefined) {
      return known;
    }
    const bytes = new Uint8Array(await readFile(resolved));
    const sha256 = await sha256Hex(bytes);
    this.#byFile.set(resolved, sha256);
    if (!this.#bySha.has(sha256)) {
      this.#bySha.set(sha256, { bytes, globals: [] });
    }
    return sha256;
  }

  /**
   * Remember WebAssembly a chunk carries in its own source rather than as a file of its own — the
   * Workflow SDK's QuickJS engine, which ships as base64 strings (`workflow.ts`). The digest names
   * it as it would a file's, so the same module offered both ways is one module.
   */
  async offerBytes(bytes: Uint8Array): Promise<string> {
    const sha256 = await sha256Hex(bytes);
    if (!this.#bySha.has(sha256)) {
      this.#bySha.set(sha256, { bytes, globals: [] });
    }
    return sha256;
  }

  /** Name a module the Function publishes: this is what makes it ship. */
  publish(sha256: string, global: string): void {
    const entry = this.#bySha.get(sha256);
    if (entry === undefined) {
      throw new Error(`@stayingupwind/adapter: no WebAssembly module was offered for ${sha256}`);
    }
    if (!entry.globals.includes(global)) {
      entry.globals.push(global);
    }
  }

  /**
   * Carry a module the code holds the bytes of (`embedded-wasm.ts`). It is read under no name: what
   * asks for it is what compiles those bytes.
   */
  async embed(bytes: Uint8Array): Promise<string> {
    const sha256 = await this.offerBytes(bytes);
    const entry = this.#bySha.get(sha256);
    if (entry !== undefined) {
      entry.embedded = true;
    }
    return sha256;
  }

  /** The digest of a file already offered; `undefined` when no trace ever named it. */
  shaFor(filePath: string): string | undefined {
    return this.#byFile.get(path.resolve(filePath));
  }

  /** The modules that ship: every one something reads, in a stable order. */
  get modules(): WasmModule[] {
    return [...this.#bySha]
      .filter(([, entry]) => entry.globals.length > 0 || entry.embedded === true)
      .map(([sha256, { bytes, globals, embedded }]) => {
        return {
          sha256,
          bytes,
          globals: [...globals],
          ...(embedded === true && { embedded }),
        };
      })
      .toSorted((left, right) => compareCodeUnits(left.sha256, right.sha256));
  }

  /**
   * Whether the build reached any WebAssembly at all. The runtime bundle is built alongside the
   * app bundle, before a `?module` import has been resolved, so this — and not `modules` — is
   * what decides whether the Function has a `wasm.mjs` to import.
   */
  get hasCandidates(): boolean {
    return this.#bySha.size > 0;
  }
}

/**
 * What answers for the modules whose bytes the code holds (`embedded-wasm.ts`): `WebAssembly`'s own
 * functions, given bytes, look them up by their digest, and a module that was carried is the answer.
 * Anything else goes to the function as it was, which in a request is to be refused.
 *
 * Only bytes as long as a carried module are digested. A proxy for the constructor, so that its
 * statics, its prototype and `instanceof` are what they were. `WebAssembly.instantiate` answers
 * bytes with the module and its instance, and a module with the instance alone.
 */
function answersForBytes(carried: readonly { sha256: string; bytes: number; local: string }[]) {
  return [
    'const compiled = new Map([',
    ...carried.map(({ sha256, local }) => `  ['${sha256}', ${local}],`),
    ']);',
    `const lengths = new Set([${[...new Set(carried.map(({ bytes }) => bytes))].join(', ')}]);`,
    'const { Module, compile, instantiate } = WebAssembly;',
    'function compiledOf(source) {',
    '  if (!lengths.has(source?.byteLength)) return undefined;',
    '  const bytes = ArrayBuffer.isView(source)',
    '    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)',
    '    : new Uint8Array(source);',
    "  return compiled.get(createHash('sha256').update(bytes).digest('hex'));",
    '}',
    'WebAssembly.Module = new Proxy(Module, {',
    '  construct(target, args, newTarget) {',
    '    return compiledOf(args[0]) ?? Reflect.construct(target, args, newTarget);',
    '  },',
    '});',
    'WebAssembly.compile = async (source, ...rest) =>',
    '  compiledOf(source) ?? Reflect.apply(compile, WebAssembly, [source, ...rest]);',
    'WebAssembly.instantiate = async (source, ...rest) => {',
    '  const module = compiledOf(source);',
    '  const result = await Reflect.apply(instantiate, WebAssembly, [module ?? source, ...rest]);',
    '  return module === undefined ? result : { module, instance: result };',
    '};',
  ];
}

/**
 * `wasm.mjs`: one import per module, and one assignment per name that reads it; and, for a module
 * whose bytes the code holds as well, what answers with it where those bytes are compiled.
 *
 * `??=` rather than `=` so that a module evaluated twice — which workerd does not do, but a test
 * harness might — does not replace a module a route already closed over.
 */
export function wasmEntrySource(modules: readonly WasmModule[]): string {
  const named = modules.map((module, index) => ({ ...module, local: `wasm${index}` }));
  const lines = named.flatMap(({ sha256, globals, local }) => {
    return [
      `import ${local} from './${wasmModuleName(sha256)}';`,
      ...globals.map((global) => `globalThis.${global} ??= ${local};`),
    ];
  });
  const embedded = named.filter((module) => module.embedded === true);
  if (embedded.length > 0) {
    lines.unshift("import { createHash } from 'node:crypto';");
    lines.push(
      ...answersForBytes(
        embedded.map(({ sha256, bytes, local }) => ({ sha256, bytes: bytes.byteLength, local })),
      ),
    );
  }
  return [
    '// Generated by @stayingupwind/adapter: the WebAssembly this deployment carries.',
    '//',
    '// Cloudflare compiled each of these when the Function was uploaded, so every name below is',
    "// already a `WebAssembly.Module`. `wasm_*` is what Turbopack's edge runtime reads;",
    "// `__arkorWasm_*` is what the Node.js runtime's patched loader and a `?module` import read.",
    ...lines,
    '',
  ].join('\n');
}

/**
 * The table the `wasm-loader` patch leaves behind, for the `.wasm` a build emitted under
 * `distDir`. One entry per path, however many traces named the file — a route's and the
 * instrumentation hook's may be the same `.wasm` — because the table is a `switch` on that path,
 * and the count of its entries is what the build reports.
 */
export function wasmChunks(
  distDir: string,
  files: readonly { filePath: string; sha256: string }[],
): WasmChunk[] {
  const byPath = new Map<string, WasmChunk>();
  for (const file of files) {
    const chunkPath = path.relative(distDir, file.filePath).split(path.sep).join('/');
    if (!byPath.has(chunkPath)) {
      byPath.set(chunkPath, { chunkPath, global: arkorWasmGlobal(file.sha256) });
    }
  }
  return [...byPath.values()];
}

/**
 * Is `file` a file `next build` itself wrote, rather than one a trace found in a package?
 *
 * `..` has to be a segment of its own to mean "above": a sibling directory named `..next` is a
 * path that starts with `..` and is not outside anything.
 */
function inside(dir: string, file: string): boolean {
  const relative = path.relative(dir, file);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * The WebAssembly one Function carries, and what Turbopack's Node.js loader asks for it under.
 *
 * Two sources, because Next.js describes the two runtimes differently. An entrypoint on the edge
 * runtime has `wasmAssets`, keyed by the global its chunks read the module from. An entrypoint on
 * the Node.js runtime has nothing: its WebAssembly is a `.wasm` among the traced `assets`, and
 * the loader Turbopack bundled reads it off disk by a path relative to `distDir` — which is what
 * the table here names, for the `wasm-loader` patch to switch on. A `.wasm` a trace found outside
 * `distDir` is not one `next build` emitted for that loader (`@vercel/og`'s two are the case in
 * point); it is reached by a `?module` import the app bundler resolves, and needs no table entry,
 * only a module and a name.
 */
export async function collectWasm(
  distDir: string,
  nodeFiles: readonly string[],
  edgeEntries: readonly EdgeEntry[],
): Promise<{ collector: WasmCollector; chunks: WasmChunk[] }> {
  const collector = new WasmCollector();
  // By file, because a `.wasm` a route and the middleware both reach arrives twice: two lists,
  // each without repeats of its own. A table with the same path in it twice would say the Function
  // carries more than it does, and would put a dead `case` in the code the patch generates.
  const emitted = new Map<string, { filePath: string; sha256: string }>();
  for (const filePath of nodeFiles) {
    const sha256 = await collector.offer(filePath);
    if (inside(distDir, filePath)) {
      collector.publish(sha256, arkorWasmGlobal(sha256));
      const webpackDigest = filePath.endsWith('.wasm.bin')
        ? webpackRustAssetDigest(distDir, filePath)
        : undefined;
      if (webpackDigest === undefined) emitted.set(path.resolve(filePath), { filePath, sha256 });
      else if (webpackDigest !== sha256)
        throw new Error(
          `@stayingupwind/adapter: Webpack Rust Wasm digest mismatch for ${filePath}`,
        );
    }
  }
  for (const entry of edgeEntries) {
    for (const asset of entry.wasm) {
      collector.publish(await collector.offer(asset.filePath), asset.global);
    }
  }
  return { collector, chunks: wasmChunks(distDir, [...emitted.values()]) };
}
