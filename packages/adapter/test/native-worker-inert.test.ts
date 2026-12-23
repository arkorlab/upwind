import { parseAst } from 'rolldown/parseAst';
import { describe, expect, it } from 'vitest';

import { nativeBindings, walk } from '../src/native-ast.ts';
import { workerModuleIsInert } from '../src/native-worker-inert.ts';
import { retainedWorkerCapabilityNodes } from '../src/native-worker.ts';

/**
 * Ways a chunk names `worker_threads` and takes nothing from it that starts a Worker. The first is
 * the line Turbopack's runtime opens with, which is in every Function built from its output.
 */
const INERT: readonly (readonly [string, string])[] = [
  ['no mention of the module', 'const fs = require("node:fs"); module.exports = fs;'],
  [
    "Turbopack's runtime",
    'try { var { workerData } = require("worker_threads"); workerData?.globals && Object.assign(globalThis, workerData.globals); } catch {}',
  ],
  [
    'several data names',
    'const { isMainThread, threadId: id, parentPort = null } = require("node:worker_threads"); module.exports = { isMainThread, id, parentPort };',
  ],
  [
    'data handed on',
    'const { workerData } = require("worker_threads"); module.exports = { workerData, list: [workerData], call: String(workerData) };',
  ],
  [
    'data returned and exported',
    'const { workerData } = require("worker_threads"); exports.read = () => workerData; exports.make = function () { return { workerData }; };',
  ],
  [
    'the name as plain data',
    'const builtins = ["fs", "worker_threads"]; module.exports = builtins.includes("node:worker_threads");',
  ],
  ['the name resolved, not required', 'module.exports = require.resolve("worker_threads");'],
];

/** Ways that keep hold of the module, or could, each of which the analysis has to decide. */
const HELD: readonly (readonly [string, string])[] = [
  ['the constructor taken', 'const { Worker } = require("worker_threads"); new Worker("a");'],
  ['the namespace kept', 'const threads = require("worker_threads"); new threads.Worker("a");'],
  [
    'the rest taken',
    'const { workerData, ...rest } = require("worker_threads"); new rest.Worker("a");',
  ],
  ['a computed name', 'const { [name]: Made } = require("worker_threads"); new Made("a");'],
  ['a quoted name', 'const { "Worker": Made } = require("worker_threads"); new Made("a");'],
  ['the default taken', 'const { default: threads } = require("worker_threads"); threads.Worker;'],
  ['a member read off the call', 'new (require("worker_threads").Worker)("a");'],
  ['the call handed on', 'start(require("node:worker_threads"));'],
  ['the call returned', 'exports.threads = () => require("worker_threads");'],
  [
    'the call assigned',
    'let threads; threads = require("worker_threads"); new threads.Worker("a");',
  ],
  ['a static import', 'import { Worker } from "node:worker_threads"; new Worker("a");'],
  [
    'a dynamic import',
    'export const made = import("worker_threads").then((m) => new m.Worker("a"));',
  ],
  ['a re-export', 'export { Worker } from "worker_threads";'],
  ['a re-export of everything', 'export * from "node:worker_threads";'],
  ['a name in a template', 'const threads = require(`worker_threads`); new threads.Worker("a");'],
];

function treeOf(source: string) {
  const program = parseAst(source);
  return { program, tree: walk(program) };
}

describe('a chunk that names worker_threads and takes nothing from it', () => {
  it.each(INERT)('is recognised: %s', (_name, source) => {
    expect(workerModuleIsInert(treeOf(source).tree)).toBe(true);
  });

  it.each(HELD)('is not assumed where the module is held: %s', (_name, source) => {
    expect(workerModuleIsInert(treeOf(source).tree)).toBe(false);
  });

  // The shortcut stands in for the analysis, so every chunk it lets through has to be one the
  // analysis finds nothing in — on either target, and whichever calls it takes for a `require`.
  it.each(INERT)('holds no capability the analysis would find: %s', (_name, source) => {
    const { program, tree } = treeOf(source);
    const bindings = nativeBindings(program);
    const declarations = new Set(tree.filter((node) => node.type === 'VariableDeclarator'));
    for (const nodeTarget of [false, true]) {
      for (const requires of [undefined, declarations]) {
        expect(
          retainedWorkerCapabilityNodes(tree, bindings, requires, { nodeTarget }),
        ).toStrictEqual([]);
      }
    }
  });

  it('is not vacuous: the analysis does find capabilities where the module is held', () => {
    const found = HELD.filter(([, source]) => {
      const { program, tree } = treeOf(source);
      return (
        retainedWorkerCapabilityNodes(tree, nativeBindings(program), undefined, {
          nodeTarget: true,
        }).length > 0
      );
    });

    expect(found.length).toBeGreaterThan(5);
  });
});
