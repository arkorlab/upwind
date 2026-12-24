import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { type MinifyOptions, rolldown } from 'rolldown';

/**
 * A Worker of the stack, bundled as `wrangler deploy` bundles one: one ES module, with the
 * runtime's own modules left to the runtime — `cloudflare:*`, and `node:*` under `nodejs_compat`.
 * One a deployment runs is minified as well, with its names kept (`NAMES_KEPT`).
 */
export interface BundledWorker {
  readonly entry: string;
  readonly script: string;
  /** Every source module loaded, including modules removed by tree shaking. */
  readonly inputs: readonly string[];
  readonly root: string;
}

/** The scope every package of upwind's own is published under. */
const OWN_SCOPE = '@stayingupwind/';

/**
 * How a Worker a deployment runs is minified: by Rolldown's own minifier, its whitespace and
 * comments taken out and its syntax compressed, and every name left as it was written.
 *
 * Minified, because such a Worker is uploaded wherever a build is deployed and read by every
 * isolate that starts, and over two fifths of it as written is whitespace and the comments of these
 * packages, which run long on purpose. The five Workers upwind's own deploy ships came to 2,747,658
 * bytes (757,939 through `gzip -9`), and come to 1,507,089 (382,406) like this.
 *
 * Names kept, because a Worker that fails where it is deployed is read from what it left there: a
 * stack trace as V8 wrote it, with no map to read it back through, and the module that was
 * uploaded. Under its own names a frame says which function it came from, and the code at its
 * column reads as the source does. `compress.keepNames` is for the one name the compressor still
 * takes otherwise: a function or class expression's own, where nothing in the module reads it.
 *
 * Renaming as well would bring the five to 1,004,452 bytes (299,809), and renaming everything but
 * functions and classes to 1,142,879 (321,996). It is also what the pinned minifier gets wrong in
 * places, each of which the adapter looks a module over for before it renames anything in it
 * (`mangle-packages.ts` there): a check not worth carrying here for a fifth off what is uploaded.
 */
const NAMES_KEPT: MinifyOptions = {
  compress: { keepNames: { function: true, class: true } },
  mangle: false,
  codegen: { removeWhitespace: true },
};

export interface BundleWorkerOptions {
  /** The cache host leaves its runtime imports for the application build to resolve. */
  readonly platform?: 'browser' | 'neutral';
  readonly external?: readonly RegExp[];
  /**
   * Whether the module is minified, its names kept (`NAMES_KEPT`): for a Worker a deployment runs.
   * Anything else is left as it was written — a Worker only a stack on this machine runs, whose
   * size costs nothing and which is read with its sources at hand, and the cache host, which an
   * application's build bundles into a Function and minifies there.
   */
  readonly minify?: boolean;
}

export async function bundleWorker(
  entry: string,
  options: BundleWorkerOptions = {},
): Promise<BundledWorker> {
  const root = path.dirname(entry);
  const inputs = new Set<string>();
  await using bundle = await rolldown({
    cwd: root,
    input: entry,
    platform: options.platform ?? 'browser',
    preserveEntrySignatures: 'strict',
    transform: { target: 'es2024' },
    resolve: { conditionNames: ['workerd', 'worker', 'browser'] },
    external: [/^cloudflare:/u, /^node:/u, ...(options.external ?? [])],
    plugins: [
      {
        name: 'upwind-worker-inputs',
        moduleParsed(module) {
          // Output chunks omit tree-shaken modules. Ownership checks must see the source graph,
          // while virtual modules and the runtime's external imports have no source file to own.
          if (path.isAbsolute(module.id)) {
            inputs.add(module.id);
          }
        },
      },
    ],
    onLog(_level, log, defaultHandler) {
      // Rolldown normally leaves an unresolved package external. A deploy must carry its whole
      // dependency graph, apart from the runtime modules explicitly left external above.
      if (log.code === 'UNRESOLVED_IMPORT') {
        defaultHandler('error', log);
      }
    },
  });
  const { output } = await bundle.generate({
    format: 'esm',
    codeSplitting: false,
    ...(options.minify === true && { minify: NAMES_KEPT }),
  });
  if (output.length !== 1) {
    throw new Error(`Rolldown did not produce one ES module for ${entry}`);
  }
  return { entry, script: output[0].code, inputs: [...inputs], root };
}

/** The name in the nearest `package.json` above `file` that has one, read once per directory. */
function packageOf(file: string, names: Map<string, string | undefined>): string | undefined {
  const visited: string[] = [];
  let found: string | undefined;
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (names.has(dir)) {
      found = names.get(dir);
      break;
    }
    visited.push(dir);
    const candidate = path.join(dir, 'package.json');
    const manifest: unknown = existsSync(candidate)
      ? JSON.parse(readFileSync(candidate, 'utf8'))
      : undefined;
    const name: unknown =
      typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'name') : undefined;
    if (typeof name === 'string') {
      found = name;
      break;
    }
    if (path.dirname(dir) === dir) {
      break;
    }
  }
  for (const dir of visited) {
    names.set(dir, found);
  }
  return found;
}

/**
 * Refuses a Worker that bundles a module of anything but upwind's own packages and their
 * dependencies: a module of another workspace package is its host's, which a stack run from
 * upwind alone could not have. A dependency is whatever was installed (`node_modules`); a module
 * outside it belongs to the nearest package that names itself, which has to be one of upwind's.
 */
export function assertHostOnly(worker: BundledWorker): void {
  const names = new Map<string, string | undefined>();
  const foreign: string[] = [];
  for (const input of worker.inputs) {
    const file = path.resolve(worker.root, input);
    if (file.split(path.sep).includes('node_modules')) {
      continue;
    }
    const name = packageOf(file, names);
    if (name?.startsWith(OWN_SCOPE) !== true) {
      foreign.push(`${file} (${name ?? 'no package'})`);
    }
  }
  if (foreign.length > 0) {
    throw new Error(
      `${worker.entry} bundles modules of no package of upwind's own: ${foreign.join(', ')}`,
    );
  }
}
