import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown, type OutputChunk } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseChunk } from '../src/chunk-ast.ts';
import { AuditError, auditFunction, type FunctionDependencies } from '../src/dependencies.ts';
import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import type { NativeAddonEntryTrace } from '../src/native-addons.ts';
import { nativeLoadsPlugin } from '../src/native-loads.ts';
import { reviewedFixtureBindingsSource } from './fixtures/native-bindings-source.ts';

vi.mock(import('../src/chunk-ast.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, parseChunk: vi.fn<typeof parseChunk>(original.parseChunk) };
});

function dependencies(chunk: OutputChunk): FunctionDependencies {
  const loads = dynamicLoadsInChunk(chunk);
  const describeLoad = (load: (typeof loads)[number]): string =>
    `${load.file}:${load.line}: ${load.text}`;
  return {
    buildOutput: [],
    packages: {},
    other: [],
    externals: [],
    stubs: [],
    patches: [],
    wasmModules: [],
    modules: [],
    size: { bytes: chunk.code.length, gzipBytes: 0 },
    dynamicRequires: loads.map((load) => describeLoad(load)),
    guardedRequires: loads.filter((load) => load.guarded).map((load) => describeLoad(load)),
  };
}

/** What an analysis comes to: the loads it found, or why it refused the Function. */
async function verdictOf(loads: Promise<unknown>): Promise<unknown> {
  try {
    return await loads;
  } catch (error) {
    return (error as Error).message;
  }
}

// A Function's files are compiled apart from its bundle (`compiled-files.ts`), and each is asked by
// itself what is asked of the Function's code as a whole.
const READS_A_FIELD =
  "const chosen=process.env.USE?require('node:worker_threads'):{isMainThread:true};exports.check=()=>chosen.isMainThread;";
const FILES = {
  'nothing of Workers': 'exports.a=1;',
  'the name of the module': "exports.builtin=['fs','worker_threads'];",
  'the module, as Turbopack has it': `module.exports=[1,(e,t)=>{t.exports=e.x('node:worker_threads',()=>require('node:worker_threads'))}];`,
  'the module, as webpack has it':
    "exports.modules={1:(e)=>{e.exports=require('node:worker_threads')}};",
  'a field of it read': READS_A_FIELD,
  'a field of it read, past a return': `if(exports.check)return;${READS_A_FIELD}`,
  'a field of it written': "require('node:worker_threads').isMainThread=globalThis.other;",
  'a field written through a helper':
    "const load=globalThis.traced(require);load('node:worker_threads').isMainThread=globalThis.other;",
  'a field read through a helper':
    "const load=globalThis.traced(require);exports.main=load('node:worker_threads').isMainThread;",
  'a Worker started':
    "const {Worker}=require('node:worker_threads');exports.start=(file)=>new Worker(file);",
};
const STARTS_A_WORKER = 'A retained Node Worker has unclassified owned native child dependencies';

