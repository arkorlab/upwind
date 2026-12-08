import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { NodeArchiveFile } from '../src/node-archive.ts';
import {
  assertNodeProofFiles,
  proveNodeFunction,
  type NodeFunctionProof,
} from '../src/node-proof.ts';
import { reviewedFixtureBindingsSource } from './fixtures/native-bindings-source.ts';

function requiredLoaderSource(
  proof: NodeFunctionProof,
  loader: string,
): NodeFunctionProof['files'][number] {
  const source = proof.files.find((entry) => entry.file === loader);
  if (source === undefined)
    throw new Error('Reviewed loader source was omitted from original proof');
  return source;
}

function replacedLoaderFiles(files: readonly NodeArchiveFile[], loader: string): NodeArchiveFile[] {
  return files.map((file) => {
    return file.name === loader
      ? { ...file, bytes: Buffer.from('module.exports=()=>require(process.env.TARGET);') }
      : file;
  });
}

describe('reviewed native loader physical closure', () => {
  let directory: string;

  beforeEach(async () => {
    const prefix = path.join(tmpdir(), 'upwind-reviewed-loader-copy-');
    const temporary = await mkdtemp(prefix);
    directory = await realpath(temporary);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    ['16.4', 'fd4a2e414af0b19ae18ef43baed3eaa37a918db5'],
    ['16.5.0', 'd8b0867382e70b5f2e9e6b279e1c403138f0e801'],
  ] as const)(
    'binds reviewed %s loader bytes to the copied artifact even when instrumentation bundles that source',
    async (next, pinned) => {
      const distDir = path.join(directory, '.next');
      const entry = path.join(distDir, 'server/entry.cjs');
      const binary = path.join(directory, 'build/Release/addon.node');
      const loader = path.join(directory, 'node_modules/bindings/index.js');
      await mkdir(path.dirname(entry), { recursive: true });
      await mkdir(path.dirname(binary), { recursive: true });
      await mkdir(path.dirname(loader), { recursive: true });
      await writeFile(path.join(directory, 'package.json'), '{"name":"loader-copy-fixture"}\n');
      await writeFile(
        path.join(path.dirname(loader), 'package.json'),
        '{"name":"bindings","main":"index.js"}\n',
      );
      await writeFile(entry, "module.exports=()=>require('bindings')('addon.node');\n");
      await writeFile(loader, reviewedFixtureBindingsSource(next));
      await writeFile(binary, new Uint8Array([0, 1, 2]));
      const proof = await proveNodeFunction({
        kind: 'app',
        projectDir: directory,
        outDir: path.join(directory, '.arkor'),
        entries: [{ id: '/native', filePath: entry }],
        entryTraces: [{ id: '/native', assets: { entry, binary, loader } }],
        patch: { projectDir: directory, distDir, chunks: [], instrumentation: undefined, wasm: [] },
      });
      const loaderProof = requiredLoaderSource(proof, loader);
      const files = await Promise.all(
        proof.files.map(async (source) => {
          return {
            name: source.file,
            bytes: await readFile(source.file),
          };
        }),
      );
      const physical = {
        files,
        sourcePaths: new Map(files.map((file) => [file.name, file.name])),
        nameOf: (file: string) => file,
      };
      const replaced = replacedLoaderFiles(files, loader);
      const hostSources = new Map([[loader, loaderProof.sha256]]);
      const retainedLoaders = proof.native[0]?.loaderSources?.map((source) => {
        return {
          file: source.file,
          gitBlob: source.gitBlob,
        };
      });

      expect(retainedLoaders).toStrictEqual([{ file: loader, gitBlob: pinned }]);
      expect(() => {
        assertNodeProofFiles(proof, physical, new Map());
      }).not.toThrow(Error);
      expect(() => {
        assertNodeProofFiles(proof, { ...physical, files: replaced }, hostSources);
      }).toThrow('absent or changed');
    },
  );
});
