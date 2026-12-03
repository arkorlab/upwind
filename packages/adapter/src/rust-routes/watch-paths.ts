import { type BigIntStats, readdirSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import { isUnder } from '../fs.ts';
import type { RustRouteScan } from './entries.ts';

const BUILD_DIRECTORIES = new Set(['.arkor', '.git', '.next', '.upwind', 'node_modules']);
const UNAVAILABLE_WATCH_PATH = new Set(['EACCES', 'ENOENT', 'ENOTDIR', 'EPERM']);
export function fileStamp(info: BigIntStats | undefined): string | undefined {
  return info?.isFile() === true ? `${info.ino}/${info.ctimeNs}/${info.size}` : undefined;
}

export function watchPathUnavailable(error: unknown): boolean {
  return UNAVAILABLE_WATCH_PATH.has((error as NodeJS.ErrnoException).code ?? '');
}

/** A moved app subtree is already recursively discovered. Read just the immediate entries of
 * its newly attached watches so a populated subtree can repair an unreported build.rs input. */
export function hasRegularFile(directory: string, accepts: (name: string) => boolean): boolean {
  try {
    return readdirSync(directory, { withFileTypes: true }).some(
      (file) => file.isFile() && accepts(file.name),
    );
  } catch (error) {
    if (!watchPathUnavailable(error)) throw error;
    return false;
  }
}

export function discoverableAppDirectory(directory: string, distDir: string): boolean {
  const name = path.basename(directory);
  return !name.startsWith('_') && !BUILD_DIRECTORIES.has(name) && directory !== distDir;
}

export function conventionalBuildDirectory(name: string): boolean {
  return name === 'target' || BUILD_DIRECTORIES.has(name);
}

export function generatedTree(file: string, scan: RustRouteScan): boolean {
  return scan.generatedDirectories.some((dir) => file === dir || isUnder(dir, file));
}

/** Explicit Cargo directory inputs can themselves be named 'target'. Prune conventional build
 * directories during recursive discovery and keep the project's own outputs outside all watches. */
async function collectWatchTree(
  directory: string,
  watched: Set<string>,
  scan: RustRouteScan,
): Promise<void> {
  if (watched.has(directory) || generatedTree(directory, scan)) return;
  try {
    if (!(await lstat(directory)).isDirectory()) return;
    const children = await readdir(directory, { withFileTypes: true });
    watched.add(directory);
    for (const child of children) {
      // Dirent.isDirectory excludes symlinks and prevents cycles or escaping the declared tree.
      if (child.isDirectory() && !conventionalBuildDirectory(child.name))
        await collectWatchTree(path.join(directory, child.name), watched, scan);
    }
  } catch (error) {
    if (!watchPathUnavailable(error)) throw error;
  }
}

export async function collectDependencyDirectories(scan: RustRouteScan): Promise<void> {
  for (const entry of scan.entries.values()) {
    for (const dir of entry.directoryInputs)
      await collectWatchTree(dir, scan.inputDirectories, scan);
    if (!entry.failed) continue;
    for (const input of entry.inputs) {
      if (input.endsWith('.rs') && !scan.directories.has(path.dirname(input)))
        await collectSourceDirectory(input, scan);
    }
  }
}

/** Diagnostics also name absent modules. Watch those exact paths, and only recurse through an
 * existing local source's directory to discover further Rust modules. */
async function collectSourceDirectory(input: string, scan: RustRouteScan): Promise<void> {
  try {
    if ((await lstat(input)).isFile())
      await collectWatchTree(path.dirname(input), scan.recoveryDirectories, scan);
  } catch (error) {
    if (!watchPathUnavailable(error)) throw error;
  }
}

/** Cargo's depfile can name a directory verbatim for build.rs rerun-if-changed directives. */
export async function directoryInputs(files: ReadonlySet<string>): Promise<string[]> {
  const directories: string[] = [];
  for (const file of files) {
    try {
      if ((await lstat(file)).isDirectory()) directories.push(file);
    } catch (error) {
      if (!watchPathUnavailable(error)) throw error;
    }
  }
  return directories;
}
