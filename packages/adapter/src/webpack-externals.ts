import { isBuiltin } from 'node:module';
import path from 'node:path';

import type { Plugin } from 'rolldown';

import { jsLiteral } from './codegen.ts';
import { isUnder } from './fs.ts';

/** The id such a package is bundled under. */
const ABSENT_ID_PREFIX = 'arkor-absent:';
/** A package by its name: no path, and no scheme, as `cloudflare:workers` has. */
const PACKAGE_REQUEST = /^[\w@][^:]*$/u;

/**
 * A module that fails as Node.js fails to find `specifier`. An ES module, which Rolldown has throw
 * every time it is asked for: a CommonJS one it takes for loaded after the first.
 */
function absentSource(specifier: string): string {
  const message = jsLiteral(`Cannot find module '${specifier}'`);
  return `throw Object.assign(new Error(${message}), { code: 'MODULE_NOT_FOUND' });\nexport {};\n`;
}

/**
 * A package the project told webpack to leave out (`externals`) and has not installed: one that
 * another package does without, as `ws` does without `bufferutil`, and which the Workflow SDK's
 * `withWorkflow` lists for every webpack build.
 *
 * Webpack writes an external as a module of its own, a `require` and nothing else, and the `try`
 * that makes the package optional stays in the module that asks for it. Where the bundler reads the
 * `require` nothing guards it, so the audit refused a build that Next.js's own server serves. That
 * server fails to find the package where it is asked for, and so does the Function.
 */
export function webpackExternalsPlugin(
  distDir: string,
  onAbsent: (specifier: string) => void,
): Plugin {
  const server = path.join(distDir, 'server');
  return {
    name: 'arkor-webpack-externals',
    resolveId: {
      filter: { id: PACKAGE_REQUEST },
      async handler(source, importer, options) {
        if (importer === undefined || isBuiltin(source) || !isUnder(server, importer)) {
          return null;
        }
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const installed = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (installed !== null) {
          return installed;
        }
        onAbsent(source);
        return `${ABSENT_ID_PREFIX}${source}`;
      },
    },
    load: {
      filter: { id: /^arkor-absent:/u },
      handler: (id) => absentSource(id.slice(ABSENT_ID_PREFIX.length)),
    },
  };
}
