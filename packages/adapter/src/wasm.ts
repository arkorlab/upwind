import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { sha256Hex } from '@stayingupwind/core/artifact';
import type { FunctionModule } from '@stayingupwind/core/bundle';
import { EMBEDDED_WASM_GLOBAL } from '@stayingupwind/core/embedded-wasm';
import { compareCodeUnits } from '@stayingupwind/core/util';

import type { CompiledWasmModule } from './dependencies.ts';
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
 * WebAssembly a package carries in its own JavaScript is a module of the Function's all the same, and
 * published by its digest for the runtime to answer with (`embedded-wasm.ts`). So is one in a file the
 * Function reads, beside the file itself: what reads it may have it compiled, or send it to a browser.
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
  /** Taken out of the code of a package, whose stand-in names it by its digest. */
  readonly embedded?: true | undefined;
  /** The files the Function reads that are this module, by the names it holds them under. */
  readonly files?: readonly string[] | undefined;
}

/** One as a Function carries it: stored, with what it is carried for. */
export interface CarriedWasm extends Omit<WasmModule, 'bytes'> {
  readonly module: FunctionModule;
}

/** The modules of `wasm` that something reads still, in a Function without the files `left`. */
export function readWithout<T extends Omit<WasmModule, 'bytes'>>(
  wasm: readonly T[],
  left: ReadonlySet<string>,
): T[] {
  return wasm.filter(
    ({ globals, embedded, files = [] }) =>
      globals.length > 0 || embedded === true || files.some((name) => !left.has(name)),
  );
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
  readonly #bySha = new Map<
    string,
    { bytes: Uint8Array<ArrayBuffer>; globals: string[]; files: string[]; embedded?: true }
  >();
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
      this.#bySha.set(sha256, { bytes, globals: [], files: [] });
    }
    return sha256;
  }

  /**
   * Remember a module a package carried in its own code, and ship it: the code that has it compiled
   * is in the bundle it was taken out of. The digest names it as it would a file's, so the same module
   * reached both ways is one module.
   */
  embed(sha256: string, bytes: Uint8Array<ArrayBuffer>): void {
    const entry = this.#bySha.get(sha256) ?? { bytes, globals: [], files: [] };
    entry.embedded = true;
    this.#bySha.set(sha256, entry);
  }

  /**
   * Ship the module `filePath` is, where it is one after all, beside the file, which the Function
   * holds as `name`: whoever reads the file may have it compiled.
   */
  async read(filePath: string, name: string): Promise<void> {
    const entry = this.#bySha.get(await this.offer(filePath));
    if (entry !== undefined && WebAssembly.validate(entry.bytes)) {
      entry.files.push(name);
    }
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

  /** The digest of a file already offered; `undefined` when no trace ever named it. */
  shaFor(filePath: string): string | undefined {
    return this.#byFile.get(path.resolve(filePath));
  }

  /** The module each file offered is, whether or not it ships. */
  get files(): CompiledWasmModule[] {
    return [...this.#byFile].map(([file, sha256]) => ({ file, module: wasmModuleName(sha256) }));
  }

  /** The modules that ship: every one something reads, in a stable order. */
  get modules(): WasmModule[] {
    const known = [...this.#bySha].map(([sha256, { bytes, globals, files, embedded }]) => {
      return {
        sha256,
        bytes,
        globals: [...globals],
        ...(embedded === true && { embedded }),
        ...(files.length > 0 && { files: [...files] }),
      };
    });
    return readWithout<WasmModule>(known, new Set()).toSorted((left, right) =>
      compareCodeUnits(left.sha256, right.sha256),
    );
  }

  /**
   * Whether the build reached any WebAssembly at all, asked before the app bundle has run: what a
   * webpack build's Rust routes are told by that theirs is published already (`appBundleOptions`).
   */
  get hasCandidates(): boolean {
    return this.#bySha.size > 0;
  }
}

/**
 * `wasm.mjs`: one import per module, and one assignment per name that reads it.
 *
 * `??=` rather than `=` so that a module evaluated twice — which workerd does not do, but a test
 * harness might — does not replace a module a route already closed over.
 *
 * Every Function has one, with nothing in it where the build reached no WebAssembly: whether a package
 * carries any is known once the code is bundled, and the runtime, which imports this, is bundled
 * alongside.
 */
export function wasmEntrySource(modules: readonly Omit<WasmModule, 'bytes'>[]): string {
  const lines = modules.flatMap((module, index) => {
    const local = `wasm${index}`;
    return [
      `import ${local} from './${wasmModuleName(module.sha256)}';`,
      ...module.globals.map((global) => `globalThis.${global} ??= ${local};`),
      ...(module.embedded === true || module.files !== undefined
        ? [`(globalThis.${EMBEDDED_WASM_GLOBAL} ??= new Map()).set('${module.sha256}', ${local});`]
        : []),
    ];
  });
  return [
    '// Generated by @stayingupwind/adapter: the WebAssembly this deployment carries.',
    '//',
    '// Cloudflare compiled each of these when the Function was uploaded, so every name below is',
    "// already a `WebAssembly.Module`. `wasm_*` is what Turbopack's edge runtime reads;",
    "// `__arkorWasm_*` is what the Node.js runtime's patched loader and a `?module` import read;",
    `// \`${EMBEDDED_WASM_GLOBAL}\` is what a package that carries or reads its own is answered from.`,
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
    if (inside(distDir, filePath) && !inside(path.join(distDir, 'server', 'assets'), filePath)) {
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
