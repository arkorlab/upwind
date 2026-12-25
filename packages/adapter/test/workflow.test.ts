import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';

import type { AdapterOutput } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FunctionsContext } from '../src/app-functions.ts';
import { buildFunction } from '../src/function.ts';
import type { PatchContext } from '../src/patches/types.ts';
import { workflowQuickjsWasmPatch } from '../src/patches/workflow-quickjs.ts';
import { arkorWasmGlobal, WasmCollector } from '../src/wasm.ts';
import {
  buildWorkflowFunction,
  warnOfNoWorld,
  type WorkflowBuild,
} from '../src/workflow-function.ts';
import {
  assertEngineShips,
  flowRouteOf,
  isEngineFile,
  NEWEST_PROVEN_SDK,
  offerEngineWasm,
} from '../src/workflow.ts';

vi.mock(import('../src/function.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, buildFunction: vi.fn<typeof actual.buildFunction>() };
});

/**
 * The Workflow SDK's QuickJS engine, taken out of a build as the modules a Function carries. Two
 * shapes of the SDK's asset module are the ones its releases have had, as Turbopack writes them; a
 * whole run on each, from start to end, is `tools/next-matrix`'s to show.
 */

const HEADER = Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
/** A file of the engine each, told apart by its last byte. */
const ENGINE: Readonly<Record<string, Uint8Array>> = {
  'quickjs.wasm': Uint8Array.from([...HEADER, 1]),
  'encoding.so': Uint8Array.from([...HEADER, 2]),
  'structured-clone.so': Uint8Array.from([...HEADER, 3]),
};
const STATE = '@workflow/core//quickjsPrecompiledModules/v1';
/** The end of every chunk, which nothing appended to one may change the meaning of. */
const MAP = '\n\n//# sourceMappingURL=assets.js.map';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function globalOf(file: string): string {
  return arkorWasmGlobal(sha256(ENGINE[file] ?? HEADER));
}

/** A file of the engine as a chunk embeds it: its base64, given to the decoder. */
function decoded(file: string): string {
  return `d("${Buffer.from(ENGINE[file] ?? HEADER).toString('base64')}")`;
}

/** The asset module before 5.12: every file as base64, decoded where the module is evaluated. */
function embeddingChunk(): string {
  return `var assets=(d=>({wasm:${decoded('quickjs.wasm')},extensions:[{name:"encoding",wasm:${decoded('encoding.so')}},{name:"structured-clone",initFn:"qjs_ext_structured_clone_init",wasm:${decoded('structured-clone.so')}}]}))(()=>{throw Error("decoded")});${MAP}`;
}

/** The asset module from 5.12 on: every file by its name and its sha256. */
function namingChunk(): string {
  const digests = Object.fromEntries(
    Object.entries(ENGINE).map(([file, bytes]) => [file, sha256(bytes)]),
  );
  return `module.exports=[60061,a=>{"use strict";let c=[{name:"encoding"},{name:"structured-clone",initFn:"qjs_ext_structured_clone_init"}],d=${JSON.stringify(digests)};a.s([c,d])}];${MAP}`;
}

/** Where the SDK keeps the modules a host compiled, in a chunk of its runtime's. */
const STATE_CHUNK =
  'module.exports=[74280,a=>{let b=(0,a.i(4).globalSingleton)("@workflow/core//quickjsPrecompiledModules",1,()=>({modules:void 0}))}];';

async function writePackage(dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, main: 'index.js' }));
  await writeFile(path.join(dir, 'index.js'), '');
}

/** What `expression` is once a chunk was evaluated, beside the Function's compiled modules. */
function evaluated(
  contents: string,
  expression: string,
  more: Readonly<Record<string | symbol, unknown>> = {},
): unknown {
  const isolate = createContext({
    module: {},
    ...Object.fromEntries(
      Object.keys(ENGINE).map((file) => [globalOf(file), `compiled ${file}`] as const),
    ),
    ...more,
  });
  // eslint-disable-next-line sonarjs/code-eval -- only the patched chunk is evaluated.
  return structuredClone(runInContext(`${contents}\n;${expression}`, isolate));
}

