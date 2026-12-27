import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';

import { highlight } from '@code-hike/lighter';
import { standInFor } from '@stayingupwind/core/embedded-wasm';
import { fromHex } from '@stayingupwind/core/util';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { rolldown } from 'rolldown';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import type { CompiledWasmModule } from '../src/dependencies.ts';
import { bundleEdge, type EdgeEntry } from '../src/edge.ts';
import { embeddedWasmPlugin } from '../src/embedded-wasm.ts';
import { type FunctionCode, functionCode, sourceOf } from '../src/function-code.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleRuntimeModule } from '../src/runtime-bundle.ts';
import { codeModules } from '../src/source-maps.ts';
import { WasmCollector, wasmModuleName } from '../src/wasm.ts';

/**
 * A module whose `run(value)` answers what the `env.scale` it was instantiated with makes of `value`:
 * nothing but the module itself, given its importer's own function, answers that.
 */
const SCALE =
  fromHex(
    [
      '0061736d01000000',
      '01060160017f017f', // one type of function, from an `i32` to an `i32`
      '020d0103656e76057363616c650000', // `env.scale`, imported
      '03020100', // a function of the module's own
      '0707010372756e0001', // exported as `run`
      '0a08010600200010000b', // and its body: `env.scale` of what it is given
    ].join(''),
  ) ?? new Uint8Array();
const SCALE_SHA = createHash('sha256').update(SCALE).digest('hex');
const BASE64 = Buffer.from(SCALE).toString('base64');
const GZIPPED = gzipSync(SCALE).toString('base64');
/** A string of its bytes, and as Emscripten's decoder also reads it: each zero as U+0100. */
const CHARACTERS = String.fromCodePoint(...SCALE);
const NO_ZEROS = CHARACTERS.replaceAll('\0', '\u{100}');
const EMSCRIPTEN_DECODER = `(text) => Uint8Array.from(text, (character) => {
  const code = character.charCodeAt(0);
  return (~code >> 8) & code;
})`;
/** The same as a string can hold it, with an escape only where nothing else would do. */
const UNESCAPED = CHARACTERS.replaceAll('\n', String.raw`\n`).replaceAll('\r', String.raw`\r`);
/** The same in escapes, but for the name that every module begins with. */
const ESCAPES = Array.from(SCALE.subarray(4), (byte) => String.raw`\u{${byte.toString(16)}}`);
const HEX_NUMBERS = Array.from(SCALE, (byte) => `0x${byte.toString(16).padStart(2, '0')}`);
/** As an assembler lists them: each with what it is, and in capitals. */
const LISTED = Array.from(SCALE, (byte) => `0X${byte.toString(16)} /* ${byte.toString(2)} */`);
/** A module that calls the `env.start` it is given with 13 as it is instantiated, and exports nothing. */
const START =
  fromHex(
    [
      '0061736d01000000',
      `00c801036c6962${'61'.repeat(196)}`, // a section of a tool's own, too long for one digit of size
      '01080260017f00600000', // from an `i32` to nothing, and from nothing to nothing
      '020d0103656e760573746172740000', // `env.start`, imported
      '03020101', // a function of the module's own
      '080101', // which is the one to start with
      '0a08010600410d10000b', // and its body: `env.start` of 13
    ].join(''),
  ) ?? new Uint8Array();
/** What a package asks an engine with whether it has SIMD: a module, with nothing in it to call. */
const HAS_SIMD =
  fromHex('0061736d010000000105016000017b030201000a0a0108004100fd0ffd620b') ?? new Uint8Array();

/** What shiki decompresses its engine with, given this. */
function decompress(given: string): string {
  return `new Response(new Blob([${given}]).stream().pipeThrough(new DecompressionStream("gzip"))).bytes()`;
}

const PACKAGE_FILE = '/project/node_modules/package/index.js';

/** What a package's code is once its WebAssembly is out of it, and what was taken. */
async function taken(source: string) {
  const wasm = new WasmCollector();
  const embedded: CompiledWasmModule[] = [];
  await using bundle = await rolldown({
    input: PACKAGE_FILE,
    platform: 'node',
    plugins: [
      {
        name: 'package',
        resolveId: (id) => (id === PACKAGE_FILE ? id : null),
        load: (id) => (id === PACKAGE_FILE ? source : null),
      },
      embeddedWasmPlugin(wasm, (module) => {
        embedded.push(module);
      }),
    ],
  });
  const { output } = await bundle.generate({ format: 'cjs', exports: 'named' });
  const module = { exports: {} as Record<string, unknown> };
  // eslint-disable-next-line sonarjs/code-eval -- the source a case below writes, run to be tested
  runInNewContext(output[0].code, {
    module,
    exports: module.exports,
    require: createRequire(import.meta.url),
    atob,
    Blob,
    Buffer,
    DecompressionStream,
    process,
    Response,
    Uint8Array,
  });
  return {
    code: output[0].code,
    exports: module.exports,
    modules: wasm.modules.map(({ bytes }) => bytes),
    embedded,
  };
}

