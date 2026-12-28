import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext } from '../src/collect.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import {
  buildWorkflowFunction,
  type WorkflowBuild,
  type WorkflowFunctionInput,
} from '../src/workflow-function.ts';
import { WORKFLOW_FLOW_PATH } from '../src/workflow.ts';

vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

/** A module of WebAssembly that has a memory, which it exports as `m`, and nothing else. */
const ENGINE = Buffer.from([
  0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0,
]).toString('base64');

describe('the Function a workflow runs in', () => {
  let directory: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-workflow-function-'));
    directory = await realpath(temporary);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** The Function of a build whose flow route is this source, with these files in its trace. */
  async function built(source: string, traced: Readonly<Record<string, string>> = {}) {
    const [distDir, outDir] = [path.join(directory, '.next'), path.join(directory, '.arkor')];
    const filePath = path.join(distDir, 'server/app/flow/route.js');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(path.join(directory, 'package.json'), '{"name":"workflow-function-fixture"}\n');
    await writeFile(filePath, source);
    const assets = Object.fromEntries(
      Object.keys(traced).map((name) => [name, path.join(directory, name)]),
    );
    for (const [name, contents] of Object.entries(traced)) {
      await mkdir(path.dirname(assets[name]!), { recursive: true });
      await writeFile(assets[name]!, contents);
    }
    const blobs = new BlobStore(outDir);
    await blobs.init();
    const outputs = {
      appPages: [],
      appRoutes: [],
      pages: [],
      pagesApi: [],
      prerenders: [],
      staticFiles: [],
    } as unknown as BuildContext['outputs'];
    const flow = {
      type: 'APP_ROUTE',
      id: WORKFLOW_FLOW_PATH,
      pathname: WORKFLOW_FLOW_PATH,
      filePath,
      runtime: 'nodejs',
      assets,
      config: {},
    } as unknown as WorkflowBuild['flow'];
    const context: FunctionsContext = {
      ctx: {
        projectDir: directory,
        distDir,
        repoRoot: directory,
        config: { basePath: '' },
        outputs,
      } as unknown as BuildContext,
      outDir,
      blobs,
      cacheHostModule: undefined,
      sourceMaps: undefined,
      keptMaps: undefined,
      manifests: [],
      hook: { file: undefined, chunks: [], wasm: [], assets: {} },
      cacheHandlers: undefined,
      middleware: { output: undefined, node: [], edge: [], chunks: [], wasm: [] },
      modules: [],
      chunks: [],
      wasm: [],
      edgeEntries: [],
      routes: [],
      shipped: [],
      staticBlobs: [],
      files: { app: { files: [] }, middleware: { files: [] } },
      workflowSdk: true,
      previewData: false,
    };
    const input: WorkflowFunctionInput = {
      runtimeManifest: { routing: {} },
      files: { files: [] },
    };
    return buildWorkflowFunction({ flow, sdk: '5.5.0', outputs, hosts: [] }, context, input);
  }

  it('carries the engine the SDK has in its code, compiled', async () => {
    const workflow = await built(
      `module.exports = { engine: Buffer.from('${ENGINE}', 'base64') };`,
    );

    expect(workflow?.spec.modules.map(({ type }) => type)).toContain('wasm');
  });

  it('answers the `node:vm` a route compiled by Webpack has in its own file', async () => {
    const workflow = await built(
      `const vm = require('node:vm');
      module.exports = { engine: Buffer.from('${ENGINE}', 'base64'), run: () => new vm.Script('') };`,
    );

    expect(workflow?.dependencies.stubs).toContain('node:vm');
    expect(workflow?.dependencies.externals).not.toContain('node:vm');
  });

  it('keeps the optional accelerators of ws lazy when webpack makes them external', async () => {
    // withWorkflow leaves each require in its own module, apart from the caller that catches it.
    const workflow = await built(
      `module.exports = {
        engine: Buffer.from('${ENGINE}', 'base64'),
        modules: { 1: m => m.exports = require('bufferutil'), 2: m => m.exports = require('utf-8-validate') }
      };`,
    );

    expect(workflow?.dependencies.unresolved).toStrictEqual(['bufferutil', 'utf-8-validate']);
    expect(workflow?.dependencies.atStart ?? []).toStrictEqual([]);
  });

  it('carries the files its packages read', async () => {
    const workflow = await built(
      `exports.engine = '${ENGINE}'; exports.words = require('words');`,
      {
        'node_modules/words/index.js': "module.exports = __dirname + '/words.dat';",
        'node_modules/words/words.dat': 'one two',
      },
    );

    expect(workflow?.spec.modules).toContainEqual(
      expect.objectContaining({ name: 'node_modules/words/words.dat', type: 'data' }),
    );
  });

  it('is not built of an SDK whose engine is not found in it, which could run nothing', async () => {
    await expect(built('module.exports = { engine: undefined };')).rejects.toThrow(
      '@stayingupwind/adapter: `workflow` 5.5.0 loads the engine it runs workflows on in a way this release of Upwind does not know',
    );
  });
});
