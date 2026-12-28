import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown, type OutputChunk } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { nativeBindings, walk } from '../src/native-ast.ts';
import { nativeLoadsPlugin } from '../src/native-loads.ts';
import { hasRetainedWorkerCapability, mayUseNodeWorker } from '../src/native-worker.ts';

const WORKER_DATA = "var { workerData } = require('worker_threads');";

describe('the inputs to Node Worker analysis', () => {
  it.each([
    'const Worker = class {}; new Worker();',
    `${WORKER_DATA} if (workerData?.__turbopack_globals__) Object.assign(globalThis, workerData);`,
    `${WORKER_DATA} const {workerData: data} = require("node:worker_threads"); use(data);`,
  ])('rules out only code the full analysis also clears: %s', (source) => {
    const program = parseAst(source);
    const tree = walk(program);

    expect(mayUseNodeWorker(tree)).toBe(false);
    expect(hasRetainedWorkerCapability(tree, nativeBindings(program))).toBe(false);
  });

  it.each([
    "const {Worker} = require('worker_threads'); new Worker('child.js');",
    "const {workerData: data, ...rest} = require('worker_threads'); new rest.Worker('child.js');",
    "const {[key]: Thread} = require('node:worker_threads'); new Thread('child.js');",
    "{ const {Worker: workerData} = require('worker_threads'); new workerData('child.js'); }",
    String.raw`const threads = require('worker\x5fthreads'); new threads.Worker('child.js');`,
    'const threads = await import(`node:worker_threads`); new threads.Worker("child.js");',
    "export {Worker} from 'worker_threads';",
  ])('checks every other Worker source beside a data read: %s', (source) => {
    const program = parseAst(WORKER_DATA + source);
    const tree = walk(program);

    expect(mayUseNodeWorker(tree)).toBe(true);
    expect(hasRetainedWorkerCapability(tree, nativeBindings(program))).toBe(true);
  });
});

interface FixtureOptions {
  readonly nativeCode?: string;
  readonly onlyNative?: boolean;
  readonly shared?: boolean;
}

describe('retained Worker capability source ownership', () => {
  let directory: string;
  let native: string;
  let worker: string;
  let binary: string;

  beforeEach(async () => {
    const prefix = path.join(tmpdir(), 'upwind-worker-origin-');
    const temporary = await mkdtemp(prefix);
    directory = await realpath(temporary);
    native = path.join(directory, 'native.mjs');
    worker = path.join(directory, 'worker.mjs');
    binary = path.join(directory, 'addon.node');
    await writeFile(binary, new Uint8Array([0, 1, 2]));
    await writeFile(path.join(directory, 'package.json'), '{"type":"module"}');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function bundle(compress: boolean, options: FixtureOptions = {}) {
    const entry = path.join(directory, 'entry.mjs');
    const nativeCode = options.nativeCode ?? "export const nativeValue=require('./addon.node');";
    await writeFile(native, nativeCode);
    await writeFile(
      worker,
      "import {Worker} from 'node:worker_threads';export const start=()=>new Worker('source',{eval:true});",
    );
    await writeFile(
      entry,
      options.onlyNative === true
        ? "export * from './native.mjs';"
        : "export * from './native.mjs';export {start} from './worker.mjs';",
    );
    const assets = options.shared === true ? { native, binary, worker } : { native, binary };
    const proof = nativeLoadsPlugin([{ id: '/native', assets }], {
      nodeTarget: true,
    });
    await using build = await rolldown({
      input: entry,
      platform: 'neutral',
      plugins: [proof.plugin],
      external: ['node:worker_threads'],
    });
    const output = await build.generate({
      format: 'esm',
      minify: { compress, mangle: false, codegen: { removeWhitespace: compress } },
    });
    const chunk = output.output.find((item): item is OutputChunk => item.type === 'chunk');
    if (chunk === undefined) throw new Error('Expected the authored route chunk');
    return { chunk, proof };
  }

  it.each([false, true])(
    'refuses a native load bundled beside a Worker of another route (compress %s)',
    async (compress) => {
      const { chunk, proof } = await bundle(compress);
      const program = parseAst(chunk.code);

      expect(hasRetainedWorkerCapability(walk(program), nativeBindings(program))).toBe(true);
      await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
    },
  );

  it('refuses the Worker of a source that owns the binary', async () => {
    const { chunk, proof } = await bundle(true, { shared: true });

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });

  it('refuses a Worker beside a traced binary that nothing loads', async () => {
    const { chunk, proof } = await bundle(true, { nativeCode: 'export const nativeValue=41;' });

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });

  it('checks the actual native-only entry closure after unrelated route removal', async () => {
    const { chunk, proof } = await bundle(true, { onlyNative: true });

    expect(Object.keys(chunk.modules)).not.toContain(worker);
    await expect(proof.retained(chunk)).resolves.toMatchObject([
      { kind: 'direct', owners: ['/native'] },
    ]);
  });

  it.each([
    "import {Worker} from 'node:worker_threads';export function start(){try{return new Worker('source',{eval:true});}catch{return {fallback:true};}}",
    "import {Worker} from 'node:worker_threads';export function start(){try{return new Worker.prototype.constructor('source',{eval:true});}catch{return {fallback:true};}}",
    "import threads from 'node:worker_threads';function attempt(){try{return new threads.Worker('source',{eval:true});}catch{return {fallback:true};}}export {attempt};",
    "import {Worker} from 'node:worker_threads';let start;try{start=()=>new Worker('source',{eval:true});}catch{start=()=>42;}export {start};",
    "import {Worker} from 'node:worker_threads';export function get(){try{return Worker;}catch{return ()=>42;}}",
    "import {Worker} from 'node:worker_threads';export function get(){try{return Worker.bind(null);}catch{return ()=>42;}}",
    "import {Worker} from 'node:worker_threads';export function start(){try{return new Worker('source',{eval:true});}catch(error){throw error;}}",
    "import {Worker} from 'node:worker_threads';import threads from 'node:worker_threads';Worker.prototype.constructor=globalThis.other;export function start(){try{return new threads.Worker.prototype.constructor('source');}catch{return 42;}}",
  ])('refuses a constructor whatever becomes of its failure: %s', async (nativeCode) => {
    const { chunk, proof } = await bundle(true, { onlyNative: true, nativeCode });

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });
});