describe('the WebAssembly in a package’s code', () => {
  it.each([
    ['in quotes', `export const bytes = Buffer.from('${BASE64}', 'base64');`],
    ['as a template', `export const bytes = Buffer.from(\`${BASE64}\`, 'base64');`],
    [
      'as a data URI',
      `const uri = 'data:application/octet-stream;base64,${BASE64}';
      export const bytes = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');`,
    ],
    [
      'gzipped',
      `import { gunzipSync } from 'node:zlib';
      export const bytes = gunzipSync(Buffer.from('${GZIPPED}', 'base64'));`,
    ],
    ['as characters', `export const bytes = Buffer.from('${UNESCAPED}', 'latin1');`],
    [
      'as escapes',
      String.raw`export const bytes = Buffer.from('\0asm${ESCAPES.join('')}', 'latin1');`,
    ],
    [
      'as characters without a zero',
      `const decode = ${EMSCRIPTEN_DECODER};
      export const bytes = Buffer.from(decode(${JSON.stringify(NO_ZEROS)}));`,
    ],
    ['as numbers', `export const bytes = Buffer.from([${SCALE.join(',')}]);`],
    ['as numbers in hex', `export const bytes = Buffer.from([${HEX_NUMBERS.join(', ')}]);`],
    [
      'as numbers with a comment on each',
      `export const bytes = Buffer.from([${LISTED.join(',\n')}]);`,
    ],
    [
      'after text of more than a byte a character',
      `export const greeting = '波の上 🏄';
      export const bytes = Buffer.from('${BASE64}', 'base64');`,
    ],
  ])('is taken out of it, written %s, and its stand-in decoded there', async (_, source) => {
    const { exports, modules, embedded } = await taken(source);

    expect(modules).toStrictEqual([SCALE]);
    expect(embedded).toStrictEqual([{ file: PACKAGE_FILE, module: wasmModuleName(SCALE_SHA) }]);
    expect(exports['bytes']).toStrictEqual(Buffer.from(standInFor(SCALE_SHA)));
  });

  it('is one module for as many copies of it, and another for any other', async () => {
    const other = Uint8Array.from([...SCALE, 0x00, 0x02, 0x01, 0x78]);
    const { modules, embedded } = await taken(
      `export const all = ['${BASE64}', '${Buffer.from(other).toString('base64')}', '${BASE64}'];`,
    );

    expect(modules).toHaveLength(2);
    expect(modules).toStrictEqual(expect.arrayContaining([SCALE, other]));
    expect(embedded).toHaveLength(3);
  });

  it('is not carried where the bundler drops the code it was in', async () => {
    const other = Uint8Array.from([...SCALE, 0x00, 0x02, 0x01, 0x78]);
    const { modules, embedded } = await taken(`
      const engines = {
        used: '${BASE64}',
      };
      const unused = '${Buffer.from(other).toString('base64')}';
      export const bytes = Buffer.from(engines.used, 'base64');
    `);

    expect(modules).toStrictEqual([SCALE]);
    expect(embedded).toStrictEqual([{ file: PACKAGE_FILE, module: wasmModuleName(SCALE_SHA) }]);
  });

  it('is taken out of it where all it does is run as it is instantiated', async () => {
    const { modules } = await taken(
      `export const all = '${Buffer.from(START).toString('base64')}';`,
    );

    expect(modules).toStrictEqual([START]);
  });

  /** shiki reads a stream as its engine is evaluated, which workerd allows no module to. */
  it.each([
    [
      'as it is published',
      `var binary = Uint8Array.from(atob("${GZIPPED}"), c => c.charCodeAt(0));

      export const bytes = new Response(
        new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))
      ).bytes();`,
    ],
    [
      'as a minifier writes it',
      `let b=new Response(new Blob([Uint8Array.from(atob(\`${GZIPPED}\`),a=>a.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream(\`gzip\`))).bytes();export{b as bytes}`,
    ],
  ])('is decompressed with no stream to read where shiki does it, %s', async (_, source) => {
    const { code, exports, modules } = await taken(source);

    expect(modules).toStrictEqual([SCALE]);
    expect(code).not.toContain('DecompressionStream');
    await expect(exports['bytes']).resolves.toStrictEqual(standInFor(SCALE_SHA));
  });

  it.each([
    [
      'by a function',
      `const read = (given) => ${decompress('given')};
      export const bytes = read(decode(engine));
      export const other = read(decode(text));`,
    ],
    [
      'where it is chosen',
      `const read = (chosen) => ${decompress('decode(chosen ? engine : text)')};
      export const bytes = read(true);
      export const other = read(false);`,
    ],
    [
      'where a variable is given one after the other',
      `const read = (chosen) => {
        let given = decode(text);
        if (chosen) given = decode(engine);
        return ${decompress('given')};
      };
      export const bytes = read(true);
      export const other = read(false);`,
    ],
  ])('is decompressed %s, and so is anything else', async (_, source) => {
    const { exports, modules } = await taken(`
      const engine = "${GZIPPED}";
      const text = "${gzipSync('some text').toString('base64')}";
      const decode = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      ${source}
    `);

    expect(modules).toStrictEqual([SCALE]);
    await expect(exports['bytes']).resolves.toStrictEqual(standInFor(SCALE_SHA));
    await expect(exports['other']).resolves.toStrictEqual(new TextEncoder().encode('some text'));
  });

  it.each([
    ['another format', decompress('given').replace('gzip', 'deflate')],
    [
      'a stream of anything but a `Blob`',
      decompress('given').replace('new Blob([given])', 'given'),
    ],
    ['a stream read as text', decompress('given').replace('.bytes()', '.text()')],
    ['one a signal calls off', decompress('given').replace('"gzip")', '"gzip"), { signal }')],
    ['one with more to its answer', decompress('given').replace(').bytes()', ', {}).bytes()')],
    ['one whose method a variable names', decompress('given').replace('.bytes()', '[bytes]()')],
  ])('is no reason to touch %s', async (_, expression) => {
    const { code, modules } = await taken(`
      export const bytes = Buffer.from('${BASE64}', 'base64');
      export const read = (given) => ${expression};
    `);

    expect(modules).toStrictEqual([SCALE]);
    expect(code).toContain(expression);
  });

  it('stays gzipped for whatever else decompresses it', async () => {
    const { exports, modules } = await taken(`
      import { gunzipSync } from 'node:zlib';
      const binary = Uint8Array.from(atob("${GZIPPED}"), c => c.charCodeAt(0));
      export const bytes = ${decompress('binary')};
      export const other = gunzipSync(binary);
    `);

    expect(modules).toStrictEqual([SCALE]);
    expect(exports['other']).toStrictEqual(Buffer.from(standInFor(SCALE_SHA)));
    await expect(exports['bytes']).resolves.toStrictEqual(standInFor(SCALE_SHA));
  });

  it.each([
    // What a browser is sent, and compiles for itself.
    ['a page with a module in a script of its own', `<script>run(atob("${BASE64}"))</script>`],
    ['data with a module in it', JSON.stringify({ wasm: BASE64 })],
    ['a text that begins with a module', `${BASE64}"); run();`],
    ['a text that ends with one', `const wasm = decode("${BASE64}`],
    ['a module cut short', BASE64.slice(0, 40)],
    ['a gzipped module cut short', GZIPPED.slice(0, 40)],
    ['gzipped data that is no module', gzipSync('{"wasm":false}').toString('base64')],
    ['a question to the engine', Buffer.from(HAS_SIMD).toString('base64')],
    ['a question to the engine, in numbers', [...HAS_SIMD]],
    ['a header to write a module after', [...SCALE.subarray(0, 8)]],
    // As it would be with a number worked out as it runs: nothing but a list of numbers is read.
    ['a list of more than numbers', [...SCALE.subarray(0, -2), '0', ...SCALE.subarray(-1)]],
    ['a name that begins as a module does', '\0asm\u{1}'],
  ])('is not %s, which stays as it was', async (_, value) => {
    const source = JSON.stringify(value);
    const { exports, modules, embedded } = await taken(`export const value = ${source};`);

    expect(JSON.stringify(exports['value'])).toBe(source);
    expect(modules).toStrictEqual([]);
    expect(embedded).toStrictEqual([]);
  });

  it('is not a pattern that finds one', async () => {
    const { exports, modules } = await taken(`export const value = /${BASE64}/u;`);

    expect(String(exports['value'])).toBe(`/${BASE64}/u`);
    expect(modules).toStrictEqual([]);
  });
});

