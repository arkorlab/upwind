import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown, type OutputChunk } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { nativeLoadsPlugin } from '../src/native-loads.ts';

const SCALAR_THUNK =
  "module.exports=[1,ctx=>{const ns=ctx.x('node:worker_threads',()=>require('node:worker_threads'));ctx.v(ns.isMainThread);}];";
const RETURNS = [
  {
    name: 'application namespace',
    source: "exports.getNamespace=()=>require('node:worker_threads');",
    esm: false,
  },
  {
    name: 'stable namespace alias',
    source: "const threads=require('node:worker_threads');exports.getNamespace=()=>threads;",
    esm: false,
  },
  {
    name: 'application module',
    source: "import * as threads from 'node:worker_threads';export const getNamespace=()=>threads;",
    esm: true,
  },
  {
    name: 'resolved module',
    source:
      "const threads=await import('node:worker_threads');export const getNamespace=()=>threads;",
    esm: true,
  },
] as const;
const INDIRECT = [
  "const get=()=>require('node:worker_threads');exports.child=new (get().Worker)('source',{eval:true});",
  "module.exports=[1,ctx=>{const ns=ctx.x('node:worker_threads',()=>require('node:worker_threads'));ctx.v(new ns.Worker('source',{eval:true}));}];",
];
interface Options {
  readonly esm?: boolean;
}

describe('a Worker namespace that is returned', () => {
  let directory: string;
  let binary: string;

  beforeEach(async () => {
    const prefix = path.join(tmpdir(), 'upwind-worker-namespace-');
    const temporary = await mkdtemp(prefix);
    directory = await realpath(temporary);
    binary = path.join(directory, 'addon.node');
    await writeFile(binary, new Uint8Array([0, 1, 2]));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function build(source: string, options: Options = {}) {
    const entry = path.join(directory, options.esm === true ? 'entry.mjs' : 'entry.cjs');
    await writeFile(entry, source);
    const proof = nativeLoadsPlugin([{ id: '/native', assets: { entry, binary } }], {
      nodeTarget: true,
    });
    await using bundle = await rolldown({
      input: entry,
      platform: 'node',
      plugins: [proof.plugin],
      external: ['node:worker_threads', 'worker_threads'],
    });
    const output = await bundle.generate({
      format: options.esm === true ? 'esm' : 'cjs',
      minify: { compress: false, mangle: false },
    });
    const chunk = output.output.find((part): part is OutputChunk => part.type === 'chunk');
    if (chunk === undefined) throw new Error('Expected the authored namespace chunk');
    return { chunk, proof };
  }

  it.each(RETURNS)('is refused as an $name', async ({ source, esm }) => {
    const { chunk, proof } = await build(source, { esm });

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });

  it('is refused where only a scalar of it is read afterwards', async () => {
    const { chunk, proof } = await build(SCALAR_THUNK);

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });

  it.each([
    "const threads=require('node:worker_threads');exports.get=()=>threads.Worker;",
    "const threads=require('node:worker_threads');exports.get=()=>threads.Worker.prototype;",
    "exports.get=()=>import('node:worker_threads');",
    "const threads=require('node:worker_threads');exports.get=(key)=>threads[key];",
    "const threads=require('node:worker_threads');exports.value=new threads.Worker('source',{eval:true});",
    "const threads=require('node:worker_threads');exports.value=consume(threads);",
    "module.exports=require('node:worker_threads');",
    "const threads=require('node:worker_threads');exports.Child=threads.Worker;",
    "const threads=require('node:worker_threads');threads.Worker=globalThis.other;exports.get=()=>threads;",
    "const a=require('node:worker_threads');const b=require('node:worker_threads');b.Worker=globalThis.other;exports.get=()=>a;",
  ])(
    'retains known constructor, promise, ambiguous, handoff, export and mutation refusal: %s',
    async (source) => {
      const { chunk, proof } = await build(source);

      await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
    },
  );

  it.each(INDIRECT)(
    'is refused where its constructor is called through what returned it: %s',
    async (source) => {
      const { chunk, proof } = await build(source);

      await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
    },
  );

  it('is refused as a fresh require after the shared namespace is written to', async () => {
    const source =
      "const threads=require('node:worker_threads');threads.Worker=globalThis.other;exports.get=()=>require('node:worker_threads');";
    const { chunk, proof } = await build(source);

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });

  it('is refused beside a native load the Node Function would take on', async () => {
    const { chunk, proof } = await build(
      "const addon=require('./addon.node');exports.value=addon;exports.getNamespace=()=>require('node:worker_threads');",
    );

    await expect(proof.retained(chunk)).rejects.toThrow('unclassified owned native child');
  });
});
