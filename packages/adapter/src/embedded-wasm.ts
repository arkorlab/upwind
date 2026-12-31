import { gunzipSync, gzipSync } from 'node:zlib';

import type { Argument, ArrayExpression, CallExpression } from '@oxc-project/types';
import { sha256Hex } from '@stayingupwind/core/artifact';
import { standInFor } from '@stayingupwind/core/embedded-wasm';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { type Plugin, RolldownMagicString } from 'rolldown';
import { Visitor } from 'rolldown/utils';

import { parseModule } from './chunk-ast.ts';
import { type BundleTrace, compiledIn } from './dependencies.ts';
import { type WasmCollector, wasmModuleName } from './wasm.ts';

/**
 * The WebAssembly a package carries in its own JavaScript, taken out of it and uploaded as a file.
 *
 * A package that has to run wherever it is installed often has its WebAssembly in its code, and has
 * the bytes compiled as it runs: Prisma 7's query compiler, shiki's regular expression engine,
 * hash-wasm, yoga-layout, libsodium, the Workflow SDK's QuickJS. Workers refuses that (`Wasm code
 * generation disallowed by embedder`): it compiles a module when a Function is uploaded, or not at
 * all. The build passed all the same, and the first request to reach the package failed.
 *
 * So each module found in the code a Function is bundled from is given to the Function as a file of
 * its own (`wasm.ts`), and a stand-in left in its place, a small module that names it (`standInFor`,
 * in `@stayingupwind/core`). The package decodes the stand-in as it would its own, with whatever
 * decoder it brought, and the runtime answers its compile with the module named (`embedded-wasm.ts`
 * in the runtime). Nothing else of the package is touched, but for how shiki decompresses its own
 * (`GUNZIP`).
 *
 * A module is found where it is written whole, in any of the ways packages write one:
 *
 * - a string of base64, gzipped or not, bare or as a data URI: nearly all of them;
 * - a string with a character for each byte, as Emscripten writes the one of Viz.js;
 * - a list of numbers: xxhash-wasm, long.
 *
 * The code could be left as it is, and the bytes be known by their digest when they are compiled. But
 * an isolate loads them with the rest of the code, 4.6 MB each time a bundle has Prisma's: in an app
 * with two Prisma clients, workerd took a sixth longer to start and 40 MB more memory.
 *
 * A module inside a longer string is left where it is: that is the text of a script or a page, which
 * a browser is sent and compiles for itself. One that is written whole is taken for one the Function
 * compiles, which is what a package has it in its code for. A module a route only sends to a browser
 * is a file's to serve, from `public/`, as the stand-in says to whoever opens it.
 */

/**
 * What a file has in it that has a module in one of those ways: how each of them begins. It lets
 * through what is none, to be told apart once it is parsed, and spares the rest the parsing.
 */
