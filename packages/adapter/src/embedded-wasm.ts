import { gunzipSync, gzipSync } from 'node:zlib';

import type { Argument, ArrayExpression, CallExpression } from '@oxc-project/types';
import { sha256Hex } from '@stayingupwind/core/artifact';
import { standInFor } from '@stayingupwind/core/embedded-wasm';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { type Plugin, RolldownMagicString } from 'rolldown';
import { Visitor } from 'rolldown/utils';

import { parseChunk } from './chunk-ast.ts';
import type { CompiledWasmModule } from './dependencies.ts';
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
 * in the runtime). Nothing else of the package is touched.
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

/** What a file has in it that has a module in one of those ways: how each of them begins. */
const MAY_EMBED = [
  /["'`,](?:AGFzbQEAAAA|H4sI)/u,
  /asm(?:\\x01|\\u0001|\\1|(?!\s)\p{Cc})/u,
  /\b(?:97|0x61),\s*(?:115|0x73),\s*(?:109|0x6d)\b/u,
];
/** The whole of a string, between its quotes, that has the header of a module or of gzip in base64. */
const IN_BASE64 = /^(?:data:[^,]*,)?(?<base64>(?:AGFzbQEAAAA|H4sI)[\w+/-]+={0,2})$/u;
const GZIP = 'H4sI';
/** What every module begins with. */
const MAGIC = encodeUtf8('\0asm');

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
 * var binary = Uint8Array.from(atob("H4sI…"), c => c.charCodeAt(0));
 * const wasmBinaryPromise = new Response(
 *   new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))
 * ).bytes();
 * ```
 *
 * Reading a stream is I/O, which workerd refuses outside a request, and a package the Function
 * carries as an ES module of its own (`linked-externals.ts`) is evaluated outside of one, whichever
 * request asks for it. So the call becomes a promise of the stand-in, with nothing to decompress.
 */
interface Decompression extends Span {
  /**
   * Where what it decompresses is decoded: right there, or where the variable was given it in the
   * same function. The name may be another's in any other, the argument of one that decompresses
   * whatever it is given.
   */
  readonly decoded: Span;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/** The bytes as the characters of a string, between whichever quotes it is in. */
function toCharacters(bytes: Uint8Array): string {
  return JSON.stringify(String.fromCodePoint(...bytes)).slice(1, -1);
}

/** An expression that is these bytes, wherever it is evaluated. */
function toExpression(type: 'Array' | 'Uint8Array', bytes: Uint8Array): string {
  return `${type}.from(atob("${toBase64(bytes)}"),(c)=>c.charCodeAt(0))`;
}

/** The bytes decompressed: none, where they are not gzip after all, or not all of it. */
function gunzipped(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  try {
    return new Uint8Array(gunzipSync(bytes));
  } catch {
    return new Uint8Array();
  }
}

/**
 * Whether these are the bytes of a whole module, with something in it to call. One with nothing is
 * there to ask what an engine can do, as wasm-feature-detect does, or is the header a package writes a
 * module after as it runs.
 */
function isModule(bytes: Uint8Array<ArrayBuffer>): boolean {
  try {
    return WebAssembly.Module.exports(new WebAssembly.Module(bytes)).length > 0;
  } catch {
    return false;
  }
}

/** The module that is the string written at `text`, between its quotes, and read as `value`. */
function moduleInString(code: string, text: Span, value: string): EmbeddedModule | undefined {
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
  return isModule(bytes)
    ? { start, end, bytes, write: (standIn) => toExpression('Array', standIn) }
    : undefined;
}

/** What `new name(…)` is given, where that is what `node` is. */
function givenToNew(name: string, node: Argument | undefined): Argument | undefined {
  return node?.type === 'NewExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === name
    ? node.arguments[0]
    : undefined;
}

/** What a call of the method `name` is made on, where that is what `node` is. */
function receiverOf(name: string, node: Argument | undefined): Argument | undefined {
  return node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === name
    ? node.callee.object
    : undefined;
}

/** What `node` decompresses, where it does as shiki does. */
function decompressedBy(node: CallExpression): Argument | undefined {
  const piped = givenToNew('Response', receiverOf('bytes', node));
  const parts = givenToNew('Blob', receiverOf('stream', receiverOf('pipeThrough', piped)));
  const through = piped?.type === 'CallExpression' ? piped.arguments[0] : undefined;
  const format = givenToNew('DecompressionStream', through);
  return parts?.type === 'ArrayExpression' && format?.type === 'Literal' && format.value === 'gzip'
    ? (parts.elements[0] ?? undefined)
    : undefined;
}

/** What there is to know of a module's code: the WebAssembly written in it, and what it decompresses. */
function read(code: string): {
  readonly modules: readonly EmbeddedModule[];
  readonly decompressions: readonly Decompression[];
} {
  const modules: EmbeddedModule[] = [];
  const decompressions: Decompression[] = [];
  /** What each variable was last given, in the function being read and in those around it. */
  const functions = [new Map<string, Span>()];
  const enter = (): void => {
    functions.push(new Map());
  };
  const leave = (): void => {
    functions.pop();
  };
  const found = (module: EmbeddedModule | undefined): void => {
    if (module !== undefined) modules.push(module);
  };
  // The parser's own names for its nodes.
  /* eslint-disable @typescript-eslint/naming-convention */
  new Visitor({
    FunctionDeclaration: enter,
    'FunctionDeclaration:exit': leave,
    FunctionExpression: enter,
    'FunctionExpression:exit': leave,
    ArrowFunctionExpression: enter,
    'ArrowFunctionExpression:exit': leave,
    Literal({ value, start, end }) {
      if (typeof value === 'string') {
        found(moduleInString(code, { start: start + 1, end: end - 1 }, value));
      }
    },
    TemplateLiteral({ expressions, quasis, start, end }) {
      if (expressions.length === 0) {
        const value = quasis[0]?.value.cooked ?? '';
        found(moduleInString(code, { start: start + 1, end: end - 1 }, value));
      }
    },
    ArrayExpression(node) {
      found(moduleInList(node));
    },
    VariableDeclarator({ id, init }) {
      if (init !== null && id.type === 'Identifier') functions.at(-1)?.set(id.name, init);
    },
    AssignmentExpression({ left, right }) {
      if (left.type === 'Identifier') functions.at(-1)?.set(left.name, right);
    },
    CallExpression(node) {
      const given = decompressedBy(node);
      const decoded = given?.type === 'Identifier' ? functions.at(-1)?.get(given.name) : given;
      if (decoded !== undefined) {
        decompressions.push({ start: node.start, end: node.end, decoded });
      }
    },
  }).visit(parseChunk(code));
  /* eslint-enable @typescript-eslint/naming-convention */
  return { modules, decompressions };
}

function within(inner: Span, outer: Span): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

/** What the finished code has in it where a stand-in is, in whichever way it was written. */
function tracesOf(sha256: string): readonly string[] {
  const standIn = standInFor(sha256);
  return [toBase64(standIn), toBase64(gzipSync(standIn)), sha256];
}

/**
 * Takes the WebAssembly out of each module of a bundle, for the Function's `wasm` to carry. Left out
 * of a bundle for Node.js, which compiles what a package hands it.
 */
export function embeddedWasmPlugin(
  wasm: WasmCollector,
  onEmbedded: (embedded: CompiledWasmModule) => void,
): Plugin {
  const taken: { readonly file: string; readonly sha256: string; readonly bytes: Uint8Array }[] =
    [];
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
        for (const module of modules) {
          const sha256 = await sha256Hex(module.bytes);
          const standIn = standInFor(sha256);
          const decompressed = decompressions.filter(({ decoded }) => within(module, decoded));
          for (const { start, end } of decompressed) {
            const promise = `Promise.resolve(${toExpression('Uint8Array', standIn)})`;
            rewritten.overwrite(start, end, promise);
          }
          // Where it was decoded there and then, it went with the call.
          if (decompressed.every((call) => !within(module, call))) {
            rewritten.overwrite(module.start, module.end, module.write(standIn));
          }
          taken.push({ file: id, sha256, bytes: module.bytes });
        }
        return { code: rewritten };
      },
    },
    // Only once the bundle is made is it known which are in it: the bundler drops the code of a
    // package that nothing uses, and a module nothing asks for would be uploaded all the same.
    generateBundle(_options, output) {
      if (taken.length === 0) {
        return;
      }
      const code = Object.values(output).map((file) => (file.type === 'chunk' ? file.code : ''));
      for (const { file, sha256, bytes } of taken) {
        const traces = tracesOf(sha256);
        if (code.some((text) => traces.some((trace) => text.includes(trace)))) {
          wasm.embed(sha256, bytes);
          onEmbedded({ file, module: wasmModuleName(sha256) });
        }
      }
    },
  };
}
