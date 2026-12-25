import type { Plugin } from 'rolldown';

import { packageOf } from './package-limits.ts';
import { NODE_VM_MODULE } from './patches/loader-hooks.ts';

/**
 * `node:vm`, for a package that imports it.
 *
 * Cloudflare Workers evaluate no code at run time, so nothing of `node:vm` works in one, and an
 * application that asks for it is refused as it is built (`FORBIDDEN_IN_APP`). A package that imports
 * it may never call it, though. `jsdom` imports it for a page whose scripts are to be run, which is
 * off unless a program asks for it, and what reads or cleans HTML with `jsdom` never does:
 * `isomorphic-dompurify`, `@mozilla/readability` as it is used on a server. Refused, one such route
 * kept a whole application from being built.
 *
 * So a package is given a module that loads, and says why when something of it is called. The build
 * names the package (`vmNotice`), since only the application knows which of its functions it uses.
 * Next.js's own files are left to the audit: the adapter rewrites those that would call it.
 */
const VM_MODULE = '\0upwind:package-vm';

const VM_SOURCE = `const unavailable = (name) => function () {
  throw new Error("node:vm's " + name + " runs code from text, which Cloudflare Workers do not");
};
const Script = class Script {};
for (const name of ["runInContext", "runInNewContext", "runInThisContext", "createCachedData"]) {
  Script.prototype[name] = unavailable("Script." + name);
}
module.exports = {
  Script,
  compileFunction: unavailable("compileFunction"),
  createContext: unavailable("createContext"),
  createScript: unavailable("createScript"),
  isContext: () => false,
  measureMemory: unavailable("measureMemory"),
  runInContext: unavailable("runInContext"),
  runInNewContext: unavailable("runInNewContext"),
  runInThisContext: unavailable("runInThisContext"),
  constants: {
    DONT_CONTEXTIFY: Symbol("vm_context_no_contextify"),
    USE_MAIN_CONTEXT_DEFAULT_LOADER: Symbol("vm_dynamic_import_main_context_default"),
  },
};
`;

/** Whether what a file does with `node:vm` is left to be seen: a package's, and not Next.js's. */
export function mayImportVm(file: string): boolean {
  const name = packageOf(file);
  return file === VM_MODULE || (name !== undefined && name !== 'next');
}

/** Resolves `node:vm` for packages, each of which is told to `onImported` by its name. */
export function packageVmPlugin(onImported: (name: string) => void): Plugin {
  return {
    name: 'upwind-package-vm',
    resolveId: {
      filter: { id: NODE_VM_MODULE },
      handler(_source, importer) {
        if (importer === undefined || !mayImportVm(importer)) return null;
        onImported(packageOf(importer) ?? importer);
        return VM_MODULE;
      },
    },
    load: (id) => (id === VM_MODULE ? { code: VM_SOURCE, moduleType: 'js' } : null),
  };
}

/** What the build says of the packages that import `node:vm`; nothing where there are none. */
export function vmNotice(packages: Iterable<string>): string | undefined {
  const names = [...new Set(packages)].toSorted((a, b) => a.localeCompare(b));
  if (names.length === 0) return undefined;
  const importing = names.length === 1 ? 'imports' : 'import';
  return `@stayingupwind/adapter: ${names.join(', ')} ${importing} node:vm, which runs code from text, as Cloudflare Workers do not. Whatever calls it there fails when a request reaches it; the rest works.`;
}
