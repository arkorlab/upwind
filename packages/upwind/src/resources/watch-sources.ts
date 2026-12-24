import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

const PACKAGE_MANIFEST = 'package.json';
const PNPM_WORKSPACE = 'pnpm-workspace.yaml';
const DEPENDENCY_FILES = [
  PACKAGE_MANIFEST,
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
] as const;

function sourceVersion(file: string): string {
  try {
    const stat = statSync(file, { bigint: true });
    return `${String(stat.mtimeNs)}:${String(stat.ctimeNs)}:${String(stat.size)}:${String(stat.ino)}`;
  } catch {
    return 'missing';
  }
}

export function sourceChanges(versions: ReadonlyMap<string, string>): () => boolean {
  return () => [...versions].some(([file, version]) => sourceVersion(file) !== version);
}

export function watchFile(
  file: string,
  watchedFiles: Set<string>,
  versions: Map<string, string>,
): void {
  watchedFiles.add(file);
  if (!versions.has(file)) versions.set(file, sourceVersion(file));
}

/**
 * Watch what says which dependencies a project has: the files of its own directory, of each above it
 * with a manifest, and of the nearest pnpm workspace's root — which needs no manifest to hold the
 * lockfile the project is installed from, and past which another workspace's is not the project's.
 */
export function watchDependencies(
  projectDir: string,
  watchedFiles: Set<string>,
  versions: Map<string, string>,
): void {
  const project = path.resolve(projectDir);
  let directory = project;
  let foundPnpmWorkspace = false;
  for (;;) {
    const pnpmWorkspace: boolean =
      !foundPnpmWorkspace && existsSync(path.join(directory, PNPM_WORKSPACE));
    // Recorded wherever it is found, so that one a manifest has watched already ends the search too.
    foundPnpmWorkspace ||= pnpmWorkspace;
    if (
      pnpmWorkspace ||
      directory === project ||
      existsSync(path.join(directory, PACKAGE_MANIFEST))
    ) {
      for (const name of DEPENDENCY_FILES) {
        watchFile(path.join(directory, name), watchedFiles, versions);
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
}

export function watchManifests(
  file: string,
  watchedFiles: Set<string>,
  versions: Map<string, string>,
): void {
  let directory = path.dirname(file);
  for (;;) {
    const manifest = path.join(directory, PACKAGE_MANIFEST);
    if (existsSync(manifest)) watchFile(manifest, watchedFiles, versions);
    const parent = path.dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
}
