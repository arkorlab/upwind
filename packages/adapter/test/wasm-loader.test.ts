import { createContext, runInContext, Script } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { type PatchContext } from '../src/patches/types.ts';
import { wasmLoaderPatch } from '../src/patches/wasm-loader.ts';

/**
 * The `wasm-loader` patch, held to each shape Turbopack has written its WebAssembly loader in: the
 * 16.3 one with its export names kept, the 16.4 one with them mangled and each export a local
 * declared ahead of the registration, and the 16.5 one, where a build minifies the module before
 * it chunks it and each export is the function itself, written into the registration. And held to
 * what it must not take: a module of the application's with some of the loader's marks, another
 * module's registration, a registration it cannot read to its end.
 */

const ctx: PatchContext = {
  projectDir: '/project',
  distDir: '/project/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [{ chunkPath: 'server/chunks/add.wasm', global: '__arkorWasm_abc' }],
};

const TABLE_CASE = 'case "server/chunks/add.wasm": found = globalThis.__arkorWasm_abc; break;';

/** Compiled as a CommonJS module would be: fails on a syntax error, without running anything. */
function parses(source: string): boolean {
  // eslint-disable-next-line sonarjs/code-eval -- compiled, never run
  const script = new Script(`(function (require, module, exports) {${source}\n})`);
  return script instanceof Script;
}

/**
 * Turbopack's WebAssembly loader with one call site, as a 16.3 build writes it for a route whose
 * only import of a `.wasm` is the documented `?module` one: the file read written into the one
 * function that calls it, and the export name kept.
 */
const INLINED_LOADER = [
  'e=>{"use strict";async function t(t){let r=function(t){let{createReadStream:r}=e.r(22734),',
  '{Readable:a}=e.r(88947),n=r(function(t){let{resolve:r}=e.r(14747);return r(e.w,t)}(t));',
  'return new Response(a.toWeb(n),{headers:{"content-type":"application/wasm"}})}(t);',
  'return await WebAssembly.compileStreaming(r)}e.s(["compileModule",0,t])}',
].join('');
/** A route that answers with WebAssembly: the `Content-Type` alone does not make a loader. */
const A_ROUTE_SERVING_WASM =
  'e.s(["GET",0,async()=>new Response(b,{headers:{"content-type":"application/wasm"}})])';

/**
 * The loader as a 16.4 build writes it, from `fixtures/next-minimal`: Turbopack mangles export
 * names in a production build from 16.4, so it registers `A` and `P` rather than `compileModule`
 * and `instantiate`, and the module importing it asks for `A`.
 */
const MANGLED_LOADER = [
  'module.exports=[70614,e=>{function r(r){let{createReadStream:t}=e.r(22734),',
  '{Readable:s}=e.r(88947),a=t(function(r){let{resolve:t}=e.r(14747);return t(e.w,r)}(r));',
  'return new Response(s.toWeb(a),{headers:{"content-type":"application/wasm"}})}',
  'async function t(e,t){let s=r(e),{instance:a}=await WebAssembly.instantiateStreaming(s,t);',
  'return a.exports}async function s(e){let t=r(e);return await WebAssembly.compileStreaming(t)}',
  'e.s(["A",0,s,"P",0,t])}];',
].join('');
/** The one-call-site loader above, as a 16.4 build names its export. */
const MANGLED_INLINED_LOADER = INLINED_LOADER.replace('"compileModule"', '"Z"');
/**
 * The mangled loader registering a third export, which is not the loader's shape, ahead of a module
 * whose one export is a local of the same letter as one of the loader's functions. The nearest
 * `function s(` back from that module's registration is the loader's, across the loader's own
 * registration: it is not the neighbour's, and the neighbour's export is not the loader's to take.
 */
const LOADER_BEFORE_A_NEIGHBOUR = MANGLED_LOADER.replace(
  'e.s(["A",0,s,"P",0,t])}];',
  'e.s(["A",0,s,"P",0,t,"Q",0,r])},70615,e=>{let s=1;e.s(["B",0,s])}];',
);
/** A route answering with a `.wasm` it read off disk: a loader's marks, and no loader's function. */
const A_ROUTE_STREAMING_WASM = [
  'e=>{async function t(e){let{createReadStream:r}=e.r(22734),{Readable:a}=e.r(88947);',
  'return new Response(a.toWeb(r("x.wasm")),{headers:{"content-type":"application/wasm"}})}',
  'e.s(["GET",0,t])}',
].join('');
/**
 * A route that compiles a `.wasm` it streams off disk itself, under a mangled export name: a file
 * read, and a function of the loader's shape — one argument, `WebAssembly.compileStreaming` — and
 * nothing resolved against Turbopack's runtime root, which only the loader reads.
 */