/** The packages of the application below, each with `SCALE` in its code and a way of its own to it. */
const PACKAGES = {
  // hash-wasm's: a decoder of its own, sized by the string's length; compiled, then instantiated.
  'own-decoder': `
const encoded = '${BASE64}';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const values = new Uint8Array(256);
for (let index = 0; index < ALPHABET.length; index += 1) values[ALPHABET.charCodeAt(index)] = index;
function decode(text) {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  for (let from = 0, to = 0; from < text.length; from += 4) {
    const [a, b, c, d] = [0, 1, 2, 3].map((offset) => values[text.charCodeAt(from + offset)]);
    bytes[to++] = (a << 2) | (b >> 4);
    bytes[to++] = ((b & 15) << 4) | (c >> 2);
    bytes[to++] = ((c & 3) << 6) | (d & 63);
  }
  return bytes;
}
export async function run(value) {
  const module = await WebAssembly.compile(decode(encoded));
  const instance = await WebAssembly.instantiate(module, { env: { scale: (n) => n * 2 } });
  return instance.exports.run(value);
}
`,
  // Emscripten's, and so yoga-layout's: a data URI, instantiated from its bytes.
  'data-uri': `
const binary = 'data:application/octet-stream;base64,${BASE64}';
export async function run(value) {
  const bytes = Uint8Array.from(atob(binary.split(',')[1]), (c) => c.charCodeAt(0));
  const { instance } = await WebAssembly.instantiate(bytes, { env: { scale: (n) => n * 3 } });
  return instance.exports.run(value);
}
`,
  // Prisma 7's: constructed from a `Buffer`. Here as the package is evaluated, the earliest there is.
  'at-once': `
const compiled = new WebAssembly.Module(Buffer.from('${BASE64}', 'base64'));
export async function run(value) {
  return new WebAssembly.Instance(compiled, { env: { scale: (n) => n * 5 } }).exports.run(value);
}
`,
  // xxhash-wasm's: a list of numbers.
  numbers: `
const bytes = new Uint8Array([${SCALE.join(',')}]);
export async function run(value) {
  const { instance } = await WebAssembly.instantiate(bytes, { env: { scale: (n) => n * 7 } });
  return instance.exports.run(value);
}
`,
  // Viz.js's: a character for each byte.
  characters: `
const decode = ${EMSCRIPTEN_DECODER};
export async function run(value) {
  const bytes = decode(${JSON.stringify(NO_ZEROS)});
  const { instance } = await WebAssembly.instantiate(bytes, { env: { scale: (n) => n * 11 } });
  return instance.exports.run(value);
}
`,
  // None that is known: a module that has nothing to call, and calls what it was given.
  'at-start': `
const bytes = Buffer.from('${Buffer.from(START).toString('base64')}', 'base64');
export async function run(value) {
  let given = 0;
  await WebAssembly.instantiate(bytes, { env: { start: (n) => { given = n; } } });
  return given * value;
}
`,
};
const SHIKI = '@shikijs/engine-oniguruma';
const LIGHTER = fileURLToPath(import.meta.resolve('@code-hike/lighter'));

