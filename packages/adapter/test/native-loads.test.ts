import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown, type OutputChunk } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuditError, auditFunction, type FunctionDependencies } from '../src/dependencies.ts';
import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import type { NativeAddonEntryTrace } from '../src/native-addons.ts';
import { nativeLoadsPlugin } from '../src/native-loads.ts';
import { reviewedFixtureBindingsSource } from './fixtures/native-bindings-source.ts';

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

// A Function's files are compiled apart from its bundle (`compiled-files.ts`), and what is asked of
// its code is asked of all of it: neither of the first two says anything of a Worker on its own.
const READS_A_FIELD =
  "const chosen=process.env.USE?require('node:worker_threads'):{isMainThread:true};exports.check=()=>chosen.isMainThread;";
const WRITES_THE_FIELD = "require('node:worker_threads').isMainThread=globalThis.other;";
const STARTS_A_WORKER =
  "const {Worker}=require('node:worker_threads');exports.start=(file)=>new Worker(file);";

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
    const proof = nativeLoadsPlugin(traces ?? [{ id: '/native', assets: { entry, binary } }]);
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

  it.each([
    { says: 'nothing', texts: ['exports.a=1;'], verdict: [] },
    { says: 'what thread it is on', texts: [READS_A_FIELD], verdict: [] },
    { says: 'what the module is', texts: [WRITES_THE_FIELD], verdict: [] },
    {
      says: 'both',
      texts: [READS_A_FIELD, WRITES_THE_FIELD],
      verdict: 'A retained Node Worker has unclassified owned native child dependencies',
    },
    {
      says: 'that it starts a Worker',
      texts: ['exports.a=1;', STARTS_A_WORKER],
      verdict: 'A retained Node Worker has unclassified owned native child dependencies',
    },
  ])('judges files compiled apart that say $says as one chunk', async ({ texts, verdict }) => {
    const { chunk } = await bundled('module.exports = 42;\n');
    const proof = nativeLoadsPlugin([{ id: '/native', assets: { entry, binary } }]);
    const together = { ...chunk, code: texts.map((text) => `(()=>{${text}})();`).join('\n') };

    await expect(verdictOf(proof.retained(chunk, texts))).resolves.toStrictEqual(verdict);
    await expect(verdictOf(proof.retained(together))).resolves.toStrictEqual(verdict);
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
