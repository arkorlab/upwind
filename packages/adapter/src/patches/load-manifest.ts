import { type Patch, Rewrite } from './types.ts';

/**
 * `load-manifest.external.js` evaluates a client reference manifest — a script — with `node:vm`,
 * handing it `process.env.NEXT_DEPLOYMENT_ID`. workerd has no `vm`. The adapter runs that same
 * evaluation at build time and ships what it returns as JSON next to the script's name (see
 * `manifests.ts`); the loader reads the JSON instead. Before 16.5 that is the whole context the
 * script ran in, which the loader assigns into its own context object; from 16.5 it is the object
 * the script took for `globalThis`, which the loader takes as that object. A manifest the build did
 * not ship still fails the read, which the `handleMissing` branch turns into what Next.js makes of
 * a missing manifest: `{}` before 16.4, and `undefined` from it.
 */

const NAME = 'load-manifest';
/**
 * Next.js's CommonJS build, which is the one a Function loads: the module is `require`d by the
 * server's own code, and the bundle is CommonJS. The package carries an ESM copy of it as well
 * (`dist/esm/server/`), written in a form this rewrite does not read and belonging to a graph
 * nothing here bundles; a target that named the file alone claimed both.
 */
const TARGET = /\/next\/dist\/server\/load-manifest\.external\.js$/u;
const EVAL_READ = "content = (0, _fs.readFileSync)(/* turbopackIgnore: true */ path, 'utf8');";
const EVAL_READ_SITES = 2;
const EVAL_RUN = '(0, _vm.runInNewContext)(content, contextObject);';
// 16.5 evaluates the script with a function whose globalThis and process are separate arguments.
const COMPILE_RUN = `(0, _vm.compileFunction)(content, [
        'globalThis',
        'process'
    ], {
        filename: path
    })(manifestGlobal, {
        env: {
            NEXT_DEPLOYMENT_ID: process.env.NEXT_DEPLOYMENT_ID
        }
    });`;
const VM_REQUIRE = 'const _vm = require("vm");';
const LEFTOVERS = [
  // 16.5 mentions runInNewContext in a standalone comment explaining why it switched.
  /^(?![ \t]*\/\/).*\b(?:runInNewContext|compileFunction)\b/mu,
  /\b_vm\b/u,
  'require("vm")',
  "require('vm')",
  'node:vm',
];

/**
 * Whether this `load-manifest.external.js` evaluates a manifest the 16.5 way, with
 * `compileFunction`. The one test both for the rewrite below and for how the build evaluates the
 * manifests it ships (`manifestEvaluationOf` in `manifests.ts`), so that the two cannot disagree
 * about a given Next.js.
 */
export function evaluatesInFunction(source: string): boolean {
  return source.includes(COMPILE_RUN);
}

export const loadManifestPatch: Patch = {
  name: NAME,
  target: TARGET,
  // One file of Next.js's own, and no copy of it anywhere else.
  reaches: ['module'],
  apply(source, file) {
    const compiled = evaluatesInFunction(source);
    const result = new Rewrite(NAME, file, source)
      .replace(
        EVAL_READ,
        String.raw`content = (0, _fs.readFileSync)(path.replace(/\.js$/, '.json'), 'utf8');`,
        EVAL_READ_SITES,
        'the manifest read',
      )
      .replace(
        compiled ? COMPILE_RUN : EVAL_RUN,
        compiled
          ? 'manifestGlobal = JSON.parse(content);'
          : 'Object.assign(contextObject, JSON.parse(content));',
        1,
        'the manifest evaluation',
      )
      .replace(VM_REQUIRE, '', 1, 'the vm import')
      .forbid(LEFTOVERS, 'a use of node:vm');
    return { contents: result.contents, edits: result.edits, notes: [] };
  },
};
