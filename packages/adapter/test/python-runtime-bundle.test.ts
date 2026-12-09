import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PYTHON_BINDING, PYTHON_ENTRY_HEADER } from '@stayingupwind/core/paas/python';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bundleRuntimeModule } from '../src/runtime-bundle.ts';

/** The app Function's runtime, built for a deployment with Python Functions or without. */
async function runtimeCode(dir: string, pythonRoutes: boolean): Promise<string> {
  const outFile = path.join(dir, `${String(pythonRoutes)}.mjs`);
  await bundleRuntimeModule({
    entry: fileURLToPath(import.meta.resolve('@stayingupwind/runtime/function')),
    outFile,
    moduleName: 'index.mjs',
    kind: 'app',
    name: 'app',
    workflowSdk: false,
    pythonRoutes,
    modules: { app: 'app.cjs', edge: 'edge.cjs' },
    edge: false,
    wasm: false,
    cacheHostModule: undefined,
  });
  return readFile(outFile, 'utf8');
}

describe('the forwarding to Python Functions', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-python-runtime-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('is in the runtime of a deployment with Python Functions, and only there', async () => {
    const [without, withPython] = await Promise.all([
      runtimeCode(dir, false),
      runtimeCode(dir, true),
    ]);

    expect(withPython).toContain(PYTHON_ENTRY_HEADER);
    expect(withPython).toContain(PYTHON_BINDING);
    expect(without).not.toContain(PYTHON_ENTRY_HEADER);
    expect(without).not.toContain(PYTHON_BINDING);
  }, 120_000);
});
