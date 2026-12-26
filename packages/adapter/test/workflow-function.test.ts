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
/** Its beginning, which is no module without the rest. */
const BEGINNING = ENGINE.slice(0, 16);
/** One that has nothing to call, which a package validates to ask whether the engine has SIMD. */
const HAS_SIMD = 'AGFzbQEAAAABBQFgAAF7AwIBAAoKAQgAQQD9D/1iCw==';

describe('the Function a workflow runs in', () => {
  let directory: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-workflow-function-'));
    directory = await realpath(temporary);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** The Function of a build whose flow route is this source. */
  async function built(source: string) {
    const [distDir, outDir] = [path.join(directory, '.next'), path.join(directory, '.arkor')];
    const filePath = path.join(distDir, 'server/app/flow/route.js');
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(path.join(directory, 'package.json'), '{"name":"workflow-function-fixture"}\n');
    await writeFile(filePath, source);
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
      assets: {},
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
      files: { app: [], middleware: [] },
      workflowSdk: true,
      previewData: false,
    };
    const input: WorkflowFunctionInput = { runtimeManifest: { routing: {} }, files: [] };
    return buildWorkflowFunction({ flow, sdk: '5.5.0', outputs, hosts: [] }, context, input);
  }

  it('carries the engine the SDK has in its code, compiled', async () => {
    const workflow = await built(`module.exports = {
      engine: Buffer.from('${ENGINE}', 'base64'),
      simd: WebAssembly.validate(Buffer.from('${HAS_SIMD}', 'base64')),
    };`);

    expect(workflow?.spec.modules.map(({ type }) => type)).toContain('wasm');
  });

  it('is not built of an SDK whose engine is not found in it, which could run nothing', async () => {
    await expect(built('module.exports = { engine: undefined };')).rejects.toThrow(
      '@stayingupwind/adapter: found no WebAssembly in `workflow` 5.5.0',
    );
  });

  it.each([
    ['the rest of a module is not beside it', `'${BEGINNING}' + process.env.REST`],
    ['the rest of a data URI is not', `'data:application/wasm;base64,${BEGINNING}' + rest()`],
    ['a module is in two', `'${BEGINNING}' + '${ENGINE.slice(BEGINNING.length)}'`],
  ])('is not built of one whose engine is found in part, where %s', async (_, extension) => {
    await expect(
      built(`module.exports = {
        engine: Buffer.from('${ENGINE}', 'base64'),
        extension: Buffer.from(${extension}, 'base64'),
      };`),
    ).rejects.toThrow(
      '@stayingupwind/adapter: found only a part of the WebAssembly in `workflow` 5.5.0',
    );
  });
});
