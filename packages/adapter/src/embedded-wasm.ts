import { gunzipSync, gzipSync } from 'node:zlib';

import type { Argument, CallExpression } from '@oxc-project/types';
import { sha256Hex } from '@stayingupwind/core/artifact';
import { standInFor } from '@stayingupwind/core/embedded-wasm';
import { type Plugin, RolldownMagicString } from 'rolldown';
import { Visitor } from 'rolldown/utils';

import { parseChunk } from './chunk-ast.ts';
import type { CompiledWasmModule } from './dependencies.ts';
import { type WasmCollector, wasmModuleName } from './wasm.ts';

/**
 * The WebAssembly a package carries in its own JavaScript, taken out of it and uploaded as a file.
 *
 * A package that has to run wherever it is installed often embeds its WebAssembly as base64, decodes
 * it and has the bytes compiled: Prisma 7's query compiler, shiki's regular expression engine,
 * hash-wasm, yoga-layout, libsodium, the Workflow SDK's QuickJS. Workers refuses that (`Wasm code
 * generation disallowed by embedder`): it compiles a module when a Function is uploaded, or not at
 * all. The build passed all the same, and the first request to reach the package failed.
 *
 * So each module found in the code a Function is bundled from is given to the Function as a file of
 * its own (`wasm.ts`), and its base64 replaced by that of a stand-in, a small module that names it
 * (`standInFor`, in `@stayingupwind/core`). The package decodes the stand-in as it would its own,
 * with whatever decoder it brought, and the runtime answers its compile with the module named
 * (`embedded-wasm.ts` in the runtime). Nothing else of the package is touched.
 *
 * The base64 could stay, and the bytes be known by their digest when they are compiled. But an
 * isolate loads it with the rest of the code, 4.6 MB each time a bundle has Prisma's: in an app with
 * two Prisma clients, workerd took a sixth longer to start and 40 MB more memory.
 *
 * Only a string that is a module and nothing else, bare or as a data URI (Emscripten's way), and one
 * this build's own engine finds valid. A module inside a longer string is left where it is: that is
 * the text of a script or a page, which a browser is sent and compiles for itself. A string that is a
 * whole module is taken for one the Function compiles, which is what a package has it in its code
 * for. A module a route only sends to a browser is a file's to serve, from `public/`, as the stand-in
 * says to whoever opens it.
 */

/** A string that begins with the header of a module (`\0asm`, version 1) or of gzip, in base64. */
const MAY_EMBED = /["'`,](?:AGFzbQEAAAA|H4sI)/u;
/** The whole of such a string, between its quotes. */
const EMBEDDED = /^(?:data:[^,]*,)?(?<base64>(?:AGFzbQEAAAA|H4sI)[\w+/-]+={0,2})$/u;
const GZIP = 'H4sI';

/** A place in a module's code. */
interface Span {
  readonly start: number;
  readonly end: number;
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
 * request asks for it. So a module decompressed this way has a stand-in that is not compressed, and
 * the promise is of the very bytes that were decoded.
 */
interface Decompression extends Span {
  /** What is decompressed: `binary`, or its value where a minifier wrote that in its place. */
  readonly given: Span;
  /**
   * Where that is decoded: right there, or where the variable is declared in the same function. The
   * name may be another's in any other, the argument of one that decompresses whatever it is given.
   */
  readonly decoded: Span;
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

/** What there is to know of a module's code: its strings, and what it decompresses. */
function read(code: string): {
  /** The text of each string written in one piece: where it is, between its quotes. */
  readonly strings: readonly Span[];
  readonly decompressions: readonly Decompression[];
} {
  const strings: Span[] = [];
  const decompressions: Decompression[] = [];
  /** What each variable was declared as, in the function being read and in those around it. */
  const functions = [new Map<string, Span>()];
  const enter = (): void => {
    functions.push(new Map());
  };
  const leave = (): void => {
    functions.pop();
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
      if (typeof value === 'string') strings.push({ start: start + 1, end: end - 1 });
    },
    TemplateLiteral({ expressions, start, end }) {
      if (expressions.length === 0) strings.push({ start: start + 1, end: end - 1 });
    },
    VariableDeclarator({ id, init }) {
      if (init !== null && id.type === 'Identifier') functions.at(-1)?.set(id.name, init);
    },
    CallExpression(node) {
      const given = decompressedBy(node);
      const decoded = given?.type === 'Identifier' ? functions.at(-1)?.get(given.name) : given;
      if (given !== undefined && decoded !== undefined) {
        decompressions.push({ start: node.start, end: node.end, given, decoded });
      }
    },
  }).visit(parseChunk(code));
  /* eslint-enable @typescript-eslint/naming-convention */
  return { strings, decompressions };
}

interface EmbeddedModule extends Span {
  readonly bytes: Uint8Array;
  readonly gzipped: boolean;
}

/** The module written at `string`, plain or gzipped; `undefined` for anything that is not a whole one. */
function moduleAt(code: string, string: Span): EmbeddedModule | undefined {
  const base64 = EMBEDDED.exec(code.slice(string.start, string.end))?.groups?.['base64'];
  if (base64 === undefined) {
    return undefined;
  }
  const { end } = string;
  const start = end - base64.length;
  const decoded = Buffer.from(base64, 'base64');
  const gzipped = base64.startsWith(GZIP);
  try {
    const bytes = new Uint8Array(gzipped ? gunzipSync(decoded) : decoded);
    return WebAssembly.validate(bytes) ? { start, end, bytes, gzipped } : undefined;
  } catch {
    // Not gzip after all, or not all of it.
    return undefined;
  }
}

function within(inner: Span, outer: Span): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

/** A module that was taken out of `file`, and the text that was left in its place. */
interface TakenModule {
  readonly file: string;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly left: string;
}

/**
 * Takes the WebAssembly out of each module of a bundle, for the Function's `wasm` to carry. Left out
 * of a bundle for Node.js, which compiles what a package hands it.
 */
export function embeddedWasmPlugin(
  wasm: WasmCollector,
  onEmbedded: (embedded: CompiledWasmModule) => void,
): Plugin {
  const taken: TakenModule[] = [];
  return {
    name: 'upwind-embedded-wasm',
    transform: {
      filter: { code: MAY_EMBED, moduleType: ['js'] },
      async handler(code, id) {
        const { strings, decompressions } = read(code);
        const embedded = strings.flatMap((string) => moduleAt(code, string) ?? []);
        if (embedded.length === 0) {
          return null;
        }
        const rewritten = new RolldownMagicString(code);
        const unneeded = decompressions.filter(({ decoded }) =>
          embedded.some((module) => within(module, decoded)),
        );
        for (const { start, end, given } of unneeded) {
          rewritten.overwrite(start, given.start, 'Promise.resolve(');
          rewritten.overwrite(given.end, end, ')');
        }
        for (const module of embedded) {
          const sha256 = await sha256Hex(module.bytes);
          const standIn = standInFor(sha256);
          const plain = !module.gzipped || unneeded.some(({ decoded }) => within(module, decoded));
          const left = Buffer.from(plain ? standIn : gzipSync(standIn)).toString('base64');
          rewritten.overwrite(module.start, module.end, left);
          taken.push({ file: id, sha256, bytes: module.bytes, left });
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
      for (const { file, sha256, bytes, left } of taken) {
        if (code.some((text) => text.includes(left))) {
          wasm.embed(sha256, bytes);
          onEmbedded({ file, module: wasmModuleName(sha256) });
        }
      }
    },
  };
}