describe('the engine of the Workflow SDK', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(path.join(tmpdir(), 'adapter-workflow-'));
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  async function chunkOf(source: string, name = 'assets'): Promise<string> {
    const dir = path.join(projectDir, '.next', 'server', 'chunks');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${name}.js`);
    await writeFile(file, source);
    return file;
  }

  /** The SDK as a strict `node_modules` holds it: each package seen by the one that depends on it. */
  async function installSdk(engine = ENGINE): Promise<void> {
    const sdk = path.join(projectDir, 'node_modules', 'workflow');
    const core = path.join(sdk, 'node_modules', '@workflow', 'core');
    const quickjs = path.join(core, 'node_modules', 'quickjs-wasi');
    await writePackage(sdk, 'workflow');
    await writePackage(core, '@workflow/core');
    await writePackage(quickjs, 'quickjs-wasi');
    for (const [file, bytes] of Object.entries(engine)) {
      await writeFile(path.join(quickjs, file), bytes);
    }
  }

  /** The chunk as a Function carries it, once its engine was offered to that Function. */
  async function patched(chunk: string): Promise<{ contents: string; collector: WasmCollector }> {
    const collector = new WasmCollector();
    const context: PatchContext = {
      projectDir,
      distDir: path.join(projectDir, '.next'),
      chunks: [chunk],
      instrumentation: undefined,
      wasm: [],
      engineWasm: await offerEngineWasm([chunk], projectDir, collector),
    };
    const source = await readFile(chunk, 'utf8');

    expect(workflowQuickjsWasmPatch.marker?.(source)).toBe(true);

    return { contents: workflowQuickjsWasmPatch.apply(source, chunk, context).contents, collector };
  }

  /** The check a workflow Function built from `chunks` is held to. */
  async function ships(...chunks: string[]): Promise<void> {
    const engineWasm = await offerEngineWasm(chunks, projectDir, new WasmCollector());
    await assertEngineShips({ chunks, engineWasm }, '9.9.9');
  }

  it('reads each module a chunk embeds from the Function’s own', async () => {
    const { contents, collector } = await patched(await chunkOf(embeddingChunk()));

    expect(evaluated(contents, 'assets')).toStrictEqual({
      wasm: 'compiled quickjs.wasm',
      extensions: [
        { name: 'encoding', wasm: 'compiled encoding.so' },
        {
          name: 'structured-clone',
          initFn: 'qjs_ext_structured_clone_init',
          wasm: 'compiled structured-clone.so',
        },
      ],
    });
    expect(collector.modules.map((module) => module.globals)).toStrictEqual(
      collector.modules.map((module) => [arkorWasmGlobal(module.sha256)]),
    );
    expect(collector.modules).toHaveLength(Object.keys(ENGINE).length);
  });

  it('hands over the modules of the files a chunk names, as the SDK takes them from a host', async () => {
    await installSdk();
    const { contents, collector } = await patched(await chunkOf(namingChunk()));

    expect(evaluated(contents, `globalThis[Symbol.for("${STATE}")]`)).toStrictEqual({
      modules: {
        quickjs: 'compiled quickjs.wasm',
        extensions: {
          encoding: 'compiled encoding.so',
          'structured-clone': 'compiled structured-clone.so',
        },
      },
    });
    expect(collector.modules.map((module) => module.bytes)).toStrictEqual(
      collector.modules.map((module) =>
        Object.values(ENGINE).find((bytes) => sha256(bytes) === module.sha256),
      ),
    );
    expect(collector.modules).toHaveLength(Object.keys(ENGINE).length);
  });

  it('fills the state the SDK made first, and leaves modules the application gave it', async () => {
    await installSdk();
    const { contents } = await patched(await chunkOf(namingChunk()));
    const own = { quickjs: 'its own', extensions: {} };
    const modulesOf = (state: Readonly<Record<string, unknown>>): unknown =>
      evaluated(contents, 'state.modules', { state, [Symbol.for(STATE)]: state });

    expect(modulesOf({ modules: undefined })).toMatchObject({ quickjs: 'compiled quickjs.wasm' });
    expect(modulesOf({ modules: own })).toStrictEqual(own);
  });

  it('refuses files that are not the ones the build names, and a package that is not there', async () => {
    const chunk = await chunkOf(namingChunk());

    await expect(offerEngineWasm([chunk], projectDir, new WasmCollector())).rejects.toThrow(
      /could not be read from `quickjs-wasi`: Cannot find module 'workflow'/u,
    );

    await installSdk({ ...ENGINE, 'encoding.so': HEADER });

    await expect(offerEngineWasm([chunk], projectDir, new WasmCollector())).rejects.toThrow(
      /encoding\.so is not the file this build of the SDK was made for/u,
    );
  });

  it('refuses a release whose engine it finds in neither form, naming one that runs', async () => {
    await installSdk();
    const unknown = await chunkOf(
      'module.exports=[1,a=>{a.s("qjs_ext_structured_clone_init")}];',
      'unknown',
    );
    const naming = await chunkOf(namingChunk());
    const embedding = await chunkOf(embeddingChunk(), 'embedding');
    const state = await chunkOf(STATE_CHUNK, 'state');

    await expect(ships(embedding)).resolves.toBeUndefined();
    await expect(ships(naming, state)).resolves.toBeUndefined();
    await expect(ships(unknown, state)).rejects.toThrow(
      `this version does not know how \`workflow\` 9.9.9 loads its QuickJS engine, so the workflow Function would carry none it can run, and every run would fail. Install \`workflow\` ${NEWEST_PROVEN_SDK}`,
    );
    // Files it names, and nothing that reads the modules they are handed over as.
    await expect(ships(naming)).rejects.toThrow('does not know how `workflow` 9.9.9');
  });

  it('is looked for in the flow route’s own file too, where webpack keeps the state', async () => {
    await installSdk();
    const assets = { 'server/chunks/assets.js': await chunkOf(namingChunk()) };
    const filePath = path.join(projectDir, '.next', 'server', 'route.js');
    const flow = { ...route('/.well-known/workflow/v1/flow'), sourcePage: '', filePath, assets };
    // As much of the build as this Function is made from.
    const context = {
      ctx: { projectDir, distDir: path.join(projectDir, '.next'), outputs: {} },
      hook: { chunks: [], wasm: [] },
    } as unknown as FunctionsContext;
    const built = async (source: string): Promise<unknown> => {
      await writeFile(filePath, source);
      return buildWorkflowFunction(
        { flow, sdk: '9.9.9', outputs: {} as never, hosts: [] },
        context,
        {
          runtimeManifest: { routing: {} },
          files: [],
        },
      );
    };

    await expect(built('module.exports = {};')).rejects.toThrow('does not know how `workflow`');
    expect(buildFunction).not.toHaveBeenCalled();

    await built(STATE_CHUNK);

    expect(buildFunction).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'workflow', entries: [{ id: flow.id, filePath }] }),
    );
  });

  it('points to the release the matrix completes a run with', async () => {
    const manifest = await readFile(
      new URL('../../../fixtures/next-workflow-run/package.json', import.meta.url),
      'utf8',
    );
    const { dependencies } = JSON.parse(manifest) as { dependencies: Record<string, string> };

    expect(dependencies['workflow']).toBe(NEWEST_PROVEN_SDK);
  });

  it('leaves out of the Function the files the SDK would read its engine from', () => {
    const beside = '.well-known/workflow/v1/flow/__workflow_assets';

    expect(isEngineFile(`app/${beside}/encoding.so`)).toBe(true);
    expect(isEngineFile(`src/app/dashboard/${beside}/structured-clone.so`)).toBe(true);
    expect(isEngineFile(`app/${beside}/quickjs-baseline.bin`)).toBe(false);
    expect(isEngineFile('data/encoding.so')).toBe(false);
  });
});

