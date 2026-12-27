import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { rolldown } from 'rolldown';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { appBundleOptions } from '../src/app-bundle.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleLinkedExternals, linkedModuleName } from '../src/linked-externals.ts';
import { FUNCTION_BANNER } from '../src/patches/index.ts';
import { WasmCollector } from '../src/wasm.ts';

const PACKAGE = 'http2-wrapper';
/** Where the package itself is installed, beside this suite. */
const INSTALLED = fileURLToPath(new URL(`../node_modules/${PACKAGE}`, import.meta.url));
/** The name Turbopack links it under, where a project keeps it out of its chunks. */
const LINKED = `${PACKAGE}-0123456789abcdef`;

/** The package bundled as a server chunk that holds it is, with the app bundle's own options. */
async function inAppBundle(root: string): Promise<string> {
  const entry = path.join(root, 'chunk.cjs');
  await writeFile(entry, `module.exports = require(${JSON.stringify(INSTALLED)});`);
  await using bundle = await rolldown(
    appBundleOptions(
      root,
      entry,
      {
        patch: {
          projectDir: root,
          distDir: path.join(root, '.next'),
          chunks: [],
          instrumentation: undefined,
          wasm: [],
        },
        wasm: new WasmCollector(),
      },
      { patches: [], stubs: [], externals: new Set(), wasm: [], embedded: [], linked: new Set() },
    ),
  );
  const { output } = await bundle.generate({
    format: 'cjs',
    codeSplitting: false,
    banner: FUNCTION_BANNER,
  });
  return output[0].code;
}

/** The modules the Function carries for the package, where the project names it as an external. */
async function linkedModules(root: string) {
  const distDir = path.join(root, '.next');
  await mkdir(path.join(distDir, 'server', 'chunks'), { recursive: true });
  await mkdir(path.join(distDir, 'node_modules'), { recursive: true });
  await symlink(INSTALLED, path.join(distDir, 'node_modules', LINKED));
  const linked = await bundleLinkedExternals({
    projectDir: root,
    files: [],
    wasm: new WasmCollector(),
    distDir,
    workDir: path.join(root, 'work'),
    kind: 'app',
    ids: [LINKED],
  });
  assert.ok(linked !== undefined);
  return Promise.all(
    linked.modules.map(async (module) => {
      return {
        type: 'ESModule' as const,
        path: path.posix.join('/bundle', module.name),
        contents: await readFile(module.file, 'utf8'),
      };
    }),
  );
}

/**
 * Loads the package from each module the address names, and answers what it exports. By an import
 * made for the request, so that one that fails is this request's and not the Worker's.
 */
const MAIN = `
  export default {
    async fetch(request) {
      const module = new URL(request.url).pathname.slice(1);
      try {
        const loaded = await import('./' + module);
        return new Response(typeof (loaded.default ?? loaded).auto);
      } catch (error) {
        return new Response(String(error), { status: 500 });
      }
    },
  };
`;

/**
 * The published package, run by workerd. `got` loads it with itself, from its version 12 to 15, so
 * what throws there fails every route that imports `got`.
 */
describe('http2-wrapper in a Function', () => {
  let root: string | undefined;
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'upwind-http2-wrapper-'));
    root = directory;
    const [application, linked] = await Promise.all([
      inAppBundle(directory),
      linkedModules(directory),
    ]);
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: PACKAGE,
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          { type: 'ESModule', path: '/bundle/main.mjs', contents: MAIN },
          { type: 'CommonJS', path: '/bundle/app.cjs', contents: application },
          ...linked,
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
  });

  afterAll(async () => {
    await runtime?.dispose();
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  });

  it.each([
    ['in a server chunk', 'app.cjs'],
    ['as a package left out of the chunks', linkedModuleName(LINKED)],
  ])('loads %s', async (_where, module) => {
    assert.ok(runtime !== undefined);
    const response = await runtime.dispatchFetch(`http://function.test/${module}`);

    await expect(response.text()).resolves.toBe('function');
  });
});