const A_ROUTE_COMPILING_WASM = [
  'e=>{async function t(t){let{createReadStream:r}=e.r(22734),{Readable:a}=e.r(88947);',
  'return WebAssembly.compileStreaming(new Response(a.toWeb(r("x.wasm")),',
  '{headers:{"content-type":"application/wasm"}}))}e.s(["A",0,t])}',
].join('');
/** The 16.4 loader as a chunk carries it, with `modules` ahead of it in the same chunk. */
function behindModules(modules: string): string {
  return `module.exports=[${modules},${MANGLED_LOADER.slice('module.exports=['.length)}`;
}
/**
 * A module registering an export under the loader's own name ahead of the 16.4 loader, as a build
 * keeps a name something reads the module's exports by. It is another module's export, and not the
 * loader's to take.
 */
const A_NAMESAKE_AHEAD_OF_THE_LOADER = behindModules(
  '70613,e=>{async function n(e,t){return[e,t]}e.s(["instantiate",0,n])}',
);
/**
 * A route answering with a `.wasm` further ahead of the loader than the loader spans: the first
 * `Content-Type` of the chunk is not the loader's, and the loader is still there after it.
 */
const A_ROUTE_FAR_AHEAD_OF_THE_LOADER = behindModules(
  `70612,e=>{${A_ROUTE_SERVING_WASM};let b="${'b'.repeat(4096)}"}`,
);
/** Two copies of the loader in one chunk: the one-call-site shape, then the 16.4 one. */
const TWO_LOADERS = behindModules(`70611,${INLINED_LOADER}`);
/** The 16.4 loader's registration once it is ours. */
const PATCHED_MANGLED_EXPORTS = 'e.s(["A",0,__arkorWasmCompile,"P",0,__arkorWasmInstantiate])';

/**
 * The loader as a 16.5.0 build writes it, verbatim from `fixtures/next-minimal` with the two
 * modules that import it ahead of it and the modules it requires behind it: each module is
 * minified before it is chunked (vercel/next.js#102520), so the file read both exports call is a
 * declared function and each export is written out in the registration.
 */
const LOADER_16_5 = [
  'module.exports=[(()=>{"use strict";return[',
  '44099,a=>{return a.a(async(b,c)=>{try{var d=a.i(70614),e=a.i(60303);',
  'let{add:b}=await (0,d.P)(e.default,{});a.s(["add",0,b]),c()}catch(a){c(a)}},!0)},',
  '31804,a=>{return a.a(async(b,c)=>{try{var d=a.i(70614),e=a.i(29519);',
  'let b=await (0,d.A)(e.default);a.s(["default",0,b]),c()}catch(a){c(a)}},!0)},',
  '70614,a=>{function b(b){let{createReadStream:c}=a.r(22734),{Readable:d}=a.r(88947),',
  'e=c(function(b){let{resolve:c}=a.r(14747);return c(a.w,b)}(b));',
  'return new Response(d.toWeb(e),{headers:{"content-type":"application/wasm"}})}',
  'a.s(["A",0,async function(a){let c=b(a);return await WebAssembly.compileStreaming(c)},',
  '"P",0,async function(a,c){let d=b(a),{instance:e}=await WebAssembly.instantiateStreaming(d,c);',
  'return e.exports}])}]})(),',
  '22734,(a,b,c)=>{b.exports=a.x("fs",()=>require("fs"))},',
  '88947,(a,b,c)=>{b.exports=a.x("stream",()=>require("stream"))},',
  '60303,function(a){a.q("server/chunks/wasm_add_05ek5-kaqh2we.wasm")},',
  '29519,function(a){a.q("server/chunks/wasm_add_0athij3ijk6je.wasm")}];',
].join('');
/** The 16.5 loader's registration, both functions written out. */
const EXPORTS_16_5 = [
  'a.s(["A",0,async function(a){let c=b(a);return await WebAssembly.compileStreaming(c)},',
  '"P",0,async function(a,c){let d=b(a),{instance:e}=await WebAssembly.instantiateStreaming(d,c);',
  'return e.exports}])',
].join('');
const COMPILE_16_5 = 'async function(a){let c=b(a);return await WebAssembly.compileStreaming(c)}';
/** A statement of the function above with a template literal in it. */
const WITH_A_TEMPLATE = `let c=b(\`\${a}\`);`;
const INSTANTIATE_16_5 =
  'async function(a,c){let d=b(a),{instance:e}=await WebAssembly.instantiateStreaming(d,c);return e.exports}';
