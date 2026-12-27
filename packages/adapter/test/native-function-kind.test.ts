import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { AuditError } from '../src/dependencies.ts';
import { buildFunction, type BuildFunctionInput, type FunctionKind } from '../src/function.ts';
import { NativeFunctionRequiredError } from '../src/native-loads.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { WasmCollector } from '../src/wasm.ts';

// Keep the production app bundle and audit dispatch. This fixture needs no application runtime.
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

async function failureOf(input: BuildFunctionInput): Promise<unknown> {
  try {
    await buildFunction(input);
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('native capability dispatch by Function kind', () => {
  let directory: string;
  let distDir: string;
  let entry: string;
  let binary: string;
  let outDir: string;
  let blobs: BlobStore;

  beforeEach(async () => {
    const prefix = path.join(tmpdir(), 'upwind-native-kind-');
    const temporary = await mkdtemp(prefix);
    directory = await realpath(temporary);
    distDir = path.join(directory, '.next');
    outDir = path.join(directory, '.arkor');
    entry = path.join(distDir, 'server/native.cjs');
    binary = path.join(distDir, 'server/addon.node');
    await mkdir(path.dirname(entry), { recursive: true });
    await writeFile(path.join(directory, 'package.json'), '{"name":"native-kind-fixture"}\n');
    // The real app pipeline only reads these bytes as proof metadata, never as a loaded addon.
    await writeFile(binary, new Uint8Array([0, 1, 2]));
    await writeFile(entry, "module.exports={handler:()=>require('./addon.node')};\n");
    blobs = new BlobStore(outDir);
    await blobs.init();
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function input(kind: FunctionKind): BuildFunctionInput {
    return {
      kind,
      projectDir: directory,
      repoRoot: directory,
      outDir,
      patch: { projectDir: directory, distDir, chunks: [], instrumentation: undefined, wasm: [] },
      entries: [{ id: '/native', filePath: entry }],
      entryTraces: [{ id: '/native', assets: { entry, binary } }],
      edgeEntries: [],
      wasm: new WasmCollector(),
      manifests: [],
      runtimeManifest: '{}',
      cacheHostModule: undefined,
      blobs: [],
      files: [],
      blobStore: blobs,
    };
  }

  it.each(['middleware', 'workflow'] as const)(
    'refuses an addon in the %s Function, which only a Worker is made of',
    async (kind) => {
      const error = await failureOf(input(kind));
      assert.instanceOf(error, Error, 'The Function build did not throw an Error');

      expect(error).toBeInstanceOf(AuditError);
      expect(error.message).toContain(
        `the ${kind} Function loads native Node.js addons, which Workers cannot run`,
      );
    },
  );

  it('keeps the typed automatic placement signal for an app Function only', async () => {
    const error = await failureOf(input('app'));

    expect(error).toBeInstanceOf(NativeFunctionRequiredError);
    expect(error).toMatchObject({
      loads: [{ kind: 'direct', importer: entry, binary, owners: ['/native'] }],
    });
  });

  it('refuses the addon where no Node.js server would take on what else the app loads', async () => {
    await writeFile(
      entry,
      "exports.native=require('./addon.node'); exports.other=(name)=>require(name);\n",
    );
    const error = await failureOf(input('app'));
    assert.instanceOf(error, AuditError, 'The Function build did not refuse the addon');

    expect(error.message).toContain('the app Function loads native Node.js addons');
    expect(error.cause).toBeInstanceOf(AuditError);
    expect(String(error.cause)).toContain('bundler could not follow');
  });
});
