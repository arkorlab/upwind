import type { Plugin } from 'rolldown';

/**
 * A Function's files are at `/bundle`. `process.cwd()` says so, and `node:fs` takes a relative path
 * from there; workerd's `path.resolve` takes one from `/`, whatever the working directory is, and with
 * it `path.relative` and `url.pathToFileURL`, which ask it. So `readFileSync(path.resolve('content/a.md'))`,
 * which reads the project's file under `next start`, looked for `/content/a.md`, where a Function has
 * nothing.
 *
 * `node:path` is one object, whoever requires it, so its method is replaced: ahead of every module, by
 * the first of the Function's bundles to begin with this, and by none once workerd follows the working
 * directory itself.
 */
export const WORKING_DIRECTORY = `{
  const path = require('node:path');
  const { resolve } = path;
  if (resolve() !== process.cwd()) {
    path.resolve = (...parts) => {
      const resolved = resolve(...parts);
      return parts.some((part) => part.startsWith('/')) ? resolved : resolve(process.cwd(), ...parts);
    };
  }
}`;

/** `node:path` as an import names it. */
const PATH = /^(?:node:)?path(?:\/posix)?$/u;
const PATH_MODULE = '\0upwind:path';
const PATH_SOURCE = `import path from 'node:path';
export default path;
export const {
  basename, delimiter, dirname, extname, format, isAbsolute, join, matchesGlob, normalize, parse,
  posix, relative, resolve, sep, toNamespacedPath, win32,
} = path;
`;

/**
 * `node:path` for the ES modules of a bundle, whose `import { resolve }` is bound to the function
 * workerd has, and not to what the object says it is: the names are read off the object.
 */
export function pathPlugin(): Plugin {
  return {
    name: 'upwind-path',
    resolveId: {
      filter: { id: PATH },
      handler: (_source, importer, { kind }) => {
        return kind === 'require-call' || importer === PATH_MODULE
          ? undefined
          : { id: PATH_MODULE, moduleSideEffects: false };
      },
    },
    load: {
      filter: { id: /^\0upwind:path$/u },
      handler: () => PATH_SOURCE,
    },
  };
}
