import { parseAst } from 'rolldown/parseAst';
import { describe, expect, it } from 'vitest';

import { nativeBindings, walk } from '../src/native-ast.ts';
import { workerModuleIsInert, workerModuleTextIsInert } from '../src/native-worker-inert.ts';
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

/** Chunks whose text alone shows the one shape, as Rolldown writes it and as a person would. */
const SHOWN_BY_TEXT: readonly (readonly [string, string])[] = [
  ['no mention of the module', 'const fs=require("node:fs");module.exports=fs;'],
  [
    "Turbopack's runtime, minified",
    'if(typeof require<`u`)try{var{workerData}=require("worker_threads");workerData?.x}catch{}',
  ],
  ['the name in a template', 'var{workerData}=require(`worker_threads`);use(workerData);'],
  ['the prefixed name', "const { threadId, isMainThread: main } = require('node:worker_threads');"],
  ['a renamed loader', 'let{workerData:a,threadId:b}=__require("worker_threads"),c=a??b;'],
  ['the end of a block', 'try{var{workerData}=require("worker_threads")}catch{}'],
  ['the head of a loop', 'for(var{threadId}=require("worker_threads");;)break;'],
  [
    'the same line twice',
    'var{workerData}=require("worker_threads");{let{threadId}=require("worker_threads");}',
  ],
];

/**
 * Text that looks like the shape and is not it, or is it and takes a Worker. Each is left to the
 * parse, and several are exactly the cases the tree refuses.
 */
const NOT_SHOWN_BY_TEXT: readonly (readonly [string, string])[] = [
  ['the constructor taken', 'var{Worker}=require("worker_threads");new Worker("a");'],
  ['the constructor renamed', 'var{Worker:W}=require("worker_threads");new W("a");'],
  [
    'the constructor among others',
    'var{workerData,Worker}=require("worker_threads");new Worker("a");',
  ],
  ['the default taken', 'var{default:t}=require("worker_threads");new t.Worker("a");'],
  ['a rest element', 'var{workerData,...rest}=require("worker_threads");new rest.Worker("a");'],
  ['a computed key', 'var{[name]:Made}=require("worker_threads");new Made("a");'],
  ['a default value', 'var{workerData=make()}=require("worker_threads");'],
  ['a dynamic import', 'var{workerData}=import("worker_threads");'],
  ['an awaited import', 'const{Worker:W}=await import("worker_threads");new W("a");'],
  ['a member read off the call', 'var{workerData}=require("worker_threads").x;'],
  ['the call called', 'var{workerData}=require("worker_threads")("a");'],
  ['the call called on the next line', 'var{workerData}=require("worker_threads")\n("a");'],
  ['the call in a condition', 'var{workerData}=require("worker_threads")||{};'],
  ['an assignment', 'var workerData;({workerData}=require("worker_threads"));'],
  ['a second declarator', 'var a=1,{workerData}=require("worker_threads");'],
  ['the namespace kept', 'var t=require("worker_threads");new t.Worker("a");'],
  ['a call after a line comment', '//var{a}=\nstart("worker_threads");'],
  ['a call after a block comment', '/*var{a}=*/start("worker_threads");'],
  // eslint-disable-next-line no-template-curly-in-string -- the source under test is a template.
  ['a call inside a template', 'var s=`var{a}=${start("worker_threads")};`;'],
  ['a call after a pattern', 'var{a}=/x/g("worker_threads");'],
  ['a name in a list', 'var names=["fs","worker_threads"];'],
  ['a second argument', 'var{workerData}=require("worker_threads",more);'],
  ['a method of an object', 'var{workerData}=loader.require("worker_threads");'],
  [
    'the name spelled with an escape',
    String.raw`var t=require("worker\x5fthreads");new t.Worker("a");`,
  ],
  ['the name carried over a line', 'var t=require("worker_\\\nthreads");new t.Worker("a");'],
  ['the name as a binding', 'var{worker_threads}=require("worker_threads");'],
];

describe('the same question asked of a chunk as text', () => {
  it.each(SHOWN_BY_TEXT)('is answered where the text shows the shape: %s', (_name, source) => {
    expect(workerModuleTextIsInert(source)).toBe(true);
  });

  it.each(NOT_SHOWN_BY_TEXT)('is left to the parse: %s', (_name, source) => {
    expect(workerModuleTextIsInert(source)).toBe(false);
  });

  it.each(HELD)('is left to the parse where the module is held: %s', (_name, source) => {
    expect(workerModuleTextIsInert(source)).toBe(false);
  });

  // The text stands in for the tree, which stands in for the analysis: a chunk the text answers
  // for must be one the tree answers the same way.
  it('never says more than the tree does', () => {
    const answered = [SHOWN_BY_TEXT, NOT_SHOWN_BY_TEXT, INERT, HELD]
      .flat()
      .filter(([, source]) => workerModuleTextIsInert(source));
    const disagreeing = answered.filter(([, source]) => {
      const { program, tree } = treeOf(source);
      const found = retainedWorkerCapabilityNodes(tree, nativeBindings(program), undefined, {
        nodeTarget: true,
      });
      return !workerModuleIsInert(tree) || found.length > 0;
    });

    expect(answered.length).toBeGreaterThanOrEqual(SHOWN_BY_TEXT.length);
    expect(disagreeing).toStrictEqual([]);
  });
});