/** The 16.5 loader registering `registration` in place of its own. */
function loader16x5(registration: string): string {
  return LOADER_16_5.replace(EXPORTS_16_5, () => `a.s([${registration}])`);
}
/**
 * The one-call-site loader as 16.5 may write it — composed, not taken from a build: the file read
 * written into the one function a build imports, as 16.3 wrote it, and that function written into
 * the registration, which puts the read inside the registration rather than ahead of it.
 */
const INLINED_LOADER_16_5 = [
  '70614,a=>{a.s(["A",0,async function(a){let b=function(b){let{createReadStream:c}=a.r(22734),',
  '{Readable:d}=a.r(88947),e=c(function(b){let{resolve:c}=a.r(14747);return c(a.w,b)}(b));',
  'return new Response(d.toWeb(e),{headers:{"content-type":"application/wasm"}})}(a);',
  'return await WebAssembly.compileStreaming(b)}])}',
].join('');
/**
 * A route that compiles a `.wasm` it streams off disk itself, written as 16.5 writes it: the file
 * read inside the registration, and nothing resolved against Turbopack's runtime root.
 */
const A_ROUTE_COMPILING_WASM_16_5 = [
  'e=>{e.s(["A",0,async function(t){let{createReadStream:r}=e.r(22734),{Readable:a}=e.r(88947);',
  'return WebAssembly.compileStreaming(new Response(a.toWeb(r("x.wasm")),',
  '{headers:{"content-type":"application/wasm"}}))}])}',
].join('');
/**
 * A module whose registration holds the rest of a file read — the stream, the runtime root — ahead
 * of one with the `Content-Type` and a function of the loader's shape. Each has half of a loader,
 * and the module ahead's function is not the next one's text.
 */
const HALVES_OF_A_LOADER = [
  '70610,e=>{e.s(["GET",0,async function(t){let{createReadStream:r}=e.r(22734),',
  '{Readable:a}=e.r(88947);return new Response(a.toWeb(r(function(t){return t(e.w,t)}(t))))}])},',
  '70611,e=>{let h={"content-type":"application/wasm"};',
  'e.s(["A",0,async function(a){return await WebAssembly.compileStreaming(fetch(a,{headers:h}))}])}',
].join('');

