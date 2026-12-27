import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { MANIFEST, PACKAGES_DIR } from './package-links.ts';

/**
 * A package and every package it requires in turn, by what each one's `package.json` declares, as
 * Node finds them on disk.
 */

interface PackageManifest {
  readonly version?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

/** A package by the path a lookup reaches it at, links and all, and where it really is. */
export interface ReachedPackage {
  readonly reached: string;
  readonly real: string;
}

/** What each package looked at so far requires, by where it really is. */
export type RequiredPackages = Map<string, Promise<readonly ReachedPackage[]>>;

async function isPackage(directory: string): Promise<boolean> {
  try {
    return (await stat(path.join(directory, MANIFEST))).isFile();
  } catch {
    return false;
  }
}

/** The manifest of the package at `directory`, which has one (`packageFrom`). */
export async function manifestOf(directory: string): Promise<PackageManifest> {
  return JSON.parse(await readFile(path.join(directory, MANIFEST), 'utf8')) as PackageManifest;
}

/**
 * Where Node's lookup finds `name` from `directory`: the first `node_modules/<name>` up the tree,
 * skipping a directory that is itself `node_modules`, as `Module._nodeModulePaths` lists them.
 */
export async function packageFrom(directory: string, name: string): Promise<string | undefined> {
  for (let current = directory; ;) {
    if (path.basename(current) !== PACKAGES_DIR) {
      const candidate = path.join(current, PACKAGES_DIR, name);
      if (await isPackage(candidate)) return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

async function placed(reached: string): Promise<ReachedPackage> {
  return { reached, real: await realpath(reached) };
}

/**
 * The packages the one at `real` requires, from where it really is, as Node resolves a package's
 * own requires. One it declares and nobody installed is not there to list: a platform's binding
 * among the optional ones is there only on the platform it is for.
 */
async function requiredBy(real: string): Promise<readonly ReachedPackage[]> {
  // Node loads a directory with no manifest as well, by its `index.js`. It declares nothing.
  if (!(await isPackage(real))) return [];
  const { dependencies, optionalDependencies, peerDependencies } = await manifestOf(real);
  const names = Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies });
  const required: ReachedPackage[] = [];
  for (const name of names) {
    const found = await packageFrom(real, name);
    if (found !== undefined) required.push(await placed(found));
  }
  return required;
}

/** `packages`, by the path each is reached at, and what they require in turn; each package once. */
export async function withDependencies(
  packages: readonly string[],
  known: RequiredPackages = new Map(),
): Promise<ReachedPackage[]> {
  const found = new Map<string, ReachedPackage>();
  const pending = await Promise.all(packages.map((reached) => placed(reached)));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (found.has(next.real)) continue;
    found.set(next.real, next);
    let required = known.get(next.real);
    if (required === undefined) {
      required = requiredBy(next.real);
      known.set(next.real, required);
    }
    pending.push(...(await required));
  }
  return [...found.values()];
}
