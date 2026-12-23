import { parseAst } from 'rolldown/parseAst';
import { describe, expect, it } from 'vitest';

import { nativeBindings, walk } from '../src/native-ast.ts';
import { textShowsNoNodeWorker } from '../src/native-worker-inert.ts';
import { mayUseNodeWorker, retainedWorkerCapabilityNodes } from '../src/native-worker.ts';

/** Chunks whose text alone shows they could start no Worker, as Rolldown writes them and as a person would. */
const SHOWN_BY_TEXT: readonly (readonly [string, string])[] = [
  ['no mention of the module', 'const fs=require("node:fs");module.exports=fs;'],
  [
    "Turbopack's runtime, minified",
    'if(typeof require<`u`)try{var{workerData}=require("worker_threads");workerData?.x}catch{}',
  ],
  ['the name in a template', 'var{workerData}=require(`worker_threads`);use(workerData);'],
  ['the prefixed name', "const { workerData } = require('node:worker_threads');"],
  ['the data under another name', 'let{workerData:a}=require("worker_threads"),c=a??1;'],
  ['the end of a block', 'try{var{workerData}=require("worker_threads")}catch{}'],
  ['the head of a loop', 'for(var{workerData}=require("worker_threads");;)break;'],
  [
    'the same line twice',
    'var{workerData}=require("worker_threads");{let{workerData:b}=require("worker_threads");}',
  ],
];

/**
 * Text that looks like the declaration and is not it, or is it and takes more than the data. Each
 * is left to the parse, and several are exactly what the analysis refuses.
 */
const NOT_SHOWN_BY_TEXT: readonly (readonly [string, string])[] = [
  ['the constructor taken', 'var{Worker}=require("worker_threads");new Worker("a");'],
  ['the constructor renamed', 'var{Worker:W}=require("worker_threads");new W("a");'],
  [
    'the constructor beside the data',
    'var{workerData,Worker}=require("worker_threads");new Worker("a");',
  ],
  ['other data', 'var{threadId}=require("worker_threads");'],
  ['the default taken', 'var{default:t}=require("worker_threads");new t.Worker("a");'],
  ['a rest element', 'var{workerData,...rest}=require("worker_threads");new rest.Worker("a");'],
  ['a computed key', 'var{[name]:Made}=require("worker_threads");new Made("a");'],
  ['a default value', 'var{workerData=make()}=require("worker_threads");'],
  ['a pattern under the data', 'var{workerData:{Worker}}=require("worker_threads");'],
  ['a dynamic import', 'var{workerData}=import("worker_threads");'],
  ['an awaited import', 'const{Worker:W}=await import("worker_threads");new W("a");'],
  ['a static import', 'import{Worker}from"node:worker_threads";new Worker("a");'],
  ['a re-export', 'export{Worker}from"worker_threads";'],
  ['a member read off the call', 'var{workerData}=require("worker_threads").x;'],
  ['the call called', 'var{workerData}=require("worker_threads")("a");'],
  ['the call called on the next line', 'var{workerData}=require("worker_threads")\n("a");'],
  ['the call in a condition', 'var{workerData}=require("worker_threads")||{};'],
  ['an assignment', 'var workerData;({workerData}=require("worker_threads"));'],
  ['a second declarator', 'var a=1,{workerData}=require("worker_threads");'],
  ['the namespace kept', 'var t=require("worker_threads");new t.Worker("a");'],
  ['another loader', 'var{workerData}=__require("worker_threads");'],
  ['a call after a line comment', '//var{workerData}=\nrequire("worker_threads");'],
  ['a call after a block comment', '/*var{workerData}=*/require("worker_threads");'],
  // eslint-disable-next-line no-template-curly-in-string -- the source under test is a template.
  ['a call inside a template', 'var s=`var{workerData}=${require("worker_threads")};`;'],
  ['a name in a list', 'var names=["fs","worker_threads"];'],
  ['a second argument', 'var{workerData}=require("worker_threads",more);'],
  ['a method of an object', 'var{workerData}=loader.require("worker_threads");'],
  [
    'the name spelled with an escape',
    String.raw`var t=require("worker\x5fthreads");new t.Worker("a");`,
  ],
  ['the name carried over a line', 'var t=require("worker_\\\nthreads");new t.Worker("a");'],
  [
    'the name with a letter escaped for nothing',
    String.raw`var t=require("wor\ker_threads");new t.Worker("a");`,
  ],
  ['the name as a binding', 'var{workerData:worker_threads}=require("worker_threads");'],
];

function treeOf(source: string) {
  const program = parseAst(source);
  return { program, tree: walk(program) };
}

describe('a chunk asked, as text, whether it could start a Node Worker', () => {
  it.each(SHOWN_BY_TEXT)('is answered where the text shows it could not: %s', (_name, source) => {
    expect(textShowsNoNodeWorker(source)).toBe(true);
  });

  it.each(NOT_SHOWN_BY_TEXT)('is left to the parse: %s', (_name, source) => {
    expect(textShowsNoNodeWorker(source)).toBe(false);
  });

  // The text stands in for the tree, which stands in for the analysis: a chunk the text answers
  // for must be one the tree answers the same way, and the analysis finds nothing in.
  it('never says more than the tree does', () => {
    const answered = [SHOWN_BY_TEXT, NOT_SHOWN_BY_TEXT]
      .flat()
      .filter(([, source]) => textShowsNoNodeWorker(source));
    const disagreeing = answered.filter(([, source]) => {
      const { program, tree } = treeOf(source);
      const found = retainedWorkerCapabilityNodes(tree, nativeBindings(program), undefined, {
        nodeTarget: true,
      });
      return mayUseNodeWorker(tree) || found.length > 0;
    });

    expect(answered).toHaveLength(SHOWN_BY_TEXT.length);
    expect(disagreeing).toStrictEqual([]);
  });

  it('is asked of chunks the tree does take for a possible Worker', () => {
    const possible = NOT_SHOWN_BY_TEXT.filter(([, source]) =>
      mayUseNodeWorker(treeOf(source).tree),
    );

    expect(possible.length).toBeGreaterThan(10);
  });
});
