import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FunctionsContext } from '../src/app-functions.ts';
import type { BuildContext } from '../src/collect.ts';
import { buildFunction, type BuiltFunction } from '../src/function.ts';
import type { PatchContext } from '../src/patches/types.ts';
import { workflowQuickjsModulesPatch } from '../src/patches/workflow-quickjs.ts';
import { arkorWasmGlobal, WasmCollector } from '../src/wasm.ts';
import { buildWorkflowFunction, workflowBuildOf } from '../src/workflow-function.ts';
import { carryEngine, engineDigestsIn } from '../src/workflow.ts';

/**
 * The engine of a Workflow SDK that reads it from files (5.12 and later): which files it is, that the
 * Function carries the very ones the SDK was built with, that the SDK is handed them, and that a
 * workflow Function which ended up without an engine fails the build. `tools/next-matrix` builds an
 * application with a release on each side of 5.12 and runs a workflow on each.
 */

vi.mock(import('../src/function.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, buildFunction: vi.fn<typeof actual.buildFunction>() };
});

const HEADER = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
/** Files of an engine, each a module of its own. */
const FILES: Readonly<Record<string, Uint8Array>> = {
  'quickjs.wasm': Uint8Array.from(HEADER),
  'encoding.so': Uint8Array.from([...HEADER, 0x00, 0x02, 0x01, 0x65]),
  'structured-clone.so': Uint8Array.from([...HEADER, 0x00, 0x02, 0x01, 0x73]),
};

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function globalOf(file: string): string {
  return arkorWasmGlobal(sha256(FILES[file] ?? new Uint8Array()));
}

const ENGINE = {
  quickjs: globalOf('quickjs.wasm'),
  extensions: {
    encoding: globalOf('encoding.so'),
    'structured-clone': globalOf('structured-clone.so'),
  },
};

/** The module of the SDK's that names its engine's files, as a build minifies it. */
const DIGESTS = Object.entries(FILES).map(([name, bytes]) => [name, sha256(bytes)] as const);
const DIGESTS_CHUNK = `module.exports=[8811,a=>{"use strict";let c=[{name:"encoding"},{name:"structured-clone",initFn:"qjs_ext_structured_clone_init"}],d={${DIGESTS.map(
  ([name, digest]) => `"${name}":"${digest}"`,
).join(',')}};a.s(["Q",0,c,"d",0,d])}]`;

const STATE =
  'module.exports=[68107,a=>{let b=(0,a.i(66004).f)("@workflow/core//quickjsPrecompiledModules",1,()=>({modules:void 0}));a.s(["f",0,function(){return b.modules}])}];';

