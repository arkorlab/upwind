import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { type OutputChunk, type Plugin, rolldown } from 'rolldown';

/** Files by their paths in a project, those of the packages installed in it among them. */
export type Files = Readonly<Record<string, string | Uint8Array>>;

export interface Project extends AsyncDisposable {
  readonly root: string;
  write(files: Files): Promise<void>;
  /** Links directories of the project, each path to the one it stands for. */
  link(links: Readonly<Record<string, string>>): Promise<void>;
  /** What Node.js has a module of the project export. */
  load(file: string): unknown;
  /** Bundles a module of the project, and does not run it. */
  chunk(file: string, plugins: readonly Plugin[]): Promise<WrittenChunk>;
  /** Bundles one, with what Node.js has the bundle export. */
  bundle(
    file: string,
    plugins: readonly Plugin[],
  ): Promise<WrittenChunk & { readonly exports: unknown }>;
}

export interface WrittenChunk {
  readonly chunk: OutputChunk;
  /** Where it was written, in the project. */
  readonly file: string;
}

/** A project on the disk, for what asks where a package is installed. It is removed as it is disposed of. */
export async function projectWith(files: Files): Promise<Project> {
  const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-packages-'));
  const root = await realpath(temporary);
  const requireThere = createRequire(path.join(root, 'package.json'));
  const load = (file: string): unknown => requireThere(path.join(root, file));
  async function write(added: Files): Promise<void> {
    for (const [name, contents] of Object.entries(added)) {
      const file = path.join(root, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, contents);
    }
  }
  async function link(links: Readonly<Record<string, string>>): Promise<void> {
    for (const [name, target] of Object.entries(links)) {
      const file = path.join(root, name);
      await mkdir(path.dirname(file), { recursive: true });
      await symlink(path.join(root, target), file);
    }
  }
  async function chunk(source: string, plugins: readonly Plugin[]): Promise<WrittenChunk> {
    const name = path.join('out', source.replaceAll('/', '-'));
    const entry = `${name}.entry.cjs`;
    const required = JSON.stringify(path.posix.join('..', source));
    // Required, as the app Function's own entry requires a route (`appEntrySource`).
    await write({ [entry]: `module.exports = require(${required});` });
    await using bundle = await rolldown({
      input: path.join(root, entry),
      platform: 'node',
      plugins: [...plugins],
      logLevel: 'silent',
    });
    const file = `${name}.cjs`;
    // One CommonJS module, as the Function's code is written (`writeAppBundle`).
    const { output } = await bundle.write({
      format: 'cjs',
      file: path.join(root, file),
      codeSplitting: false,
    });
    return { chunk: output[0], file };
  }
  await write(files);
  return {
    root,
    write,
    link,
    load,
    chunk,
    async bundle(source, plugins) {
      const written = await chunk(source, plugins);
      return { ...written, exports: load(written.file) };
    },
    async [Symbol.asyncDispose]() {
      await rm(root, { recursive: true, force: true });
    },
  };
}
