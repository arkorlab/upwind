import { createHash } from 'node:crypto';

import { jsLiteral } from '../codegen.ts';
import { arkorWasmGlobal } from '../wasm.ts';
import { EMBEDDED_WASM_CALL, isQuickjsAssetsChunk, type WorkflowEngine } from '../workflow.ts';
import { occurrencesOf, type Patch, Rewrite } from './types.ts';

/**
 * The Workflow SDK's QuickJS engine, handed to it compiled, in the two shapes the SDK has shipped it
 * in: embedded in a chunk up to 5.11, read from files beside the flow route from 5.12. A build
 * reaches exactly one of the two patches, and which is the SDK release's business; a workflow
 * Function that reached neither has no engine, and fails the build (`auditEngine` in
 * `workflow-function.ts`).
 */

/** How much of a call a refusal quotes, to say which one it could not read. */
const QUOTED_CHARACTERS = 40;

/**
 * Up to 5.11, the engine carries its WebAssembly in its own source:
 *
 * ```js
 * function decodeBase64(b64) { … return Buffer.from(b64, 'base64') … }
 * const quickjsWasm = decodeBase64('AGFzbQEAAAA…');
 * export const quickjsExtensions = [{ name: 'encoding', wasm: decodeBase64('AGFzbQEAAAA…') }, …];
 * ```
 *
 * and compiles it with `WebAssembly.compile` on the first run, which workerd refuses: no code is
 * generated at run time there, WebAssembly included. So each embedded module becomes a module the
 * Function carries — Cloudflare compiles it when the Function is uploaded — and each call that
 * decoded one becomes a read of the global `wasm.mjs` publishes it under. The bytes are not in the
 * bundle any more, which is a megabyte and a half of strings the Function no longer parses.
 *
 * What the engine then hands `WebAssembly.compile` is a module that is already compiled, which the
 * workflow Function's runtime answers with that very module (`workflow.ts` in the runtime): the
 * engine's own loader for its extensions already takes a module as it is.
 *
 * The chunk is found by `marker`, since Turbopack names it by a hash; each module it embeds must
 * have been offered to the Function before it was bundled (`offerEmbeddedWasm`), so a literal the
 * patch does not find published fails the build rather than a run. The minifier may name the
 * decoder anything; it stays one identifier called with one string literal.
 */

const NAME = 'workflow-quickjs-wasm';
const TARGET = /\/server\/chunks\/.*\.js$/u;
const BASE64_OF_CALL = /(?<quote>["'`])(?<base64>AGFzbQEAAAA[\d+/A-Za-z]*={0,2})\k<quote>/u;
/** What would mean a module was left behind, still to be decoded and compiled. */
const LEFTOVERS = [/["'`]AGFzbQEAAAA/u];

function sha256Of(base64: string): string {
  return createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
}

export const workflowQuickjsWasmPatch: Patch = {
  name: NAME,
  target: TARGET,
  marker: isQuickjsAssetsChunk,
  // The chunk Turbopack put the SDK's asset module in, which only a build has.
  reaches: ['build-output'],
  apply(source, file, ctx) {
    const rewrite = new Rewrite(NAME, file, source);
    const count = [...source.matchAll(EMBEDDED_WASM_CALL)].length;
    if (count === 0) {
      throw rewrite.fail('it embeds no WebAssembly module in the shape this patch reads');
    }
    const published = ctx.embeddedWasm ?? new Set<string>();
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
          const sha256 = sha256Of(base64);
          if (!published.has(sha256)) {
            throw rewrite.fail(`the module ${sha256} was not offered to this Function`);
          }
          const global = arkorWasmGlobal(sha256);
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
  },
};

const PROVIDED_NAME = 'workflow-quickjs-modules';
/** Any module of the server output's: Webpack keeps the state in the flow route's own, not in a chunk. */
const SERVER_MODULE = /\/server\/(?:app|chunks)\/.*\.js$/u;
const PROVIDED_KEY = '@workflow/core//quickjsPrecompiledModules';
/**
 * The state as the SDK makes it: its key, the version of its shape, and what it holds until a host
 * provides the modules. The version is part of what is matched, since a state of another shape would
 * be read otherwise than what is put here says.
 */
const EMPTY_STATE =
  /(?<made>["'`]@workflow\/core\/\/quickjsPrecompiledModules["'`]\s*,\s*1\s*,\s*\(\)\s*=>\s*\(\s*\{\s*modules\s*:\s*)(?:undefined|void 0)(?=\s*\})/gu;

/** The modules as `setPrecompiledQuickJSModules()` takes them, each read from where `wasm.mjs` publishes it. */
function providedSource(engine: WorkflowEngine): string {
  const extensions = Object.entries(engine.extensions).map(
    ([name, global]) => `${jsLiteral(name)}:globalThis.${global}`,
  );
  return `{quickjs:globalThis.${engine.quickjs},extensions:{${extensions.join(',')}}}`;
}

/**
 * From 5.12, the engine is files the flow route reads and compiles on the first run, unless its host
 * provided them compiled: `setPrecompiledQuickJSModules()`, which the SDK has for a platform that
 * compiles no WebAssembly at run time, and which is asked before any file is read.
 *
 * ```js
 * const provided = globalSingleton('@workflow/core//quickjsPrecompiledModules', 1, () => ({ modules: undefined }));
 * export function setPrecompiledQuickJSModules(modules) { provided.modules = modules; }
 * export function getPrecompiledQuickJSModules() { return provided.modules; }
 * ```
 *
 * Nothing in a flow route calls it, so the build leaves it out, and calling it from outside would
 * put a second copy of the SDK in the Function. So the state it sets starts out set: where the SDK
 * makes it, holding the modules the Function carries (`carryEngine`). A project that provides its
 * own still has the last word, as with the World.
 *
 * The workflow Function's alone: any other Function that has this module has no engine to run.
 */
export const workflowQuickjsModulesPatch: Patch = {
  name: PROVIDED_NAME,
  target: SERVER_MODULE,
  matchesFile: (_file, ctx) => ctx.workflowEngine !== undefined,
  marker: (source) => source.includes(PROVIDED_KEY),
  reaches: ['build-output'],
  apply(source, file, ctx) {
    const rewrite = new Rewrite(PROVIDED_NAME, file, source);
    if (ctx.workflowEngine === undefined) {
      throw rewrite.fail('this Function was given no engine to provide');
    }
    // Every mention of the key, so that a copy of the module in a shape this does not read is not
    // left asking for files.
    const count = occurrencesOf(source, PROVIDED_KEY);
    const { contents, edits } = rewrite.expand(
      EMPTY_STATE,
      `$<made>${providedSource(ctx.workflowEngine)}`,
      count,
      'the modules a host provides',
    );
    const names = ['quickjs', ...Object.keys(ctx.workflowEngine.extensions)];
    return { contents, edits, notes: [`provided WebAssembly: ${names.join(', ')}`] };
  },
};
