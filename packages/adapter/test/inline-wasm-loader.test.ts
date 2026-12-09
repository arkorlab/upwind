import { describe, expect, it } from 'vitest';

import { wasmLoaderPatch } from '../src/patches/wasm-loader.ts';

const ctx = {
  projectDir: '/project',
  distDir: '/project/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};
// Next.js 16.5 inlines the file reader into the registration for a module-only import.
const registration = [
  'a.s(["f",0,async function(b){let c=function(b){let{createReadStream:c}=a.r(1),',
  '{Readable:d}=a.r(2),e=c(function(b){let{resolve:c}=a.r(3);return c(a.w,b)}(b));',
  'return new Response(d.toWeb(e),{headers:{"content-type":"application/wasm"}})}(b);',
  'return await WebAssembly.compileStreaming(c)}])',
].join('');

describe('duplicate Turbopack WebAssembly loader factories', () => {
  it('keeps a value-exporting neighbor outside the loader factory', () => {
    const neighbor = '88,a=>{a.v(function(b,c){return Math.max(b.w,c)})}';
    const source = `module.exports=[${neighbor},89,a=>{${registration}}];`;
    const patch = wasmLoaderPatch.apply(source, 'x.js', ctx);

    expect(patch.contents).toContain(
      source.replace(registration, 'a.s(["f",0,__arkorWasmCompile])'),
    );
    expect(patch.edits).toBe(1);
  });

  it('cannot borrow a neighboring value export’s runtime-root access or file read', () => {
    const unrelatedRoot = '88,a=>{a.v(a.r(1).resolve(a.w,b))}';
    const noRoot = registration.replace('c(a.w,b)', 'c(".",b)');
    const reader =
      '88,a=>{a.v(new Response(a.r(1).toWeb(createReadStream(resolve(a.w,b))),{headers:{"content-type":"application/wasm"}}))}';
    const plain = '89,a=>{a.s(["compileModule",0,b])}';

    expect(wasmLoaderPatch.marker?.(`module.exports=[${unrelatedRoot},89,a=>{${noRoot}}];`)).toBe(
      false,
    );
    expect(wasmLoaderPatch.marker?.(`module.exports=[${reader},${plain}];`)).toBe(false);
  });

  it('leaves fetch-based compilation alone after an unreadable registration', () => {
    const reader =
      '88,a=>{a.s(["GET",0,async function(b){let c=a.r(1).createReadStream(resolve(a.w,b));return new Response(a.r(2).toWeb(c),{headers:{"content-type":`application/wasm`}})}])}';
    const fetchOnly =
      '89,b=>{b.s(["f",0,async function(path){return WebAssembly.compileStreaming(fetch(path,{headers:{"content-type":"application/wasm"}}))}])}';

    expect(wasmLoaderPatch.marker?.(`module.exports=[${reader},${fetchOnly}];`)).toBe(false);
  });

  it.each([`a=>${registration}`, `a=>{return ${registration}}`])(
    'recognizes a factory that returns its registration',
    (factory) => {
      expect(wasmLoaderPatch.marker?.(`module.exports=[89,${factory}];`)).toBe(true);
    },
  );

  it('requires both runtime accesses on the registering factory context', () => {
    const unrelatedRoot = registration.replace('c(a.w,b)', 'c(aa.w,b)');
    const unrelatedRequire = registration.replaceAll('=a.r(', '=aa.r(');

    expect(wasmLoaderPatch.marker?.(`module.exports=[89,a=>{${unrelatedRoot}}];`)).toBe(false);
    expect(wasmLoaderPatch.marker?.(`module.exports=[89,a=>{${unrelatedRequire}}];`)).toBe(false);
  });

  it('patches both copies when only one has a strict directive', () => {
    const source = `module.exports=[70614,a=>{${registration}},70615,a=>{"use strict";${registration}}];`;
    const result = wasmLoaderPatch.apply(source, 'x.js', ctx);

    expect(result.edits).toBe(2);
    expect(result.contents).toContain(
      source.replaceAll(registration, 'a.s(["f",0,__arkorWasmCompile])'),
    );
  });
});