describe('wasm-loader patch', () => {
  it('takes the loader 16.4 registers under mangled names, by the function each one is', () => {
    const result = wasmLoaderPatch.apply(MANGLED_LOADER, 'x.js', ctx);

    expect(result.contents).toContain(PATCHED_MANGLED_EXPORTS);
    expect(result.contents).toContain(TABLE_CASE);
    expect(result.edits).toBe(1);
    expect(result.notes).toStrictEqual([
      'wasm table: 1 entries; exports: compileModule (A), instantiate (P)',
    ]);
    expect(parses(result.contents)).toBe(true);

    const inlined = wasmLoaderPatch.apply(MANGLED_INLINED_LOADER, 'x.js', ctx);

    expect(inlined.contents).toContain('e.s(["Z",0,__arkorWasmCompile])');
    expect(parses(inlined.contents)).toBe(true);
  });

  it('takes the one-call-site loader whose export name 16.3 kept', () => {
    const result = wasmLoaderPatch.apply(INLINED_LOADER, 'x.js', ctx);

    expect(result.contents).toContain('"compileModule",0,__arkorWasmCompile');
    expect(result.contents).toContain(TABLE_CASE);
    expect(result.edits).toBe(1);
    expect(parses(result.contents)).toBe(true);
  });

  it("leaves a chunk carrying only one of the loader's two marks alone", () => {
    // A route answering with a `.wasm` has the Content-Type; a module exporting something called
    // `compileModule` has the registration. Claiming either on its own would fail a customer's
    // build with a message about their Next.js version.
    expect(wasmLoaderPatch.marker?.('{"content-type":"application/wasm"}')).toBe(false);
    expect(wasmLoaderPatch.marker?.(A_ROUTE_SERVING_WASM)).toBe(false);
    expect(wasmLoaderPatch.marker?.('e.s(["compileModule",0,c])')).toBe(false);
    expect(wasmLoaderPatch.marker?.('const x = 1;')).toBe(false);
    expect(wasmLoaderPatch.marker?.(INLINED_LOADER)).toBe(true);
  });

  it('tells the mangled loader by its functions, and takes nothing that only resembles them', () => {
    // From 16.4 the names say nothing, so what is asked is what the functions are: a route that
    // streams a `.wasm` has the file read and no loader's function, and a module after the loader
    // has its locals' letters and none of its functions.
    expect(wasmLoaderPatch.marker?.(A_ROUTE_STREAMING_WASM)).toBe(false);
    expect(wasmLoaderPatch.marker?.(A_ROUTE_COMPILING_WASM)).toBe(false);
    expect(wasmLoaderPatch.marker?.(LOADER_BEFORE_A_NEIGHBOUR)).toBe(false);
    expect(wasmLoaderPatch.marker?.(MANGLED_LOADER)).toBe(true);
    expect(wasmLoaderPatch.marker?.(MANGLED_INLINED_LOADER)).toBe(true);
  });

  it("takes the loader's own registration, and nothing else the chunk registers", () => {
    // Asked of the module the file read is in: a namesake of the loader's export is another
    // module's, and a `.wasm` answered ahead of the loader is not the loader's file read.
    const namesake = wasmLoaderPatch.apply(A_NAMESAKE_AHEAD_OF_THE_LOADER, 'x.js', ctx);

    expect(namesake.contents).toContain('e.s(["instantiate",0,n])');
    expect(namesake.contents).toContain(PATCHED_MANGLED_EXPORTS);
    expect(namesake.edits).toBe(1);

    const ahead = wasmLoaderPatch.apply(A_ROUTE_FAR_AHEAD_OF_THE_LOADER, 'x.js', ctx);

    expect(wasmLoaderPatch.marker?.(A_ROUTE_FAR_AHEAD_OF_THE_LOADER)).toBe(true);
    expect(ahead.contents).toContain(PATCHED_MANGLED_EXPORTS);
    expect(ahead.edits).toBe(1);
    expect(parses(namesake.contents) && parses(ahead.contents)).toBe(true);
  });

  it('takes every copy of the loader a chunk carries', () => {
    const result = wasmLoaderPatch.apply(TWO_LOADERS, 'x.js', ctx);

    expect(result.contents).toContain('e.s(["compileModule",0,__arkorWasmCompile])');
    expect(result.contents).toContain(PATCHED_MANGLED_EXPORTS);
    expect(result.edits).toBe(2);
    expect(result.notes).toStrictEqual([
      'wasm table: 1 entries; exports: compileModule; compileModule (A), instantiate (P)',
    ]);
    expect(parses(result.contents)).toBe(true);
  });

  it('leaves an empty table for a Function that bundles the loader and asks it nothing', () => {
    // The loader is a shared chunk: a Function can carry it without any of its own entrypoints
    // reaching WebAssembly, and that is not a reason to refuse the build.
    const result = wasmLoaderPatch.apply(INLINED_LOADER, 'x.js', { ...ctx, wasm: [] });

    expect(result.contents).toContain('"compileModule",0,__arkorWasmCompile');
    expect(result.contents).toContain('no WebAssembly module for');
    expect(result.notes).toStrictEqual(['wasm table: 0 entries; exports: compileModule']);
    expect(parses(result.contents)).toBe(true);
  });
});

