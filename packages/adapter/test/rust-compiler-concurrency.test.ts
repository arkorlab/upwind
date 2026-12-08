import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { compileRustRoute } from '../src/rust-routes/compiler.ts';

type AfterDepfile = () => Promise<void>;
const barrier = vi.hoisted(() => ({ afterDepfile: undefined as AfterDepfile | undefined }));

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const fs = await importOriginal();
  const readFile = async (...args: Parameters<typeof fs.readFile>) => {
    const contents = await fs.readFile(...args);
    if (typeof args[0] === 'string' && args[0].endsWith('.d') && barrier.afterDepfile) {
      const resume = barrier.afterDepfile;
      barrier.afterDepfile = undefined;
      await resume();
    }
    return contents;
  };
  return { ...fs, readFile: readFile as typeof fs.readFile };
});

function source(method: string, input: string): string {
  return `use wasm_bindgen::prelude::*; #[wasm_bindgen] pub fn ${method}() -> String { include_str!("${input}").into() }`;
}

describe.runIf(process.env['UPWIND_TEST_RUST'] === '1')('concurrent Rust route builds', () => {
  it(
    'binds the Wasm from the same Cargo invocation as the dependency file',
    { timeout: 180_000 },
    async () => {
      const temporaryDirectory = await realpath(tmpdir());
      const projectDir = await mkdtemp(path.join(temporaryDirectory, 'upwind-rust-concurrent-'));
      const outputDir = path.join(projectDir, 'cache', 'route');
      const sourcePath = path.join(projectDir, 'route.rs');
      const firstInput = path.join(projectDir, 'first.txt');
      const secondInput = path.join(projectDir, 'second.txt');
      const options = { projectDir, outputDir, sourcePath };
      try {
        await mkdir(outputDir, { recursive: true });
        await writeFile(firstInput, 'first');
        await writeFile(secondInput, 'second');
        await writeFile(sourcePath, source('get', 'first.txt'));
        let second: Awaited<ReturnType<typeof compileRustRoute>> | undefined;
        // Finish a second build for the same route after the first caller has read its
        // depfile, but before it passes its final Cargo artifact to wasm-bindgen.
        barrier.afterDepfile = async () => {
          await writeFile(sourcePath, source('post', 'second.txt'));
          second = await compileRustRoute(options);
        };
        const first = await compileRustRoute(options);

        expect(first.methods).toStrictEqual(['GET']);
        expect(new Set(first.inputs)).toStrictEqual(new Set([firstInput, sourcePath]));
        expect(second?.methods).toStrictEqual(['POST']);
        expect(new Set(second?.inputs)).toStrictEqual(new Set([secondInput, sourcePath]));

        const files = await readdir(outputDir);

        expect(files.some((file) => file.startsWith('cargo-target-'))).toBe(false);
        expect(files).not.toContain('linked-cargo');
      } finally {
        barrier.afterDepfile = undefined;
        await rm(projectDir, { recursive: true, force: true });
      }
    },
  );
});
