import { jsLiteral } from '../codegen.ts';
import type { WorkflowEngine } from '../workflow.ts';
import { occurrencesOf, type Patch, Rewrite } from './types.ts';

const NAME = 'workflow-quickjs-modules';
/** Any module of the server output's: Webpack keeps the state in the flow route's own, not in a chunk. */
const SERVER_MODULE = /\/server\/(?:app|chunks)\/.*\.js$/u;
const KEY = '@workflow/core//quickjsPrecompiledModules';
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
  name: NAME,
  target: SERVER_MODULE,
  matchesFile: (_file, ctx) => ctx.workflowEngine !== undefined,
  marker: (source) => source.includes(KEY),
  reaches: ['build-output'],
  apply(source, file, ctx) {
    const rewrite = new Rewrite(NAME, file, source);
    if (ctx.workflowEngine === undefined) {
      throw rewrite.fail('this Function was given no engine to provide');
    }
    // Every mention of the key, so that a copy of the module in a shape this does not read is not
    // left asking for files.
    const count = occurrencesOf(source, KEY);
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