describe('wasm-loader patch on the loader 16.5 writes out in its registration', () => {
  it('replaces the whole registration, functions and all, in the 16.5.0 build', () => {
    const result = wasmLoaderPatch.apply(LOADER_16_5, 'x.js', ctx);

    expect(wasmLoaderPatch.marker?.(LOADER_16_5)).toBe(true);
    expect(result.contents).toContain(
      'a.s(["A",0,__arkorWasmCompile,"P",0,__arkorWasmInstantiate])}]})(),22734,',
    );
    expect(result.contents).not.toContain('Streaming(');
    // The importers' registrations are theirs, and the rest of the chunk with them.
    expect(result.contents).toContain(
      LOADER_16_5.slice(0, LOADER_16_5.indexOf(EXPORTS_16_5) + 'a'.length),
    );
    expect(result.contents).toContain(TABLE_CASE);
    expect(result.edits).toBe(1);
    expect(result.notes).toStrictEqual([
      'wasm table: 1 entries; exports: compileModule (A), instantiate (P)',
    ]);
    expect(parses(result.contents)).toBe(true);
  });

  it('leaves the patched 16.5.0 loader answering from the table, not the disk', async () => {
    const module = { exports: [] as unknown[] };
    const context = createContext({ module });
    const { contents } = wasmLoaderPatch.apply(LOADER_16_5, 'x.js', ctx);
    // eslint-disable-next-line sonarjs/code-eval -- the patched sample, run to see what it registers
    runInContext(contents, context);
    // eslint-disable-next-line sonarjs/code-eval -- an empty WebAssembly module of the same realm
    const compiled: unknown = runInContext(
      'globalThis.__arkorWasm_abc = new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]))',
      context,
    );
    const modules = module.exports[0] as unknown[];
    const factory = modules[modules.indexOf(70_614) + 1] as (context: unknown) => void;
    let registered: unknown[] = [];
    factory({
      s: (entries: unknown[]) => {
        registered = entries;
      },
      r: () => {
        throw new Error('the patched loader required a module');
      },
      w: '/',
    });
    const compile = registered[2] as (path: string) => Promise<unknown>;
    const instantiate = registered[5] as (
      path: string,
      imports: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;

    expect([registered[0], registered[3]]).toStrictEqual(['A', 'P']);
    await expect(compile('server/chunks/add.wasm')).resolves.toBe(compiled);
    // The instance's exports, which the empty module has none of — not `{ module, instance }`.
    expect(Object.keys(await instantiate('server/chunks/add.wasm', {}))).toStrictEqual([]);
    await expect(compile('server/chunks/other.wasm')).rejects.toThrow('no WebAssembly module for');
  });

  it.each([
    ['compileModule', 'A', COMPILE_16_5],
    ['instantiate', 'P', INSTANTIATE_16_5],
  ])('takes a 16.5 registration of %s alone', (role, name, written) => {
    const source = loader16x5(`"${name}",0,${written}`);
    const result = wasmLoaderPatch.apply(source, 'x.js', ctx);
    const replacement = role === 'compileModule' ? '__arkorWasmCompile' : '__arkorWasmInstantiate';

    expect(result.contents).toContain(`a.s(["${name}",0,${replacement}])}]})()`);
    expect(result.notes).toStrictEqual([`wasm table: 1 entries; exports: ${role} (${name})`]);
    expect(parses(result.contents)).toBe(true);
  });

  it('takes the file read written into the one function the registration writes out', () => {
    const source = `module.exports=[${INLINED_LOADER_16_5}];`;
    const result = wasmLoaderPatch.apply(source, 'x.js', ctx);

    expect(result.contents).toContain(
      'module.exports=[70614,a=>{a.s(["A",0,__arkorWasmCompile])}];',
    );
    expect(result.contents).not.toContain('createReadStream');
    expect(result.edits).toBe(1);
    expect(parses(result.contents)).toBe(true);
  });

  it('takes a function written out as an arrow, and a registration of a local and a function', () => {
    const arrows = loader16x5(
      [
        '"A",0,async a=>{let c=b(a);return await WebAssembly.compileStreaming(c)},',
        '"P",0,async(a,c)=>{let{instance:e}=await WebAssembly.instantiateStreaming(b(a),c);',
        'return e.exports}',
      ].join(''),
    );
    const mixed = MANGLED_LOADER.replace(
      'e.s(["A",0,s,"P",0,t])',
      () => `e.s(["A",0,s,"P",0,${INSTANTIATE_16_5.replaceAll('b(a)', 'r(a)')}])`,
    );

    expect(wasmLoaderPatch.apply(arrows, 'x.js', ctx).contents).toContain(
      'a.s(["A",0,__arkorWasmCompile,"P",0,__arkorWasmInstantiate])',
    );
    expect(wasmLoaderPatch.apply(mixed, 'x.js', ctx).contents).toContain(PATCHED_MANGLED_EXPORTS);
  });

  it("reads past a bracket or a quote in a string of a function's body", () => {
    const source = loader16x5(
      `"A",0,${COMPILE_16_5.replace('let c=b(a);', "let c=b(a),x=\"}])\",y='\\')}';")}`,
    );
    const result = wasmLoaderPatch.apply(source, 'x.js', ctx);

    expect(result.contents).toContain('a.s(["A",0,__arkorWasmCompile])}]})()');
    expect(result.contents).not.toContain('"}])"');
    expect(parses(source) && parses(result.contents)).toBe(true);
  });

  it.each([
    [
      'one parameter with the instantiating call',
      `"A",0,${COMPILE_16_5.replace('compileStreaming(c)', 'instantiateStreaming(c)')}`,
    ],
    ['two parameters with the compiling call', `"A",0,${COMPILE_16_5.replace('(a)', '(a,c)')}`],
    ['no streaming call', `"A",0,async function(a){return b(a)}`],
    ['the same function twice', `"A",0,${COMPILE_16_5},"P",0,${COMPILE_16_5}`],
    [
      'a third export',
      `"A",0,${COMPILE_16_5},"P",0,${INSTANTIATE_16_5},"Q",0,async function(a){return a}`,
    ],
    ['a destructured parameter', `"A",0,${COMPILE_16_5.replace('(a)', '({a})')}`],
    ['a template literal', `"A",0,${COMPILE_16_5.replace('let c=b(a);', () => WITH_A_TEMPLATE)}`],
    ['a regular expression', `"A",0,${COMPILE_16_5.replace('let c=b(a);', 'let c=b(/[}]/);')}`],
    ['a generator', `"A",0,${COMPILE_16_5.replace('function', 'function*')}`],
  ])('refuses a registration with %s', (_what, registration) => {
    const source = loader16x5(registration);

    expect(wasmLoaderPatch.marker?.(source)).toBe(false);
    expect(() => wasmLoaderPatch.apply(source, 'x.js', ctx)).toThrow(
      "expected the loader's exports 1 time(s), found 0",
    );
  });

  it('refuses a registration it cannot read to its end, without throwing while reading it', () => {
    const start = LOADER_16_5.indexOf(EXPORTS_16_5);
    const truncated = [
      LOADER_16_5.slice(0, start + EXPORTS_16_5.indexOf('},"P"')),
      LOADER_16_5.slice(0, start + EXPORTS_16_5.length - '])'.length),
      LOADER_16_5.replace('compileStreaming(c)}', 'compileStreaming(c))}'),
      LOADER_16_5.replace('compileStreaming(c)}', 'compileStreaming(c]}'),
      LOADER_16_5.replace('let c=b(a);', 'let c=b(a),x="unterminated;'),
      // Longer than the loader spans.
      loader16x5(`"A",0,${COMPILE_16_5.replace('let c=b(a);', 'let c=b(a);'.repeat(200))}`),
    ];

    for (const source of truncated) {
      expect(wasmLoaderPatch.marker?.(source)).toBe(false);
    }
  });

  it('takes nothing a module of the application writes out in its registration', () => {
    // A route that compiles what it streams itself, its file read inside its registration as 16.5
    // writes it, resolves nothing against Turbopack's runtime root. And the rest of a file read in
    // the registration of the module ahead is that module's, not the text of the one after it.
    expect(wasmLoaderPatch.marker?.(A_ROUTE_COMPILING_WASM_16_5)).toBe(false);
    expect(wasmLoaderPatch.marker?.(`module.exports=[${HALVES_OF_A_LOADER}];`)).toBe(false);
  });

  it('takes the 16.5 loader behind a module whose registration it cannot read through', () => {
    // The module ahead is told apart from the loader's own by where its registration starts, as it
    // always was, where a template literal keeps this from finding where it closes.
    const source = LOADER_16_5.replace(
      'a.s(["default",0,b])',
      `a.s(["default",0,async function(){return\`\${b}\`}])`,
    );
    const result = wasmLoaderPatch.apply(source, 'x.js', ctx);

    expect(result.contents).toContain(
      'a.s(["A",0,__arkorWasmCompile,"P",0,__arkorWasmInstantiate])',
    );
    expect(parses(result.contents)).toBe(true);
  });
});
