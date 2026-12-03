import { describe, expect, it } from 'vitest';

import { wasmLoaderPatch } from '../src/patches/wasm-loader.ts';

describe('duplicate Turbopack WebAssembly loader factories', () => {
  it('patches both copies when only one has a strict directive', () => {
    // Next.js 16.5 inlines the file reader into the registration for a module-only import.
    const registration = [
      'a.s(["f",0,async function(b){let c=function(b){let{createReadStream:c}=a.r(1),',
      '{Readable:d}=a.r(2),e=c(function(b){let{resolve:c}=a.r(3);return c(a.w,b)}(b));',
      'return new Response(d.toWeb(e),{headers:{"content-type":"application/wasm"}})}(b);',
      'return await WebAssembly.compileStreaming(c)}])',
    ].join('');
    const source = `module.exports=[70614,a=>{${registration}},70615,a=>{"use strict";${registration}}];`;
    const result = wasmLoaderPatch.apply(source, 'x.js', {
      projectDir: '/project',
      distDir: '/project/.next',
      chunks: [],
      instrumentation: undefined,
      wasm: [],
    });

    expect(result.edits).toBe(2);
    expect(result.contents).toContain(
      source.replaceAll(registration, 'a.s(["f",0,__arkorWasmCompile])'),
    );
  });
});