const MAY_EMBED = [
  /["'`,](?:AGFzbQEAAAA|H4sI)/u,
  /asm(?:\\|(?!\s)\p{Cc})/u,
  /\b(?:97|0x61)\b[^,]{0,40},[^,]{0,40}\b(?:115|0x73)\b[^,]{0,40},[^,]{0,40}\b(?:109|0x6d)\b/iu,
];
/** The whole of a string, between its quotes, that has the header of a module or of gzip in base64. */
const IN_BASE64 = /^(?:data:[^,]*,)?(?<base64>(?:AGFzbQEAAAA|H4sI)[\w+/-]+={0,2})$/u;
const GZIP = 'H4sI';
/** What every module begins with. */
const MAGIC = encodeUtf8('\0asm');
/** Where its sections begin, past that and its version. */
const SECTIONS = 8;
/** The section that names the function an engine runs as it instantiates a module. */
const START_SECTION = 8;
/** What a digit of a section's size counts by, which is LEB128: the lowest first, a byte for each. */
const SIZE_BASE = 0x80;

/** A place in a module's code. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** A module written in the code. */
interface EmbeddedModule extends Span {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** What stands there instead: the stand-in, for the code around it to read as it read the module. */
  readonly write: (standIn: Uint8Array) => string;
}

/**
 * How shiki decompresses its engine, from 4.6 on, as its module is evaluated:
 *
 * ```js
 * const wasmBinaryPromise = new Response(
 *   new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))
 * ).bytes();
 * ```
 *
 * Reading a stream is I/O, which workerd refuses outside a request, and a package the Function
 * carries as an ES module of its own (`linked-externals.ts`) is evaluated outside of one, whichever
 * request asks for it.
 */
interface Decompression extends Span {
  readonly blob: Span;
}

/** What follows the `Blob` instead: the same promise of the same bytes, with no stream to read. */
const GUNZIP =
  '.arrayBuffer().then((bytes)=>new Uint8Array(globalThis.process.getBuiltinModule("node:zlib").gunzipSync(bytes)))';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/** The bytes as the characters of a string, between whichever quotes it is in. */
function toCharacters(bytes: Uint8Array): string {
  return JSON.stringify(String.fromCodePoint(...bytes)).slice(1, -1);
}

/** The bytes as a list of numbers, written as the base64 they are looked for by (`tracesOf`). */
function toList(bytes: Uint8Array): string {
  return `Array.from(atob("${toBase64(bytes)}"),(c)=>c.charCodeAt(0))`;
}

/** The bytes decompressed: none, where they are not gzip after all, or not all of it. */
function gunzipped(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  try {
    return new Uint8Array(gunzipSync(bytes));
  } catch {
    return new Uint8Array();
  }
}

/** Whether a module has a start function: its sections, each an id, its size, and so many bytes. */
function runsAtOnce(module: Uint8Array): boolean {
  let at = SECTIONS;
  while (at < module.length && module[at] !== START_SECTION) {
    // Every digit but the last has the top bit of its byte set.
    const written = module.subarray(at + 1);
    const digits = written.subarray(0, written.findIndex((byte) => byte < SIZE_BASE) + 1);
    const size = digits.reduceRight((sum, digit) => sum * SIZE_BASE + (digit % SIZE_BASE), 0);
    at += 1 + digits.length + size;
  }
  return at < module.length;
}

/**
 * Whether these are the bytes of a whole module that does something: it has something to call, or
 * runs as it is instantiated. One that does neither is there to ask what an engine can do, as
 * wasm-feature-detect does, or is the header a package writes a module after as it runs.
 */
function isModule(bytes: Uint8Array<ArrayBuffer>): boolean {
  try {
    const module = new WebAssembly.Module(bytes);
    return WebAssembly.Module.exports(module).length > 0 || runsAtOnce(bytes);
  } catch {
    return false;
  }
}

/** The string that `node` is, in quotes or as a template. */
function stringOf(node: Argument | undefined): string | undefined {
  if (node?.type === 'TemplateLiteral') {
    return node.expressions.length === 0 ? (node.quasis[0]?.value.cooked ?? undefined) : undefined;
  }
  return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
}

/** The module that is this string, between its quotes. */
function moduleInString(code: string, node: Argument): EmbeddedModule | undefined {
  const value = stringOf(node);
  if (value === undefined) {
    return undefined;
  }
  const text = { start: node.start + 1, end: node.end - 1 };
  const base64 = IN_BASE64.exec(code.slice(text.start, text.end))?.groups?.['base64'];
  if (base64 !== undefined) {
    const decoded = new Uint8Array(Buffer.from(base64, 'base64'));
    const gzipped = base64.startsWith(GZIP);
    const module = {
      start: text.end - base64.length,
      end: text.end,
      bytes: gzipped ? gunzipped(decoded) : decoded,
      write: gzipped ? (standIn: Uint8Array) => toBase64(gzipSync(standIn)) : toBase64,
    };
    return isModule(module.bytes) ? module : undefined;
  }
  if (!value.startsWith('asm', 1)) {
    return undefined;
  }
  // The low byte of each: Emscripten's decoder reads U+0100 as a zero.
  const bytes = Uint8Array.from(value, (character) => character.codePointAt(0) ?? 0);
  return isModule(bytes) ? { ...text, bytes, write: toCharacters } : undefined;
}

/** The module that is this list of numbers. */
function moduleInList({ elements, start, end }: ArrayExpression): EmbeddedModule | undefined {
  const values = elements.map((element) =>
    element?.type === 'Literal' ? element.value : undefined,
  );
  const bytes =
    MAGIC.every((byte, index) => values[index] === byte) &&
    values.every((value) => typeof value === 'number')
      ? Uint8Array.from(values)
      : new Uint8Array();
  return isModule(bytes) ? { start, end, bytes, write: toList } : undefined;
}

/** The one thing `new name(…)` is given, where that is what `node` is. */
function givenToNew(name: string, node: Argument | undefined): Argument | undefined {
  return node?.type === 'NewExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === name &&
    node.arguments.length === 1
    ? node.arguments[0]
    : undefined;
}

/** What a call of the method `name` is made on, where that is what `node` is. */
function receiverOf(name: string, node: Argument | undefined): Argument | undefined {
  return node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === name
    ? node.callee.object
    : undefined;
}

/** The `Blob` that `node` decompresses, where it does as shiki does. */
function decompressedBy(node: CallExpression): Argument | undefined {
  const piped = givenToNew('Response', receiverOf('bytes', node));
  // With options a stream can be called off half way, by a signal, which is not done here.
  const [through, options] = piped?.type === 'CallExpression' ? piped.arguments : [];
  const blob = receiverOf('stream', receiverOf('pipeThrough', piped));
  return options === undefined &&
    stringOf(givenToNew('DecompressionStream', through)) === 'gzip' &&
    givenToNew('Blob', blob) !== undefined
    ? blob
    : undefined;
}

/** What there is to know of a module's code: the WebAssembly written in it, and what it decompresses. */
function read(code: string): {
  readonly modules: readonly EmbeddedModule[];
  readonly decompressions: readonly Decompression[];
} {
  const modules: EmbeddedModule[] = [];
  const decompressions: Decompression[] = [];
  const found = (module: EmbeddedModule | undefined): void => {
    if (module !== undefined) modules.push(module);
  };
  const inString = (node: Argument): void => {
    found(moduleInString(code, node));
  };
  // The parser's own names for its nodes.
  /* eslint-disable @typescript-eslint/naming-convention */
  new Visitor({
    Literal: inString,
    TemplateLiteral: inString,
    ArrayExpression(node) {
      found(moduleInList(node));
    },
    CallExpression(node) {
      const blob = decompressedBy(node);
      if (blob !== undefined) decompressions.push({ start: node.start, end: node.end, blob });
    },
  }).visit(parseModule(code));
  /* eslint-enable @typescript-eslint/naming-convention */
  return { modules, decompressions };
}

/** A module taken out of the code it was written in. */
interface TakenModule {
  readonly sha256: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** A module taken out of the code of `file`, which a bundle still names. */
export interface EmbeddedWasm extends TakenModule {
  readonly file: string;
}

/** The same without the file, in what JSON can carry: as it is kept for later builds. */
export interface KeptWasm {
  readonly sha256: string;
  readonly base64: string;
}

export function asKeptWasm({ sha256, bytes }: EmbeddedWasm): KeptWasm {
  return { sha256, base64: toBase64(bytes) };
}

export function embeddedIn(file: string, { sha256, base64 }: KeptWasm): EmbeddedWasm {
  return { file, sha256, bytes: new Uint8Array(Buffer.from(base64, 'base64')) };
}

/** What the finished code has in it where a stand-in is, in whichever way it was written. */
function tracesOf(sha256: string): readonly string[] {
  const standIn = standInFor(sha256);
  return [toBase64(standIn), toBase64(gzipSync(standIn)), sha256];
}

/**
 * Takes the WebAssembly out of each module of a bundle, for the Function to carry (`carried`). Left
 * out of a bundle for Node.js, which compiles what a package hands it.
 */
export function embeddedWasmPlugin(onEmbedded: (embedded: EmbeddedWasm) => void): Plugin {
  /** What was taken out of each file, until the bundle it is in is made. */
  const taken = new Map<string, readonly TakenModule[]>();
  return {
    name: 'upwind-embedded-wasm',
    transform: {
      filter: { code: MAY_EMBED, moduleType: ['js'] },
      async handler(code, id) {
        const { modules, decompressions } = read(code);
        if (modules.length === 0) {
          return null;
        }
        const rewritten = new RolldownMagicString(code);
        for (const { start, end, blob } of decompressions) {
          rewritten.remove(start, blob.start);
          rewritten.overwrite(blob.end, end, GUNZIP);
        }
        const own: TakenModule[] = [];
        for (const { start, end, bytes, write } of modules) {
          const sha256 = await sha256Hex(bytes);
          rewritten.overwrite(start, end, write(standInFor(sha256)));
          own.push({ sha256, bytes });
        }
        taken.set(id, own);
        return { code: rewritten };
      },
    },
    // Only once the bundle is made is it known which are in it: the bundler drops the code of a
    // package that nothing uses, and a module nothing asks for would be uploaded all the same. Only of
    // this bundle's own files: some of a Function's are compiled apart, a few at a time, by the same
    // plugins and while the bundle they are taken out of is under way (`compiled-files.ts`).
    generateBundle(_options, output) {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
      const own = [...taken].filter(([file]) => this.getModuleInfo(file) !== null);
      if (own.length === 0) {
        return;
      }
      const code = Object.values(output).map((file) => (file.type === 'chunk' ? file.code : ''));
      for (const [file, modules] of own) {
        taken.delete(file);
        for (const module of modules) {
          const traces = tracesOf(module.sha256);
          if (code.some((text) => traces.some((trace) => text.includes(trace)))) {
            onEmbedded({ file, ...module });
          }
        }
      }
    },
  };
}

/**
 * Has the Function carry what was taken out of the code of one of its bundles, and answers what the
 * bundle's trace says of it. Only once the bundle is made: a file may be compiled apart from it, and
 * then not be in it, or be in it with less of its code (`compiled-files.ts`).
 */
export function carried(
  wasm: WasmCollector,
  embedded: readonly EmbeddedWasm[],
): Pick<BundleTrace, 'compiledWasmModules'> {
  for (const { sha256, bytes } of embedded) wasm.embed(sha256, bytes);
  return compiledIn(embedded.map(({ file, sha256 }) => ({ file, module: wasmModuleName(sha256) })));
}