/** A project of a test's own, with a file at each path of `files`. */
class Project {
  static async create(): Promise<Project> {
    const root = path.join(tmpdir(), 'adapter-workflow-engine-');
    return new Project(await mkdtemp(root));
  }

  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  async write(name: string, contents: string | Uint8Array): Promise<string> {
    const file = path.join(this.dir, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
    return file;
  }

  /**
   * Have it depend on `workflow` alone, each package below that where a strict install keeps it:
   * reachable from the one that depends on it, and from no other.
   */
  async installSdk(files: Readonly<Record<string, Uint8Array>> = FILES): Promise<void> {
    const sdk = 'node_modules/workflow';
    const core = `${sdk}/node_modules/@workflow/core`;
    const engine = `${core}/node_modules/quickjs-wasi`;
    const exports = Object.fromEntries(
      Object.keys(files).map((name): [string, string] => [`./${name}`, `./files/${name}`]),
    );
    const manifests = {
      '.': { name: 'app' },
      [sdk]: { name: 'workflow', version: '5.13.2', exports: './index.js' },
      [core]: { name: '@workflow/core', version: '5.13.2', exports: './index.js' },
      [engine]: { name: 'quickjs-wasi', exports },
    };
    for (const [directory, manifest] of Object.entries(manifests)) {
      await this.write(`${directory}/package.json`, JSON.stringify(manifest));
      await this.write(`${directory}/index.js`, '');
    }
    for (const [name, bytes] of Object.entries(files)) {
      await this.write(`${engine}/files/${name}`, bytes);
    }
  }
}

describe('engineDigestsIn', () => {
  it('reads the files the engine is made of out of a minified module', () => {
    expect([...(engineDigestsIn(DIGESTS_CHUNK) ?? [])]).toStrictEqual(DIGESTS);
  });

  it('reads them as the SDK wrote them, in a build that does not minify', () => {
    const digest = 'a'.repeat(64);
    const source = `export const quickjsAssetDigests = {
    "quickjs.wasm": "${digest}",
    "encoding.so": "${digest}",
};`;

    expect([...(engineDigestsIn(source) ?? [])]).toStrictEqual([
      ['quickjs.wasm', digest],
      ['encoding.so', digest],
    ]);
  });

  it.each([
    ['an SDK that embeds its engine', 'let c=d("AGFzbQEAAAABBgFgAX8Bfw==")'],
    ['a table of other files', `let d={"add.wasm":"${'b'.repeat(64)}"}`],
    [
      'a table with a file of a kind this hands over nothing for',
      `let d={"quickjs.wasm":"${'b'.repeat(64)}","unicode.dat":"${'c'.repeat(64)}"}`,
    ],
  ])('finds none in %s', (_what, source) => {
    expect(engineDigestsIn(source)).toBeUndefined();
  });
});

describe('carryEngine', () => {
  let project: Project;

  beforeEach(async () => {
    project = await Project.create();
  });

  afterEach(async () => {
    await rm(project.dir, { recursive: true, force: true });
  });

  it('publishes the files the SDK was built with, found from the packages that depend on them', async () => {
    await project.installSdk();
    const files = [
      await project.write('chunk.js', STATE),
      await project.write('digests.js', DIGESTS_CHUNK),
    ];
    const collector = new WasmCollector();

    await expect(carryEngine(project.dir, files, collector)).resolves.toStrictEqual(ENGINE);
    expect(new Set(collector.modules.map((module) => module.sha256))).toStrictEqual(
      new Set(DIGESTS.map(([, digest]) => digest)),
    );
  });

  it('refuses a file that is not the one the build was made with', async () => {
    const another = Uint8Array.from([...HEADER, 0x00, 0x01, 0x00]);
    await project.installSdk({ ...FILES, 'encoding.so': another });
    const files = [await project.write('digests.js', DIGESTS_CHUNK)];

    await expect(carryEngine(project.dir, files, new WasmCollector())).rejects.toThrow(
      'could not read the engine `workflow` runs workflows on: the encoding.so installed is not the one the build was made with',
    );
  });

  it('refuses an engine that is not installed', async () => {
    await project.installSdk({});
    const files = [await project.write('digests.js', DIGESTS_CHUNK)];

    await expect(carryEngine(project.dir, files, new WasmCollector())).rejects.toThrow(
      'could not read the engine `workflow` runs workflows on',
    );
  });

  it('carries nothing for an SDK that reads no files', async () => {
    const collector = new WasmCollector();
    const files = [await project.write('chunk.js', STATE)];

    await expect(carryEngine(project.dir, files, collector)).resolves.toBeUndefined();
    expect(collector.hasCandidates).toBe(false);
  });
});

describe('the workflow-quickjs-modules patch', () => {
  const file = '/app/.next/server/chunks/a.js';
  const other: PatchContext = {
    projectDir: '/app',
    distDir: '/app/.next',
    chunks: [],
    instrumentation: undefined,
    wasm: [],
  };
  const ctx: PatchContext = { ...other, workflowEngine: ENGINE };
  const provided = `{quickjs:globalThis.${ENGINE.quickjs},extensions:{"encoding":globalThis.${ENGINE.extensions.encoding},"structured-clone":globalThis.${ENGINE.extensions['structured-clone']}}}`;

  it('has the SDK start out with the modules the Function carries', () => {
    const result = workflowQuickjsModulesPatch.apply(STATE, file, ctx);

    expect(result.contents).toBe(STATE.replace('void 0', () => provided));
    expect(result.edits).toBe(1);
  });

  it('does so in a build that does not minify', () => {
    const source = `const provided = globalSingleton('@workflow/core//quickjsPrecompiledModules', 1, ()=>({
        modules: undefined
    }));`;

    expect(workflowQuickjsModulesPatch.apply(source, file, ctx).contents).toBe(
      source.replace('undefined', () => provided),
    );
  });

  it('is only for the Function that was given an engine, wherever its bundler left the module', () => {
    expect(workflowQuickjsModulesPatch.matchesFile?.(file, ctx)).toBe(true);
    expect(workflowQuickjsModulesPatch.matchesFile?.(file, other)).toBe(false);
    expect(
      workflowQuickjsModulesPatch.target.test(
        '/app/.next/server/app/.well-known/workflow/v1/flow/route.js',
      ),
    ).toBe(true);
  });

  it.each([
    ['of another version', STATE.replace('Modules",1,', 'Modules",2,')],
    ['that holds something else', STATE.replace('modules:void 0', 'engine:void 0')],
  ])('fails the build on a state %s, which it would fill wrongly', (_what, source) => {
    expect(() => workflowQuickjsModulesPatch.apply(source, file, ctx)).toThrow(
      'workflow-quickjs-modules could not patch',
    );
  });
});

const FLOW = '/.well-known/workflow/v1/flow';

function output(pathname: string, filePath: string, assets: Readonly<Record<string, string>>) {
  return { type: 'APP_ROUTE', id: pathname, pathname, filePath, assets, runtime: 'nodejs' };
}

/** A build of an application with the SDK's flow route, reading `chunks`, and one of its own. */
async function flowBuild(
  project: Project,
  chunks: Readonly<Record<string, string>>,
): Promise<BuildContext> {
  await project.installSdk();
  const copies = `app${FLOW}/__workflow_assets`;
  const assets: Record<string, string> = {};
  for (const name of [...Object.keys(FILES), 'quickjs-baseline.bin']) {
    assets[`${copies}/${name}`] = await project.write(`${copies}/${name}`, FILES[name] ?? 'heap');
  }
  for (const [name, source] of Object.entries(chunks)) {
    const chunk = `.next/server/chunks/${name}`;
    assets[chunk] = await project.write(chunk, source);
  }
  const flow = await project.write(`.next/server/app${FLOW}/route.js`, 'module.exports={}');
  const start = await project.write('.next/server/app/api/start/route.js', 'module.exports={}');
  return {
    projectDir: project.dir,
    repoRoot: project.dir,
    distDir: path.join(project.dir, '.next'),
    config: { basePath: '' },
    outputs: {
      appPages: [],
      appRoutes: [
        output(FLOW, flow, assets),
        output(`${FLOW}.rsc`, flow, assets),
        output('/api/start', start, {}),
        output('/api/start.rsc', start, {}),
      ],
      pages: [],
      pagesApi: [],
    },
  } as unknown as BuildContext;
}

function workflowOf(ctx: BuildContext) {
  return workflowBuildOf(ctx, {
    exported: false,
    outDir: ctx.projectDir,
    hosts: [],
    worldModule: undefined,
  });
}

/** The workflow Function of `ctx`, its bundling replaced by one that applied `patches`. */
async function built(
  ctx: BuildContext,
  patches: readonly string[],
  modules: readonly string[] = [],
): Promise<BuiltFunction | undefined> {
  vi.mocked(buildFunction).mockResolvedValue({
    spec: { modules: modules.map((type) => ({ type })) },
    dependencies: { patches: patches.map((patch) => ({ patch })) },
  } as unknown as BuiltFunction);
  const context = {
    ctx,
    outDir: ctx.projectDir,
    manifests: [],
    hook: { chunks: [], wasm: [], assets: {} },
  } as unknown as FunctionsContext;
  return buildWorkflowFunction(await workflowOf(ctx), context, {
    runtimeManifest: { routing: {} },
    files: { files: [] },
  });
}

describe('the workflow Function', () => {
  let project: Project;

  beforeEach(async () => {
    project = await Project.create();
  });

  afterEach(async () => {
    vi.mocked(buildFunction).mockReset();
    await rm(project.dir, { recursive: true, force: true });
  });

  it('takes the flow route out of the application under both of its names', async () => {
    const { outputs } = await workflowOf(await flowBuild(project, {}));

    expect(outputs.appRoutes.map((route) => route.pathname)).toStrictEqual([
      '/api/start',
      '/api/start.rsc',
    ]);
  });

  it('carries no copy of the engine as data, and the heap the SDK prepared', async () => {
    const { flow } = await workflowOf(await flowBuild(project, {}));

    expect(Object.keys(flow?.assets ?? {})).toStrictEqual([
      `app${FLOW}/__workflow_assets/quickjs-baseline.bin`,
    ]);
  });

  it('is handed the engine its chunks ask for', async () => {
    const ctx = await flowBuild(project, { 'state.js': STATE, 'digests.js': DIGESTS_CHUNK });

    await expect(built(ctx, ['workflow-quickjs-modules'])).resolves.toBeDefined();
    expect(vi.mocked(buildFunction).mock.calls[0]?.[0].patch.workflowEngine).toStrictEqual(ENGINE);
  });

  it('is handed none where its chunks embed one', async () => {
    const ctx = await flowBuild(project, { 'state.js': STATE });

    await expect(built(ctx, [], ['esm', 'wasm'])).resolves.toBeDefined();
    expect(vi.mocked(buildFunction).mock.calls[0]?.[0].patch.workflowEngine).toBeUndefined();
  });

  it.each([
    ['embeds one that was not found', { 'state.js': 'module.exports={}' }, ['esm']],
    // The files are in the Function all the same, with the SDK never told of them.
    [
      'has nowhere to be handed the one it reads from files',
      { 'digests.js': DIGESTS_CHUNK },
      ['esm', 'wasm'],
    ],
  ])('fails the build where its SDK %s', async (_what, chunks, modules) => {
    const ctx = await flowBuild(project, chunks);

    await expect(built(ctx, ['instrumentation'], modules)).rejects.toThrow(
      '`workflow` 5.13.2 loads the engine it runs workflows on in a way this release of Upwind does not know',
    );
  });
});