/** The name Turbopack links a package under for the runtime to import, and a subpath of it. */
function linkedName(specifier: string): string {
  const name = specifier.startsWith(SHIKI) ? SHIKI : specifier;
  return `${name}-0123456789abcdef${specifier.slice(name.length)}`;
}

const ENVIRONMENT = fileURLToPath(new URL('../../runtime/src/environment.ts', import.meta.url));
/** As much of the Function's own entry as there is before it serves: `function.ts` in the runtime. */
const ENTRY = `
import 'arkor:wasm';
import ${JSON.stringify(ENVIRONMENT)};
import app from 'arkor:app';
import edge from 'arkor:edge';

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const answer = app.entries[pathname]?.().answer ?? edge.entries[pathname]().handler;
    return Response.json(await answer());
  },
};
`;

/** A route that has every package do what only its WebAssembly does, importing each by `load`. */
function routeSource(load: (specifier: string) => string): string {
  const packages = Object.keys(PACKAGES).map((name) => `await ${load(name)}`);
  return `
exports.answer = async () => {
  const { createOnigurumaEngine } = await ${load(SHIKI)};
  const engine = await createOnigurumaEngine(${load(`${SHIKI}/wasm-inlined`)});
  const { captureIndices } = engine.createScanner(['[0-9]+']).findNextMatchSync('line 42', 0);
  const packages = [${packages.join(', ')}];
  return [captureIndices[0].start, ...(await Promise.all(packages.map(({ run }) => run(7))))];
};
`;
}

