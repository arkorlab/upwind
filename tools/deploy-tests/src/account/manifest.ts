import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** A `package.json` as far as this reads and writes one. */
export interface Manifest {
  name?: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [field: string]: unknown;
}

const MANIFEST = 'package.json';
const ADAPTERS = path.join(import.meta.dirname, '..', '..', 'adapters');

/** Something of an adapter's that an application is given (`adapters/`). */
export function adapterFile(adapter: string, name: string): string {
  return path.join(ADAPTERS, adapter, name);
}

/** What an adapter adds to an application, at the versions a run is of. */
export function pinned(adapter: string): Readonly<Record<string, string>> {
  const { devDependencies } = JSON.parse(
    readFileSync(adapterFile(adapter, MANIFEST), 'utf8'),
  ) as Manifest;
  return devDependencies ?? {};
}

export function readManifest(appDir: string): Manifest {
  return JSON.parse(readFileSync(path.join(appDir, MANIFEST), 'utf8')) as Manifest;
}

export function writeManifest(appDir: string, manifest: Manifest): void {
  writeFileSync(path.join(appDir, MANIFEST), `${JSON.stringify(manifest, undefined, 2)}\n`);
}

/** Have an application depend on a package at a version, wherever it names it, or in its own. */
export function depend(manifest: Manifest, name: string, version: string): void {
  const named = [manifest.dependencies, manifest.devDependencies].find(
    (dependencies) => dependencies?.[name] !== undefined,
  );
  if (named === undefined) {
    manifest.devDependencies = { ...manifest.devDependencies, [name]: version };
  } else {
    named[name] = version;
  }
}

/** Whether an application names a package, and what it asks of it. */
export function dependencyOf(manifest: Manifest, name: string): string | undefined {
  return manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
}