describe('retained native capability proof', () => {
  let directory: string;
  let entry: string;
  let binary: string;

  beforeEach(async () => {
    const prefix = path.join(tmpdir(), 'upwind-native-load-proof-');
    const temporary = await mkdtemp(prefix);
    directory = await realpath(temporary);
    entry = path.join(directory, 'entry.cjs');
    binary = path.join(directory, 'addon.node');
    // These bytes are never imported or executed; this suite only bundles and audits source.
    await writeFile(binary, new Uint8Array([0, 1, 2]));
    await writeFile(
      path.join(directory, 'package.json'),
      '{"name":"synthetic-native-fixture","version":"1.0.0"}\n',
    );
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function bundled(source: string, traces?: readonly NativeAddonEntryTrace[]) {
    await writeFile(entry, source);
    const proof = nativeLoadsPlugin(traces ?? [{ id: '/native', assets: { entry, binary } }], {
      projectDir: directory,
    });
    await using build = await rolldown({
      input: entry,
      platform: 'neutral',
      plugins: [proof.plugin],
      external: ['node:path', 'path'],
    });
    const output = await build.generate({ format: 'cjs', exports: 'auto' });
    const chunk = output.output.find((item): item is OutputChunk => item.type === 'chunk');
    if (chunk === undefined) throw new Error('The authored fixture produced no chunk');
    return { chunk, loads: await proof.retained(chunk) };
  }

  it('classifies a retained direct native load only for the same owning importer and binary', async () => {
    const { loads } = await bundled("module.exports = () => require('./addon.node');\n");

    expect(loads).toStrictEqual([{ kind: 'direct', importer: entry, binary, owners: ['/native'] }]);
  });

  it('classifies an owned native load after TypeScript annotations and casts are lowered', async () => {
    entry = path.join(directory, 'entry.cts');
    const source =
      'declare const require:(name:string)=>unknown;exports.native=()=>require("./addon.node") as {hello:()=>string};';
    const { loads } = await bundled(source);

    expect(loads).toStrictEqual([{ kind: 'direct', importer: entry, binary, owners: ['/native'] }]);
  });

  it('does not replace ordinary typed Worker source when no native operation needs an edit', async () => {
    entry = path.join(directory, 'entry.ts');
    const source =
      'import {Loader} from "./type-use-only.js";type Shape=Loader;exports.label="process";';
    await writeFile(entry, source);
    const proof = nativeLoadsPlugin([{ id: '/worker', assets: { entry, binary } }]);
    const observed: string[] = [];
    await using build = await rolldown({
      input: entry,
      plugins: [
        proof.plugin,
        {
          name: 'observe-source-before-the-ordinary-compiler',
          transform(code, id) {
            if (id === entry) observed.push(code);
            return null;
          },
        },
      ],
    });
    await build.generate({ format: 'cjs' });

    expect(observed).toStrictEqual([source]);
  });

  it('preserves Worker import elision when an edited native branch is later removed', async () => {
    entry = path.join(directory, 'entry.ts');
    const source =
      'import {Loader} from "./type-use-only.js";type Shape=Loader;if(false)require("./addon.node");exports.value=42;';
    const { loads, chunk } = await bundled(source);

    expect(loads).toStrictEqual([]);
    expect(chunk.code).not.toContain('type-use-only.js');
  });

  it('does not route a dead native load or build-only trace to a Container', async () => {
    const dead = await bundled("if (false) require('./addon.node'); module.exports = 42;\n");
    const traced = await bundled('module.exports = 42;\n');

    expect({ dead: dead.loads, traced: traced.loads }).toStrictEqual({ dead: [], traced: [] });
  });

  it.each([
    ['.cjs', String.raw`exports.forged=__UPWIND_NAT\u0049VE_CAPABILITY__("0");`],
    ['.cts', String.raw`exports.forged=__UPWIND_NAT\u0049VE_CAPABILITY__("0") as unknown;`],
    ['.cjs', String.raw`const __UPWIND_NAT\u0049VE_CAPABILITY__=()=>0;exports.value=42;`],
    [
      '.cts',
      String.raw`const __UPWIND_NATIVE_WORKER_CH\u0049LD__:unknown=undefined;exports.value=42;`,
    ],
  ])(
    'rejects decoded reserved identifiers in %s before attributing retained markers',
    async (extension, body) => {
      entry = path.join(directory, `entry${extension}`);
      const source = `if(false)require('./addon.node');${body}`;

      await expect(bundled(source)).rejects.toThrow(
        'reserved native analysis marker appears in application source',
      );
    },
  );

  it('does not parse a chunk for markers when no trace offers a binary to mark', async () => {
    const traces = [{ id: '/plain', assets: { entry } }];
    const { chunk } = await bundled('module.exports = 42;\n', traces);
    const proof = nativeLoadsPlugin(traces);

    // Nothing wrote a marker, and the chunk spells none: there is nothing a parse could find, and
    // text that would not parse shows that none was attempted.
    await expect(
      proof.retained({ ...chunk, code: 'this is not (a program' }),
    ).resolves.toStrictEqual([]);
  });

  it('asks the text of a chunk that names a binary before it parses the chunk', async () => {
    const addon = path.join(directory, 'traced.node');
    await writeFile(addon, new Uint8Array([0, 1, 2]));
    const traces = [{ id: '/og', assets: { entry, addon } }];
    const { chunk } = await bundled('module.exports = 42;\n', traces);
    const proof = nativeLoadsPlugin(traces);
    const runtime = 'var{workerData}=require("worker_threads");module.exports=workerData;';

    // The entry owns the binary its trace lists, so the chunk is audited for a Worker: one line
    // of Turbopack's runtime answers that, and what follows it would not parse.
    await expect(
      proof.retained({ ...chunk, code: `${runtime}this is not (a program` }),
    ).resolves.toStrictEqual([]);
    // A chunk that keeps the module is parsed and judged as it always was.
    await expect(
      proof.retained({ ...chunk, code: 'var t=require("worker_threads");this is not (a program' }),
    ).rejects.toThrow(/./u);
  });

  it('judges files compiled apart as it does one chunk of them', async () => {
    const { chunk } = await bundled('module.exports = 42;\n');
    const proof = nativeLoadsPlugin([{ id: '/native', assets: { entry, binary } }]);
    const apart: Record<string, unknown> = {};
    const together: Record<string, unknown> = {};
    for (const [one, first] of Object.entries(FILES)) {
      for (const [other, second] of Object.entries(FILES)) {
        const code = `(()=>{${first}})();\n(()=>{${second}})();`;
        apart[`${one}, and ${other}`] = await verdictOf(proof.retained(chunk, [first, second]));
        together[`${one}, and ${other}`] = await verdictOf(proof.retained({ ...chunk, code }));
      }
    }

    expect(apart).toStrictEqual(together);
    // Neither of the first two is refused beside itself, or beside a file that says nothing.
    expect(apart).toMatchObject({
      'a field of it read, and a field of it read': [],
      'a field of it written, and nothing of Workers': [],
      'a field of it read, and a field of it written': STARTS_A_WORKER,
      'a field of it read, and a field written through a helper':
        'A retained Node Worker has ambiguous compiler require provenance',
      'nothing of Workers, and a Worker started': STARTS_A_WORKER,
    });
  });

  it('reads files compiled apart one at a time, but for those one of them may have changed', async () => {
    const { chunk } = await bundled('module.exports = 42;\n');
    const proof = nativeLoadsPlugin([{ id: '/native', assets: { entry, binary } }]);
    const longest = (): number =>
      Math.max(...vi.mocked(parseChunk).mock.calls.map(([code]) => code.length));
    vi.mocked(parseChunk).mockClear();

    await proof.retained(
      chunk,
      Array.from({ length: 20 }, () => READS_A_FIELD),
    );

    // Their syntax trees together are more than Node.js's heap holds, of an application of 34 MiB.
    const one = longest();

    expect(one).toBeLessThan(2 * READS_A_FIELD.length);

    await expect(
      proof.retained(chunk, [READS_A_FIELD, FILES['a field of it written']]),
    ).rejects.toThrow(STARTS_A_WORKER);
    expect(longest()).toBeGreaterThan(one);
  });

  it('finds a native load in a file compiled apart, and a marker the application spelled there', async () => {
    const { chunk, loads } = await bundled("module.exports = () => require('./addon.node');\n");
    const marked = chunk.code;
    const emptied = { ...chunk, code: '' };
    const proof = nativeLoadsPlugin([{ id: '/native', assets: { entry, binary } }]);
    await using build = await rolldown({
      input: entry,
      platform: 'neutral',
      plugins: [proof.plugin],
    });
    await build.generate({ format: 'cjs' });

    expect(loads).toHaveLength(1);
    await expect(proof.retained(emptied, ['exports.a=1;', marked])).resolves.toStrictEqual(loads);
    await expect(
      proof.retained(emptied, ['exports.forged = __UPWIND_NATIVE_WORKER_CHILD__("0");']),
    ).rejects.toThrow('Unrecognized native child marker');
  });

  it('still refuses a marker the application spelled where no trace offers a binary', async () => {
    const traces = [{ id: '/plain', assets: { entry } }];
    const { chunk } = await bundled('module.exports = 42;\n', traces);
    const proof = nativeLoadsPlugin(traces);

    await expect(
      proof.retained({ ...chunk, code: 'exports.forged = __UPWIND_NATIVE_CAPABILITY__("0");' }),
    ).rejects.toThrow('unrecognized native capability marker');
    await expect(
      proof.retained({ ...chunk, code: 'exports.forged = __UPWIND_NATIVE_WORKER_CHILD__("0");' }),
    ).rejects.toThrow('Unrecognized native child marker');
  });

  it('leaves a guarded node-gyp-build fallback untouched when no trace names a native binary', async () => {
    const loader = path.join(directory, 'node_modules/node-gyp-build');
    await mkdir(loader, { recursive: true });
    await writeFile(
      path.join(loader, 'package.json'),
      '{"name":"node-gyp-build","main":"index.js"}\n',
    );
    await writeFile(
      path.join(loader, 'index.js'),
      "module.exports=()=>{throw new Error('optional native unavailable')};\n",
    );
    const { chunk, loads } = await bundled(
      "try { module.exports=require('node-gyp-build')(__dirname); } catch { module.exports={wasm:true}; }\n",
      [{ id: '/wasm', assets: { entry } }],
    );

    expect(loads).toStrictEqual([]);
    expect(chunk.code).not.toContain('__UPWIND_NATIVE_');
    expect(() => {
      auditFunction('app', { app: chunk.code }, dependencies(chunk));
    }).not.toThrow(Error);
  });

  /** The reason alone does not say which of the packages an application installs has the loader. */
  it.each([
    [
      "module.exports = (name) =>\n  require('bindings')(name);\n",
      "addon-of-a-package/index.js:2: require('bindings')(name): Native loader requires a statically known argument",
    ],
    [
      "try { require('node-gyp-build')(__dirname); } catch {}\n",
      "addon-of-a-package/index.js:1: require('node-gyp-build')(__dirname): A guarded native loader is ambiguous; refusing automatic backend selection",
    ],
    [
      'module.exports = () => process.dlopen(module, process.env.ADDON);\n',
      'addon-of-a-package/index.js:1: process.dlopen(module, process.env.ADDON): process.dlopen has no statically known native binary',
    ],
    [
      "module.exports = () => require('./addon.node');\n",
      "addon-of-a-package/index.js:1: require('./addon.node'): a native load has no owned, regular-file binary in the route trace",
    ],
  ])('names a loader it refuses, and the module that has it: %j', async (source, said) => {
    const installed = path.join(directory, 'node_modules/addon-of-a-package');
    const loader = path.join(installed, 'index.js');
    await mkdir(installed, { recursive: true });
    await writeFile(loader, source);
    await writeFile(path.join(installed, 'addon.node'), new Uint8Array([0, 1, 2]));

    await expect(
      bundled("module.exports = require('addon-of-a-package');\n", [
        { id: '/native', assets: { entry, loader, binary } },
      ]),
    ).rejects.toThrow(
      `@stayingupwind/adapter: a native addon is loaded in a way this build cannot follow, at ${said}`,
    );
  });

  it('names a file of the project from where the project is', async () => {
    const lib = path.join(directory, 'lib');
    await mkdir(lib);
    await writeFile(
      path.join(lib, 'addon.cjs'),
      "module.exports = (n) => require('bindings')(n);\n",
    );
    const assets = { entry, binary };

    await expect(
      bundled("module.exports = require('./lib/addon.cjs');\n", [{ id: '/native', assets }]),
    ).rejects.toThrow("at lib/addon.cjs:1: require('bindings')(n): Native loader requires");
  });

  it('refuses a guarded direct native import rather than choosing a backend from its fallback', async () => {
    await expect(
      bundled(
        "try { module.exports=require('./addon.node'); } catch { module.exports={wasm:true}; }\n",
      ),
    ).rejects.toThrow('guarded native load');
  });

  it('preserves the precise plain process.dlopen fallback on the existing Worker audit path', async () => {
    const { chunk, loads } = await bundled(
      "const path=require('node:path'); try { process.dlopen(module,path.join(__dirname,'addon.node')); } catch {} module.exports={wasm:true};\n",
    );

    expect(loads).toStrictEqual([]);
    expect(chunk.code).toContain('dlopen');
    expect(() => {
      auditFunction('app', { app: chunk.code }, dependencies(chunk));
    }).not.toThrow(Error);
  });

  it('refuses native attribution from an unrelated route trace', async () => {
    const other = path.join(directory, 'other.cjs');
    await writeFile(other, 'module.exports = 0;\n');

    await expect(
      bundled("module.exports = require('./addon.node');\n", [
        { id: '/other', assets: { other, binary } },
      ]),
    ).rejects.toBeInstanceOf(AuditError);
  });

  it('leaves a generic dynamic loader unclassified and subject to the unchanged audit', async () => {
    const { chunk, loads } = await bundled('module.exports = (binary) => require(binary);\n');

    expect(loads).toStrictEqual([]);
    expect(() => {
      auditFunction('app', { app: chunk.code }, dependencies(chunk));
    }).toThrow(AuditError);
  });

  it('does not let a proved native capability hide an unrelated dynamic loader', async () => {
    const { chunk, loads } = await bundled(
      "exports.native = require('./addon.node'); exports.custom = (binary) => require(binary);\n",
    );

    expect(loads).toHaveLength(1);
    expect(() => {
      auditFunction('app', { app: chunk.code }, dependencies(chunk));
    }).toThrow(AuditError);
  });

  it.each([
    {
      title: 'classifies a statically owned process.dlopen using the genuine node:path binding',
      source:
        "const path = require('node:path'); process.dlopen(module, path.join(__dirname, 'addon.node')); module.exports = 42;\n",
      kind: 'dlopen',
    },
    {
      title:
        'keeps global native proof separate from an unrelated helper scope and its assignments',
      source:
        "const path=require('node:path'); exports.helper=function(process,module,__dirname,path){process.changed=true; module={}; __dirname='other'; path.join=()=>''; return process;}; process.dlopen(module,path.join(__dirname,'addon.node'));\n",
      kind: 'dlopen',
    },
    {
      title: 'does not let an unrelated require parameter hide a genuine global native load',
      source:
        "exports.helper=function(require){return require;}; module.exports.native=require('./addon.node');\n",
      kind: 'direct',
    },
    {
      title:
        'does not mistake an unrelated object property write for a native binding reassignment',
      source:
        "const path=require('node:path'); const settings={}; settings.path='other'; settings.__dirname='other'; settings.process='other'; process.dlopen(module,path.join(__dirname,'addon.node')); module.exports=settings;\n",
      kind: 'dlopen',
    },
  ] as const)('$title', async ({ source, kind }) => {
    const { loads } = await bundled(source);

    expect(loads).toStrictEqual([{ kind, importer: entry, binary, owners: ['/native'] }]);
  });

  it.each([
    "const path=require('node:path'); module.exports=function run(){function path(){} process.dlopen(module,path.join(__dirname,'addon.node'));};\n",
    "const path=require('node:path'); module.exports=class path {static run(){process.dlopen(module,path.join(__dirname,'addon.node'));}};\n",
  ])('refuses native path proof from the call scope shadowing node:path: %s', async (source) => {
    await expect(bundled(source)).rejects.toThrow('statically known native binary');
  });

  it.each([
    "__dirname='/different'; module.exports=require('node-gyp-build')(__dirname);\n",
    "module.exports=function run(__dirname){return require('node-gyp-build')(__dirname);};\n",
  ])(
    'refuses node-gyp selection from a reassigned or locally bound dirname: %s',
    async (source) => {
      await expect(bundled(source)).rejects.toThrow('statically known argument');
    },
  );

  it('refuses a replaced process loader instead of treating the original global as proof', async () => {
    await expect(
      bundled(
        "const path=require('node:path'); process.dlopen=()=>42; process.dlopen(module,path.join(__dirname,'addon.node')); module.exports=42;\n",
      ),
    ).rejects.toThrow('modified process loader');
  });

  it.each([
    "module.exports = (process) => process.dlopen(module, './addon.node');\n",
    "module.exports = (require) => require('./addon.node');\n",
  ])('never attributes a shadowed process or require binding to native Node', async (source) => {
    const { loads } = await bundled(source);

    expect(loads).toStrictEqual([]);
  });

  it.each([
    "module.exports = (module) => process.dlopen(module, './addon.node');\n",
    "module.exports = (__dirname) => process.dlopen(module, require('node:path').join(__dirname, 'addon.node'));\n",
    "const path = { join: () => './addon.node' }; process.dlopen(module, path.join(__dirname, 'addon.node')); module.exports = 42;\n",
    "const {path}=require('node:path'); process.dlopen(module,path.join(__dirname,'addon.node')); module.exports=42;\n",
  ])('refuses to manufacture proof from shadowed module, dirname or path', async (source) => {
    await expect(bundled(source)).rejects.toBeInstanceOf(AuditError);
  });

  // Each release's fixture as it publishes it: 16.5.0 reworded the stand-in's missing-binary error,
  // and 16.5.1 to 16.5.3 publish 16.5.0's.
  const fixtureBindings = [
    ['16.4', 'fd4a2e414af0b19ae18ef43baed3eaa37a918db5'],
    ['16.5', 'd8b0867382e70b5f2e9e6b279e1c403138f0e801'],
  ] as const;

  it.each(fixtureBindings)(
    'recognizes the byte-pinned official %s bindings fixture only with the owned calling package binary',
    async (next, pinned) => {
      const source = reviewedFixtureBindingsSource(next);
      // eslint-disable-next-line sonarjs/hashing -- SHA-1 identifies the pinned upstream Git blob, not an authentication digest.
      const blob = createHash('sha1')
        .update(`blob ${Buffer.byteLength(source)}\0`)
        .update(source)
        .digest('hex');
      const loader = path.join(directory, 'node_modules/bindings');
      const release = path.join(directory, 'build/Release');
      await mkdir(loader, { recursive: true });
      await mkdir(release, { recursive: true });
      await writeFile(path.join(loader, 'package.json'), '{"name":"bindings","main":"index.js"}\n');
      await writeFile(path.join(loader, 'index.js'), source);
      const selected = path.join(release, 'addon.node');
      await writeFile(selected, new Uint8Array([3, 4, 5]));
      // This reviewed fixture selects Release directly, unlike npm bindings' broader search.
      await writeFile(path.join(directory, 'build/addon.node'), new Uint8Array([9]));
      const { loads } = await bundled("module.exports = require('bindings')('addon.node');\n", [
        { id: '/native', assets: { entry, selected } },
      ]);

      expect(blob).toBe(pinned);
      expect(loads).toStrictEqual([
        {
          kind: 'bindings',
          importer: entry,
          binary: selected,
          owners: ['/native'],
          loaderSources: [
            {
              file: path.join(loader, 'index.js'),
              gitBlob: blob,
              sha256: createHash('sha256').update(source).digest('hex'),
            },
          ],
        },
      ]);
    },
  );

  it.each(fixtureBindings)(
    'refuses the first existing %s reviewed-loader binary when only another candidate is owned',
    async (next) => {
      const loader = path.join(directory, 'node_modules/bindings');
      const release = path.join(directory, 'build/Release');
      await mkdir(loader, { recursive: true });
      await mkdir(release, { recursive: true });
      await writeFile(path.join(loader, 'package.json'), '{"name":"bindings","main":"index.js"}\n');
      await writeFile(path.join(loader, 'index.js'), reviewedFixtureBindingsSource(next));
      await writeFile(path.join(release, 'addon.node'), new Uint8Array([7]));
      const other = path.join(directory, 'build/addon.node');
      await writeFile(other, new Uint8Array([8]));

      await expect(
        bundled("module.exports=require('bindings')('addon.node');\n", [
          { id: '/native', assets: { entry, other } },
        ]),
      ).rejects.toThrow('first existing binary');
    },
  );

  it('leaves a bindings stand-in one byte off the reviewed 16.5 fixture to the audit', async () => {
    const loader = path.join(directory, 'node_modules/bindings');
    const release = path.join(directory, 'build/Release');
    await mkdir(loader, { recursive: true });
    await mkdir(release, { recursive: true });
    await writeFile(path.join(loader, 'package.json'), '{"name":"bindings","main":"index.js"}\n');
    const reviewed = reviewedFixtureBindingsSource('16.5');
    const altered = reviewed.replace('allowBuilds', 'allowbuilds');
    await writeFile(path.join(loader, 'index.js'), altered);
    const selected = path.join(release, 'addon.node');
    await writeFile(selected, new Uint8Array([3, 4, 5]));
    const { chunk, loads } = await bundled(
      "module.exports = require('bindings')('addon.node');\n",
      [{ id: '/native', assets: { entry, selected } }],
    );

    expect(altered).not.toBe(reviewed);
    expect(loads).toStrictEqual([]);
    expect(() => {
      auditFunction('app', { app: chunk.code }, dependencies(chunk));
    }).toThrow(/a load the bundler could not follow: [^\n]*require\(binary\)/u);
  });

  it('does not upgrade an unreviewed custom bindings loader to a native capability', async () => {
    const loader = path.join(directory, 'node_modules/bindings');
    await mkdir(loader, { recursive: true });
    await writeFile(path.join(loader, 'package.json'), '{"name":"bindings","main":"index.js"}\n');
    await writeFile(
      path.join(loader, 'index.js'),
      'module.exports = (binary) => require(binary);\n',
    );
    const { chunk, loads } = await bundled("module.exports = require('bindings')('addon');\n");

    expect(loads).toStrictEqual([]);
    expect(() => {
      auditFunction('app', { app: chunk.code }, dependencies(chunk));
    }).toThrow(AuditError);
  });
});