describe('a Function whose packages carry WebAssembly', { timeout: 60_000 }, () => {
  let root: string;
  let code: FunctionCode;
  let edgeEntry: EdgeEntry;
  let blobStore: BlobStore;
  let runtime: Miniflare | undefined;

  async function written(file: string, contents: string): Promise<string> {
    const full = path.join(root, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, contents);
    return full;
  }

  /** The packages installed, and linked as a Turbopack build links what it leaves to the runtime. */
  async function installed(): Promise<void> {
    const shiki = fileURLToPath(new URL('..', import.meta.resolve(SHIKI)));
    const targets = new Map([[SHIKI, shiki]]);
    for (const [name, source] of Object.entries(PACKAGES)) {
      const manifest = JSON.stringify({ name, type: 'module', exports: './index.js' });
      const file = await written(`node_modules/${name}/package.json`, manifest);
      await written(`node_modules/${name}/index.js`, source);
      targets.set(name, path.dirname(file));
    }
    await mkdir(path.join(root, 'node_modules/@shikijs'));
    await symlink(shiki, path.join(root, 'node_modules', SHIKI));
    await mkdir(path.join(root, '.next/node_modules/@shikijs'), { recursive: true });
    for (const [name, target] of targets) {
      await symlink(target, path.join(root, '.next/node_modules', linkedName(name)));
    }
  }

  /** An edge route's chunk, which has every package it uses in it. */
  async function edgeChunk(): Promise<string> {
    const input = await written(
      'edge-route.cjs',
      routeSource((id) => `import('${id}')`),
    );
    await using bundle = await rolldown({ input, cwd: root, platform: 'browser' });
    const { output } = await bundle.generate({ format: 'iife', name: 'route' });
    return await written(
      '.next/server/edge/chunks/route.js',
      `${output[0].code}\n(globalThis._ENTRIES ||= {})['app/edge/route'] = route;\n`,
    );
  }

  beforeAll(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-embedded-wasm-'));
    root = await realpath(temporary);
    const [distDir, outDir, workDir] = ['.next', '.arkor', 'work'].map((name) =>
      path.join(root, name),
    ) as [string, string, string];
    await mkdir(workDir);
    await written('package.json', '{"name":"embedded-wasm-fixture"}');
    await installed();
    const bundled = await written(
      '.next/server/app/bundled/route.js',
      routeSource((id) => `import('${id}')`),
    );
    // Next.js bundles the Node entry, which decodes Oniguruma up front and instantiates it
    // on the first highlight. A rejected instantiation also fails the enclosing cache fill.
    const highlightRoute = await written(
      '.next/server/app/highlight/route.js',
      `exports.answer = async () => {
        const { highlight } = await import(${JSON.stringify(LIGHTER)});
        return (await highlight('const answer = 42;', 'js', 'github-dark')).lines;
      };`,
    );
    const linked = await written(
      '.next/server/chunks/linked.js',
      [
        'const a = { y: (id) => import(id) };',
        routeSource((id) => `a.y("${linkedName(id)}")`),
      ].join('\n'),
    );
    edgeEntry = {
      id: '/edge',
      entryKey: 'app/edge/route',
      handlerExport: 'answer',
      files: [await edgeChunk()],
      wasm: [],
      inlineAssets: [],
      env: {},
    };
    blobStore = new BlobStore(outDir);
    await blobStore.init();
    code = await functionCode(
      {
        kind: 'app',
        projectDir: root,
        outDir,
        patch: { projectDir: root, distDir, chunks: [], instrumentation: undefined, wasm: [] },
        entries: [
          { id: '/bundled', filePath: bundled },
          { id: '/highlight', filePath: highlightRoute },
          { id: '/linked', filePath: linked },
        ],
        edgeEntries: [edgeEntry],
        wasm: new WasmCollector(),
        manifests: [],
        runtimeManifest: '{}',
        cacheHostModule: undefined,
        blobs: [],
        files: [],
        blobStore,
      },
      workDir,
    );
    const index = path.join(workDir, 'index.mjs');
    await bundleRuntimeModule({
      entry: await written('entry.mjs', ENTRY),
      outFile: index,
      moduleName: 'index.mjs',
      kind: 'app',
      name: 'app',
      workflowSdk: false,
      modules: codeModules('app'),
      edge: true,
      cacheHostModule: undefined,
    });
    const types = { commonjs: 'CommonJS', esm: 'ESModule', wasm: 'CompiledWasm' } as const;
    const modules = await Promise.all(
      [code.app, code.edge, code.linked, { modules: code.wasm }]
        .flatMap((bundle) => bundle?.modules ?? [])
        .map(async ({ name, type, blob }) => {
          return {
            type: types[type as keyof typeof types],
            path: `/bundle/${name}`,
            contents: await readFile(path.join(outDir, 'blobs', blob.sha256)),
          };
        }),
    );
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        log: new Log(LogLevel.NONE),
        workers: [
          {
            name: 'function',
            compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
            compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
            modulesRoot: '/bundle',
            modules: [
              {
                type: 'ESModule',
                path: '/bundle/index.mjs',
                contents: await readFile(index, 'utf8'),
              },
              ...modules,
            ],
          },
        ],
      }),
    );
  });

  afterAll(async () => {
    await runtime?.dispose();
    await rm(root, { recursive: true, force: true });
  });

  it.each(['/bundled', '/linked', '/edge'])('runs it in workerd, at %s', async (route) => {
    const response = await runtime?.dispatchFetch(`https://app.test${route}`);

    // Where shiki finds the digits of `line 42`; then 7, scaled as each package scales it.
    await expect(response?.text()).resolves.toBe('[5,14,21,35,49,77,91]');
  });

  it('highlights with Code Hike in workerd on first use and again', async () => {
    const { lines } = await highlight('const answer = 42;', 'js', 'github-dark');
    for (let request = 0; request < 2; request += 1) {
      const response = await runtime?.dispatchFetch('https://app.test/highlight');

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toStrictEqual(lines);
    }
  });

  it('carries each module once, compiled, and none of it in its code', async () => {
    const compiled = code.wasm.filter(({ type }) => type === 'wasm').map(({ name }) => name);
    const bundles = [code.app, code.edge, code.linked].filter((bundle) => bundle !== undefined);
    const sources = bundles.map((bundle) => sourceOf(blobStore, bundle)).join('\n');

    const oniguruma = await readFile(
      new URL(import.meta.resolve('@code-hike/lighter/dist/onig.wasm')),
    );
    // Only the bundled route adds Code Hike. Its raw bytes and shiki's gzipped engine
    // should share a compiled module whenever the two packages ship the same version.
    const linked = new Set(code.linked?.trace.compiledWasmModules?.map(({ module }) => module));
    const expected = new Set(linked);
    expected.add(wasmModuleName(createHash('sha256').update(oniguruma).digest('hex')));

    expect(linked.size).toBe(3);
    expect(compiled).toHaveLength(expected.size);
    expect(new Set(compiled)).toStrictEqual(expected);
    expect(compiled).toContain(wasmModuleName(SCALE_SHA));
    expect(bundles).toHaveLength(3);
    expect(sources).not.toContain(BASE64);
    // A stand-in is 180 characters of it, or some 200 of its gzip.
    expect(/(?:AGFzbQEAAAA|H4sI)[\w+/]{300}/u.exec(sources)?.[0]).toBeUndefined();
  });

  it('records which file each was in', () => {
    const recorded = [code.app, code.edge, code.linked].map((bundle) => {
      const files = bundle?.trace.compiledWasmModules?.map(({ file }) => path.relative(root, file));
      return files?.toSorted((left, right) => left.localeCompare(right));
    });
    const shiki = path.relative(root, fileURLToPath(import.meta.resolve(`${SHIKI}/wasm-inlined`)));
    const own = Object.keys(PACKAGES).map((name) => `node_modules/${name}/index.js`);
    const packages = [shiki, ...own.toSorted((left, right) => left.localeCompare(right))];

    expect(recorded).toStrictEqual([
      [path.relative(root, LIGHTER), ...packages].toSorted((left, right) =>
        left.localeCompare(right),
      ),
      packages.map(() => '.next/server/edge/chunks/route.js'),
      packages,
    ]);
  });

  /** Node.js compiles what a package hands it, and its Functions carry no WebAssembly beside them. */
  it('leaves it in the edge code of a Function on Node.js', async () => {
    const { outFile, trace } = await bundleEdge({
      kind: 'node',
      projectDir: root,
      distDir: path.join(root, '.next'),
      workDir: path.join(root, 'work'),
      entries: [edgeEntry],
    });

    await expect(readFile(outFile, 'utf8')).resolves.toContain(BASE64);
    expect(trace.compiledWasmModules).toBeUndefined();
  });
});
