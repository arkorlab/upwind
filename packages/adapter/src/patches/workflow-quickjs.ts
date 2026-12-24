import { createHash } from 'node:crypto';
import path from 'node:path';

import { jsLiteral } from '../codegen.ts';
import { arkorWasmGlobal } from '../wasm.ts';
import {
  EMBEDDED_WASM_CALL,
  EXTENSION_SUFFIX,
  INTERPRETER_FILE,
  isQuickjsAssetsChunk,
  namedEngineFiles,
  PRECOMPILED_MODULES,
} from '../workflow.ts';
import { type Patch, type PatchContext, type PatchResult, Rewrite } from './types.ts';

/** How much of a call a refusal quotes, to say which one it could not read. */
const QUOTED_CHARACTERS = 40;

/**
 * The Workflow SDK compiles its QuickJS engine with `WebAssembly.compile` on the first run, which
 * workerd refuses: no code is generated at run time there, WebAssembly included. So each module of
 * the engine becomes one the Function carries — Cloudflare compiles it when the Function is
 * uploaded — and the engine reads it from the global `wasm.mjs` publishes it under. How it is made
 * to depends on where the release of the SDK keeps the bytes.
 *
 * Before 5.12 they are in the chunk itself:
 *
 * ```js
 * function decodeBase64(b64) { … return Buffer.from(b64, 'base64') … }
 * const quickjsWasm = decodeBase64('AGFzbQEAAAA…');
 * export const quickjsExtensions = [{ name: 'encoding', wasm: decodeBase64('AGFzbQEAAAA…') }, …];
 * ```
 *
 * Each call that decoded one becomes a read of its global. The bytes are not in the bundle any
 * more, which is a megabyte and a half of strings the Function no longer parses. What the engine
 * then hands `WebAssembly.compile` is a module that is already compiled, which the workflow
 * Function's runtime answers with that very module (`workflow.ts` in the runtime): the engine's own
 * loader for its extensions already takes a module as it is.
 *
 * From 5.12 on the chunk names the files that hold them, and the sha256 of each:
 *
 * ```js
 * export const quickjsAssetDigests = { 'quickjs.wasm': '5444a33a…', 'encoding.so': 'd501aa2a…', … };
 * ```
 *
 * They are read and compiled only where no host handed the engine its modules compiled, with the
 * SDK's `setPrecompiledQuickJSModules()`. So the chunk hands it them, in a statement at its end.
 *
 * The chunk is found by `marker`, since Turbopack names it by a hash; each module of its engine
 * must have been offered to the Function before it was bundled (`offerEngineWasm`), so one the patch
 * does not find published fails the build rather than a run. The minifier may name the decoder
 * anything; it stays one identifier called with one string literal.
 */

const NAME = 'workflow-quickjs-wasm';
const TARGET = /\/server\/chunks\/.*\.js$/u;
const BASE64_OF_CALL = /(?<quote>["'`])(?<base64>AGFzbQEAAAA[\d+/A-Za-z]*={0,2})\k<quote>/u;
/** What would mean a module was left behind, still to be decoded and compiled. */
const LEFTOVERS = [/["'`]AGFzbQEAAAA/u];

function sha256Of(base64: string): string {
  return createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
}

/** The global a module of the engine is read from, which the Function has to have been given. */
function moduleGlobal(rewrite: Rewrite, sha256: string, ctx: PatchContext): string {
  if (ctx.engineWasm?.has(sha256) !== true) {
    throw rewrite.fail(`the module ${sha256} was not offered to this Function`);
  }
  return arkorWasmGlobal(sha256);
}

/** Every module the chunk embeds, read from its global instead. */
function readEmbedded(rewrite: Rewrite, ctx: PatchContext): PatchResult {
  const count = [...rewrite.contents.matchAll(EMBEDDED_WASM_CALL)].length;
  if (count === 0) {
    throw rewrite.fail('it embeds no WebAssembly module in the shape this patch reads');
  }
  const globals: string[] = [];
  const result = rewrite
    .replace(
      EMBEDDED_WASM_CALL,
      (match) => {
        const base64 = BASE64_OF_CALL.exec(match)?.groups?.['base64'];
        if (base64 === undefined) {
          throw rewrite.fail(
            `could not read the module out of ${match.slice(0, QUOTED_CHARACTERS)}…`,
          );
        }
        const global = moduleGlobal(rewrite, sha256Of(base64), ctx);
        globals.push(global);
        return `globalThis.${global}`;
      },
      count,
      'an embedded WebAssembly module',
    )
    .forbid(LEFTOVERS, 'an embedded WebAssembly module');
  return {
    contents: result.contents,
    edits: result.edits,
    notes: [`embedded WebAssembly: ${String(count)} modules (${globals.join(', ')})`],
  };
}

/**
 * The modules of the files the chunk names, handed to the engine as `setPrecompiledQuickJSModules()`
 * hands them over. That function is not called: the copy of it the engine reads through is compiled
 * into a chunk nothing outside it can import, and all it does is set this one property. A chunk is
 * evaluated before anything in it runs, so they are there when the engine first looks, and an
 * application that called the function itself has already set its own, which are kept.
 */
function handOver(
  rewrite: Rewrite,
  files: ReadonlyMap<string, string>,
  ctx: PatchContext,
): PatchResult {
  const globals = [...files].map(
    ([file, sha256]) => [file, moduleGlobal(rewrite, sha256, ctx)] as const,
  );
  const { [INTERPRETER_FILE]: interpreter, ...extensions } = Object.fromEntries(globals);
  if (interpreter === undefined) {
    throw rewrite.fail(`it names no ${INTERPRETER_FILE}`);
  }
  const { contents } = rewrite.append(
    [
      '',
      `;(globalThis[Symbol.for(${jsLiteral(PRECOMPILED_MODULES)})] ??= {}).modules ??= {`,
      `  quickjs: globalThis.${interpreter},`,
      '  extensions: {',
      ...Object.entries(extensions).map(
        ([file, global]) =>
          `    ${jsLiteral(path.basename(file, EXTENSION_SUFFIX))}: globalThis.${global},`,
      ),
      '  },',
      '};',
      '',
    ].join('\n'),
  );
  return {
    contents,
    edits: 1,
    notes: [
      `named WebAssembly: ${String(globals.length)} modules (${globals.map(([, global]) => global).join(', ')})`,
    ],
  };
}

export const workflowQuickjsWasmPatch: Patch = {
  name: NAME,
  target: TARGET,
  marker: isQuickjsAssetsChunk,
  // The chunk Turbopack put the SDK's asset module in, which only a build has.
  reaches: ['build-output'],
  apply(source, file, ctx) {
    const rewrite = new Rewrite(NAME, file, source);
    const files = namedEngineFiles(source);
    return files.size === 0 ? readEmbedded(rewrite, ctx) : handOver(rewrite, files, ctx);
  },
};
