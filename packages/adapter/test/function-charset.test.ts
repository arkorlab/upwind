import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { buildFunction } from '../src/function.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { WasmCollector } from '../src/wasm.ts';

// Keep the production app bundler; the Worker entry itself is not used by this test.
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

describe('function output charset', () => {
  it('writes an ASCII app Function without changing its Unicode values', async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-function-charset-'));
    try {
      const projectDir = await realpath(temporary);
      const distDir = path.join(projectDir, '.next');
      const outDir = path.join(projectDir, '.arkor');
      const entry = path.join(distDir, 'server/route.cjs');
      await mkdir(path.dirname(entry), { recursive: true });
      await writeFile(path.join(projectDir, 'package.json'), '{"name":"upwind-charset-fixture"}\n');
      await writeFile(entry, 'module.exports = { value: "日本語 😀" };\n');
      const blobStore = new BlobStore(outDir);
      await blobStore.init();
      const built = await buildFunction({
        kind: 'app',
        projectDir,
        outDir,
        patch: { projectDir, distDir, chunks: [], instrumentation: undefined, wasm: [] },
        entries: [{ id: '/route', filePath: entry }],
        edgeEntries: [],
        wasm: new WasmCollector(),
        manifests: [],
        runtimeManifest: '{}',
        cacheHostModule: undefined,
        blobs: [],
        files: [],
        blobStore,
      });
      const module = built.spec.modules.find(({ name }) => name === 'app.cjs');

      expect(module).toBeDefined();

      const bundle = path.join(outDir, 'work', 'app-app.cjs');
      const source = await readFile(bundle, 'utf8');

      expect(Buffer.byteLength(source)).toBe(source.length);

      const output = createRequire(import.meta.url)(bundle) as {
        entries: Record<string, () => { value: string }>;
      };

      expect(output.entries['/route']?.()).toStrictEqual({ value: '日本語 😀' });
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
});