function route(pathname: string): AdapterOutput['APP_ROUTE'] {
  return { type: 'APP_ROUTE', id: pathname, pathname, runtime: 'nodejs' } as never;
}

describe('the flow route of the Workflow SDK', () => {
  it.each([
    '/.well-known/workflow/v1/flow',
    '/v2/.well-known/workflow/v1/flow',
    '/dashboard/.well-known/workflow/v1/flow',
    '/v2/dashboard/.well-known/workflow/v1/flow',
  ])('is found at %s, under a base path and a prefix of its own', (pathname) => {
    const others = [
      route('/api/start'),
      route('/dashboard/.well-known/workflow/v1/webhook/[token]'),
      route(`${pathname}/more`),
    ];

    expect(flowRouteOf([...others, route(pathname)])?.pathname).toBe(pathname);
    expect(flowRouteOf(others)).toBeUndefined();
  });
});

describe('a build whose host may have named no World', () => {
  const build: WorkflowBuild = {
    flow: route('/.well-known/workflow/v1/flow'),
    sdk: '5.13.2',
    outputs: {} as never,
    hosts: [],
  };

  // The option is the one way to name a World: the SDK's own `setWorld()` comes with its engines,
  // which no application Function is built with.
  it('is told of the option that names one, and of nothing it cannot do', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    warnOfNoWorld(build, undefined);
    const [[said] = []] = warn.mock.calls;
    warn.mockClear();
    warnOfNoWorld(build, '/host/world.mjs');
    warnOfNoWorld({ ...build, flow: undefined }, undefined);

    expect(warn).not.toHaveBeenCalled();
    expect(said).toContain('(5.13.2), and the host named no World for it (`workflowWorldModule`)');
    expect(said).not.toContain('setWorld');

    warn.mockRestore();
  });
});
