import { describe, expect, it } from 'vitest';

import { inlineWasmRegistration } from '../src/patches/inline-wasm-loader.ts';

// Next.js 16.5 inlines the file reader when only the module form is imported.
const read =
  'function(b){let{createReadStream:c}=a.r(1),{Readable:d}=a.r(2),e=c(function(b){let{resolve:c}=a.r(3);return c(a.w,b)}(b));return new Response(d.toWeb(e),{headers:{"content-type":"application/wasm"}})}';
const compile = 'return await WebAssembly.compileStreaming(c)';
const only = `[70614,a=>{a.s(["f",0,async function(b){let c=${read}(b);${compile}}])}]`;
const both = `[70614,a=>{${read.replace('function(', 'function b(')}a.s(["A",0,async function(a){let c=b(a);${compile}},"P",0,async function(a,c){let d=b(a),{instance:e}=await WebAssembly.instantiateStreaming(d,c);return e.exports}])}]`;

function registration(chunk: string) {
  return inlineWasmRegistration(chunk, chunk.indexOf('"content-type"'));
}

describe('turbopack inline WebAssembly loader', () => {
  it('finds the compiler in a single-module import and preserves its mangled name', () => {
    const match = registration(only);

    expect(match?.exports).toStrictEqual([{ name: 'f', role: 'compileModule' }]);
    expect(only.slice(match!.at, match!.at + match!.text.length)).toBe(match!.text);
  });

  it('identifies both roles when the compiled and instantiated imports share a reader', () => {
    expect(registration(both)?.exports).toStrictEqual([
      { name: 'A', role: 'compileModule' },
      { name: 'P', role: 'instantiate' },
    ]);
  });

  it('patches each copy when Turbopack also emits a factory with its own strict directive', () => {
    const strict = only.replace('a=>{', 'a=>{"use strict";');
    const chunk = only + strict;
    const matches = [...chunk.matchAll(/"content-type"/gu)].map(({ index }) =>
      inlineWasmRegistration(chunk, index),
    );

    expect(matches.map((match) => match?.exports)).toStrictEqual([
      [{ name: 'f', role: 'compileModule' }],
      [{ name: 'f', role: 'compileModule' }],
    ]);
    expect(matches[1]?.at).toBeGreaterThan(only.length);
  });

  it('keeps registrations separate from neighboring factories and ordinary stream readers', () => {
    expect(registration(only.replace('a.w,b', 'a.path,b'))).toBeUndefined();

    const unrelated = `[70614,a=>{${read.replace('function(', 'function b(')}a.s([])},57,a=>{a.s(["f",0,async function(c){${compile}}])}]`;

    expect(registration(unrelated)).toBeUndefined();
  });
});
