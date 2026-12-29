import { execSync } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type OutputAsset, type OutputChunk, rolldown } from 'rolldown';

/**
 * The adapter as a published package reads: one JavaScript module.
 *
 * `next build` loads the adapter through `adapterPath` or `NEXT_ADAPTER_PATH`, which means **Node**
 * loads it — and Node strips the types from a `.ts` file only outside `node_modules`. So a copy
 * installed from a registry has to be JavaScript, where a copy linked from a workspace can stay
 * the sources it is.
 *
 * `@stayingupwind/core` is bundled in: it is this adapter's own vocabulary, and a reader of the published
 * package has no reason to resolve it. `@stayingupwind/runtime` is not, and must not be — the adapter
 * resolves it to a *path* and hands that to the bundler that builds a Function, so it has to be a
 * package on disk rather than something inlined here.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = path.join(ROOT, 'dist');

const EXTERNAL = [
  // Resolved to a path and bundled into the Function, never imported here.
  '@stayingupwind/runtime',
  // Phinbel locates its loaders and replacements relative to its own module.
  '#phinbel/upwind',
  // The bundlers and parsers the adapter drives.
  // `rolldown` by pattern, not by name: `rolldown/parseAst` is a subpath, and inlining it drags
  // in the loader that finds rolldown's native binding — which then looks for it beside *this*
  // file and fails.
  /^rolldown(\/|$)/u,
  // For the same reason: its loader looks for its native binding beside its own files.
  'oxc-parser',
  '@oxc-project/types',
  'jsonc-parser',
  'smol-toml',
  // The source map readers, which are dependencies of their own rather than code of this package's.
  '@jridgewell/sourcemap-codec',
  '@jridgewell/trace-mapping',
  // The build this adapter is called by.
  'next',
];

/**
 * The published `index.js`: the adapter, once `src/node-gate.ts` has let this Node.js through. It is
 * loaded with `require()`, since a module named in an `import` is parsed before anything runs, and an
 * `await import()` would keep a CommonJS `next.config.js` from loading this entry: Node.js refuses to
 * `require()` a module with a top-level `await` (`ERR_REQUIRE_ASYNC_MODULE`).
 */
function gatedEntry(output: readonly (OutputChunk | OutputAsset)[]): string {
  const adapter = output.find((file) => file.fileName === 'adapter.js');
  if (adapter?.type !== 'chunk' || !adapter.exports.includes('default')) {
    throw new Error('the build produced no dist/adapter.js with the adapter as its default export');
  }
  const names = adapter.exports.filter((name) => name !== 'default');
  return `import { createRequire } from 'node:module';

import { refuseOldNode } from './node-gate.js';

refuseOldNode();
const adapter = createRequire(import.meta.url)('./adapter.js');

export default adapter.default;
export const { ${names.join(', ')} } = adapter;
`;
}

/**
 * Until Phinbel publishes to npm, build the pinned source archive with the tools in our
 * lockfile. Only the Upwind entry, its loaders and their replacements go into the adapter.
 * Preserve Phinbel's package scope for its browser mappings and internal imports.
 */
async function buildPhinbel(): Promise<void> {
  const source = fileURLToPath(new URL('.', import.meta.resolve('phinbel/package.json')));
  const manifest = 'package.json';
  const project = 'tsconfig.json';
  const dir = path.join(OUT_DIR, 'phinbel');
  await mkdir(dir, { recursive: true });
  for (const file of ['src', 'scripts', manifest, 'NOTICE', 'LICENSE-APACHE', 'LICENSE-MIT']) {
    await cp(path.join(source, file), path.join(dir, file), { recursive: true });
  }
  const tsconfig = JSON.parse(await readFile(path.join(source, project), 'utf8')) as {
    compilerOptions: Record<string, unknown>;
  };
  await writeFile(
    path.join(dir, project),
    JSON.stringify({
      compilerOptions: {
        ...tsconfig.compilerOptions,
        paths: { '@stayingupwind/adapter': ['../../types/index.d.ts'] },
      },
      include: [
        'src/upwind.ts',
        'src/upwind-loader.cts',
        'src/upwind-imports.cts',
        'src/source-loader.cts',
        'src/adapters/**/*',
      ],
    }),
  );
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- npm from the Node installation running this build.
  execSync('npm run build', { cwd: dir, stdio: 'inherit' });
  for (const file of ['src', 'scripts', project]) {
    await rm(path.join(dir, file), { recursive: true });
  }
  const { type, browser, imports } = JSON.parse(
    await readFile(path.join(dir, manifest), 'utf8'),
  ) as Record<string, unknown>;
  await writeFile(path.join(dir, manifest), JSON.stringify({ type, browser, imports }));
}

async function main(): Promise<void> {
  await rm(OUT_DIR, { recursive: true, force: true });
  await buildPhinbel();
  const build = await rolldown({
    input: {
      adapter: path.join(ROOT, 'src/index.ts'),
      'node-gate': path.join(ROOT, 'src/node-gate.ts'),
      'project-config': path.join(ROOT, 'src/project-config.ts'),
    },
    platform: 'node',
    external: [...EXTERNAL, /^node:/u],
  });
  const { output } = await build.write({
    dir: OUT_DIR,
    format: 'esm',
    entryFileNames: '[name].js',
    chunkFileNames: '[name]-[hash].js',
  });
  await build.close();
  await writeFile(path.join(OUT_DIR, 'index.js'), gatedEntry(output));
  // The declarations are standalone: the sources build on `@stayingupwind/core`, which is bundled in
  // above and published as TypeScript, so what `tsc` emitted from them would point at sources a
  // project that installs this package would have to compile.
  for (const name of ['index', 'project-config']) {
    await copyFile(path.join(ROOT, `types/${name}.d.ts`), path.join(OUT_DIR, `${name}.d.ts`));
  }
  for (const entry of output) {
    if (entry.type !== 'chunk' || !entry.isEntry) continue;
    const bytes = Buffer.byteLength(entry.code);
    console.log(
      `dist/${entry.fileName}: ${String(bytes)} bytes, ${String(output.length)} chunk(s)`,
    );
  }
  // These templates contain the private host/cache packages. An installed adapter copies the
  // finished JavaScript; a customer never has to install the host's workspace-only packages.
  const nativeDir = path.join(OUT_DIR, 'native');
  await mkdir(nativeDir, { recursive: true });
  for (const [name, source] of [
    ['server', path.join(ROOT, 'src/native/server.ts')],
    ['cache-worker', fileURLToPath(new URL('../../cache/src/native/worker.ts', import.meta.url))],
  ] as const) {
    await using native = await rolldown({
      input: source,
      platform: 'node',
      external: [/^node:/u],
      plugins: [
        {
          name: 'native-host-function',
          resolveId: (id) =>
            id === 'arkor:native-function' ? { id: './function.mjs', external: true } : null,
        },
      ],
      onLog(_level, log) {
        if (log.code === 'UNRESOLVED_IMPORT') throw new Error(log.message);
      },
    });
    await native.write({
      file: path.join(nativeDir, `${name}.mjs`),
      format: 'esm',
      codeSplitting: false,
    });
  }
}

await main();
