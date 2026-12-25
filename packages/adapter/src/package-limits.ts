import path from 'node:path';

import type { DynamicLoad } from './load-visits.ts';

export const NODE_MODULES = `${path.sep}node_modules${path.sep}`;

/**
 * The package a `node_modules` path belongs to: the innermost `node_modules/<name>`, which in pnpm's
 * store (`node_modules/.pnpm/<name>@<version>/node_modules/<name>/…`) is the package's own as well.
 */
export function packageOf(file: string): string | undefined {
  const at = file.lastIndexOf(NODE_MODULES);
  if (at === -1) {
    return undefined;
  }
  const inside = file.slice(at + NODE_MODULES.length).split(path.sep);
  const [head, second] = inside;
  if (head === undefined) {
    return undefined;
  }
  return second !== undefined && head.startsWith('@') ? `${head}/${second}` : head;
}

/**
 * What a package asks for as it runs that a Function does not have, and who is told.
 *
 * A package is written for a disk with `node_modules` on it, and most of what it looks for there it
 * never needs. `knex` requires each of the seven database drivers it can speak through in a function of
 * its own, and one is installed; `mjml` would load a component by the path in a file of settings
 * nobody wrote. Under Node.js the program starts, and the function that is called without its module
 * fails. A Function is no different — `require` finds nothing there, and throws — so the build is not
 * refused over it: refused, it kept every route of an application from being deployed for a function
 * none of them calls.
 *
 * Next.js's own files and Upwind's are held to the letter still. What the adapter knows of them is
 * written down load by load (`ALLOWED_DYNAMIC_LOADS`), and a load that is new is a release of Next.js
 * nobody has looked at. So is the application's own code: the bundler `next build` ran has refused or
 * replaced what it could not find there, and nothing is to be left.
 */
const HELD_TO_THE_LETTER = /^(?:next|@stayingupwind\/.+)$/u;

/** Whether `file` is of a package the application installed, rather than of what serves it. */
export function isInstalledPackage(file: string | undefined): boolean {
  const name = file === undefined ? undefined : packageOf(file);
  return name !== undefined && !HELD_TO_THE_LETTER.test(name);
}

/** The loads an installed package makes of a name it works out as it runs, and does not guard. */
export function packageLoads(loads: readonly DynamicLoad[]): DynamicLoad[] {
  return loads.filter((load) => !load.guarded && isInstalledPackage(load.file));
}

/**
 * What the build says of those; nothing where there are none. Of a module that is not installed it
 * says nothing: the call fails as it does under `next start`, and the record has its name
 * (`unresolved`).
 */
export function loadNotice(loads: readonly DynamicLoad[]): string | undefined {
  const names = [...new Set(packageLoads(loads).map(({ file }) => packageOf(file) ?? file))];
  if (names.length === 0) return undefined;
  const loading =
    names.length === 1 ? 'loads modules by names it works' : 'load modules by names they work';
  return `@stayingupwind/adapter: ${names.toSorted((a, b) => a.localeCompare(b)).join(', ')} ${loading} out while running, and a Function has only the modules it was built with. Whatever needs such a load fails when a request reaches it; the rest works. .arkor/dependencies.json lists them (packageRequires).`;
}
