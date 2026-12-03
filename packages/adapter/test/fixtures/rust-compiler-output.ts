import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { compileRustRoute } from '../../src/rust-routes/compiler.ts';

export type FixtureCompiler = (
  ...args: Parameters<typeof compileRustRoute>
) => Promise<Omit<Awaited<ReturnType<typeof compileRustRoute>>, 'inventory'>>;

/** Materialize a module so watcher tests exercise the same output-cache contract as Cargo. */
export function withCompilerOutput(compile: FixtureCompiler): typeof compileRustRoute {
  return async (options) => {
    const built = await compile(options);
    await mkdir(path.dirname(built.modulePath), { recursive: true });
    await writeFile(built.modulePath, '');
    return { ...built, inventory: { directories: [], files: [path.basename(built.modulePath)] } };
  };
}
