import path from 'node:path';

import type { Plugin } from 'rolldown';

import { jsLiteral } from './codegen.ts';
import { packageOf } from './dependencies.ts';
import { remedyFor } from './native-remedies.ts';

/**
 * A native addon as a Worker has it, which loads no `.node` file: a load of one throws, as it does in
 * Node.js where the addon was never built. A package that can do without its addon has a `try` around
 * the load, and goes on with its JavaScript.
 */

/** What a load of `what` fails with, and what to use instead of the package `owner` it is of. */
export function loadFailure(what: string, owner?: string): string {
  const instead = owner === undefined ? undefined : remedyFor(owner);
  const failure = `Workers cannot load ${what}`;
  return instead === undefined ? failure : `${failure}. ${instead}`;
}

/** What throws `message` in place of a load, as an expression, with the code Node.js gives the error. */
export function unloadable(message: string): string {
  return `(()=>{throw Object.assign(new Error(${jsLiteral(message)}),{code:"ERR_DLOPEN_FAILED"})})()`;
}

/** The addon a file is, for a person to know it by: `sqlite3's native addon, node_sqlite3.node`. */
export function addonName(file: string): string {
  const owner = packageOf(file);
  const name = path.basename(file);
  return owner === undefined ? `the native addon ${name}` : `${owner}'s native addon, ${name}`;
}

/** An addon by its file, or where node-gyp builds it, which a package may leave the `.node` off. */
const ADDON_REQUEST = /\.node$|\/build\/(?:Debug|Release)\/[^/]+$/u;
const ADDON_EXTENSION = '.node';

/**
 * Bundles each addon as a module that throws. One that was never built is one too: pnpm and Bun run
 * no package's install script unless they are told to, and `pdfjs-dist` 3 goes on without `canvas`.
 */
export function nativeStubsPlugin(): Plugin {
  return {
    name: 'upwind-native-stubs',
    resolveId: {
      filter: { id: ADDON_REQUEST },
      async handler(source, importer, options) {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (resolved !== null || importer === undefined || !source.startsWith('.')) return resolved;
        const file = path.resolve(path.dirname(importer), source);
        return file.endsWith(ADDON_EXTENSION) ? file : `${file}${ADDON_EXTENSION}`;
      },
    },
    load: {
      filter: { id: /\.node$/u },
      handler(id) {
        const failure = loadFailure(addonName(id), packageOf(id));
        return { code: `${unloadable(failure)};`, moduleType: 'js' };
      },
    },
  };
}
