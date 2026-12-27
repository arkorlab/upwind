import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { buildFunction } from '../src/function.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import {
  carriedFiles,
  filesReadBy,
  namesDeclaration,
  withFiles,
} from '../src/stray-declarations.ts';
import { WasmCollector } from '../src/wasm.ts';

/**
 * Which of the type declarations a trace lists go up with a Function. The trace here is what
 * Turbopack writes of a route that imports a `.wasm`: every file of `node_modules`, of which
 * Next.js leaves out the `.d.ts` alone.
 */

// The app bundler is the real one; the Function's runtime is no part of this.
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

const OWN = ['content/terms.md', 'types/own.d.mts'];
const STRAYS = ['node_modules/zod/index.d.cts', 'node_modules/zod/index.d.mts'];

function namesOf(files: readonly { readonly name: string }[] | undefined): string[] | undefined {
  return files?.map((file) => file.name);
}

describe('the type declarations a trace lists', () => {
  let project: string;

  /** Files of the project, each holding its own name, and the trace that lists them. */
  async function traced(files: readonly string[]): Promise<Record<string, string>> {
    for (const file of files) {
      await mkdir(path.dirname(path.join(project, file)), { recursive: true });
      await writeFile(path.join(project, file), file);
    }
    return Object.fromEntries(files.map((file) => [file, path.join(project, file)]));
  }

  /** What is read of a trace by a project with these patterns in `outputFileTracingIncludes`. */
  function read(
    assets: Record<string, string>,
    patterns: string[] = [],
  ): ReturnType<typeof filesReadBy> {
    return filesReadBy([{ assets }], {
      projectDir: project,
      distDir: path.join(project, '.next'),
      config: { outputFileTracingIncludes: { '/api/*': patterns } },
    });
  }

  /**
   * The data modules of a Function whose one route is `code`: in its entrypoint, in a server chunk
   * the entrypoint loads, or on the edge runtime.
   */
  async function carriedBy(
    code: string,
    assets: Record<string, string>,
    where: 'chunk' | 'edge' | 'entrypoint' = 'entrypoint',
  ): Promise<string[]> {
    const distDir = path.join(project, '.next');
    const outDir = path.join(project, '.arkor');
    const route = path.join(distDir, 'server/route.cjs');
    const chunk = path.join(distDir, 'server/chunks/route.js');
    await mkdir(path.dirname(chunk), { recursive: true });
    await writeFile(path.join(project, 'package.json'), '{"name":"upwind-strays"}\n');
    await writeFile(route, where === 'entrypoint' ? code : `require('./chunks/route.js');`);
    await writeFile(chunk, where === 'entrypoint' ? '' : code);
    const edge = {
      id: '/route',
      entryKey: 'route',
      handlerExport: 'handler',
      files: [chunk],
      wasm: [],
      inlineAssets: [],
      env: {},
    };
    const blobStore = new BlobStore(outDir);
    await blobStore.init();
    const { spec } = await buildFunction({
      kind: 'app',
      projectDir: project,
      outDir,
      patch: {
        projectDir: project,
        distDir,
        chunks: [chunk],
        instrumentation: undefined,
        wasm: [],
      },
      entries: where === 'edge' ? [] : [{ id: '/route', filePath: route }],
      edgeEntries: where === 'edge' ? [edge] : [],
      wasm: new WasmCollector(),
      manifests: [],
      runtimeManifest: '{}',
      cacheHostModule: undefined,
      blobs: [],
      ...read(assets),
      blobStore,
    });
    return spec.modules.filter((module) => module.type === 'data').map((module) => module.name);
  }

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-strays-'));
    project = await realpath(temporary);
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('go up where they are the project’s own, and not where they are a package’s no one asked for', async () => {
    const { files, withStrays } = read(await traced([...OWN, ...STRAYS]));

    expect(namesOf(files)).toStrictEqual(OWN);
    expect(namesOf(withStrays?.())).toStrictEqual([
      'content/terms.md',
      ...STRAYS,
      'types/own.d.mts',
    ]);
  });

  it('are all there is to read where none is a stray', async () => {
    const assets = await traced([...OWN, 'node_modules/typescript/lib/lib.es5.d.ts']);

    // Next.js lists a `.d.ts` only where the project added it.
    expect(namesOf(read(assets).files)).toStrictEqual([
      'content/terms.md',
      'node_modules/typescript/lib/lib.es5.d.ts',
      'types/own.d.mts',
    ]);
    expect(read(assets).withStrays).toBeUndefined();
  });

  it.each([
    './node_modules/zod/**/*',
    'node_modules/zod/*.d.[cm]ts',
    './node_modules/{zod,hono}/**',
    './node_modules/**/*.d.{ts,mts,cts}',
    './**/*',
    '**/*.d.cts',
    String.raw`node_modules\zod\**`,
  ])('go up where the project may have asked for them by %s', async (pattern) => {
    const assets = await traced(STRAYS);
    const { files, withStrays } = read(assets, [pattern]);

    expect(namesOf(files)).toStrictEqual(STRAYS);
    expect(withStrays).toBeUndefined();
  });

  it.each([
    './content/**/*',
    './node_modules/sharp/**/*',
    './node_modules/zod/**/*.json',
    './node_modules/typescript/lib/lib.*.d.ts',
  ])('do not where the project asked for %s', async (pattern) => {
    await traced(['node_modules/sharp/lib/index.js']);

    expect(read(await traced(STRAYS), [pattern]).files).toStrictEqual([]);
  });

  it.each([
    ['the one', `./${STRAYS[0]}`, STRAYS[0]],
    ['its scope', './node_modules/@types/**/*', 'node_modules/@types/pg/index.d.mts'],
    [
      'its directory, whatever that ends in',
      './node_modules/chart.js',
      'node_modules/chart.js/index.d.cts',
    ],
  ])('go up alone where the project named %s', async (_what, pattern, file) => {
    const others = ['node_modules/@types/pg/index.d.mts', 'node_modules/chart.js/index.d.cts'];
    const { files } = read(await traced([...STRAYS, ...others]), [pattern]);

    expect(namesOf(files)).toStrictEqual([file]);
  });

  it.each([
    './node_modules/@acme/ui/**/*',
    './node_modules/@acme/**/*',
    './node_modules/*/*.d.mts',
  ])('go up from the store of pnpm where the project asked for the link by %s', async (pattern) => {
    const stored = 'node_modules/.pnpm/@acme+ui@1.0.0/node_modules/@acme/ui';
    const assets = await traced([`${stored}/index.d.mts`]);
    await writeFile(path.join(project, stored, 'package.json'), '{"name":"@acme/ui"}');
    const link = path.join(project, 'node_modules/@acme/ui');
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(path.join(project, stored), link, 'dir');
    const trace = { ...assets, 'node_modules/@acme/ui': link };

    expect(read(trace).files).toStrictEqual([]);
    expect(namesOf(read(trace, [pattern]).files)).toStrictEqual([
      'node_modules/@acme/ui/index.d.mts',
    ]);
  });

  it('are none a build refuses, until the code names a declaration', async () => {
    await traced(['elsewhere.d.mts']);
    // A declaration that leads out of its package is refused, wherever it is held.
    const link = path.join(project, 'node_modules/odd/index.d.mts');
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(path.join(project, 'elsewhere.d.mts'), link);
    const found = read({ 'node_modules/odd/index.d.mts': link });

    expect(found.files).toStrictEqual([]);
    expect(found.withStrays).toThrow('unsafe traced declaration');
  });

  it.each([
    'readFileSync("/bundle/node_modules/zod/index.d.cts")',
    'file.endsWith(".d.mts")',
    '[".ts",".tsx",".d.ts"].includes(extension)',
    String.raw`/\.d\.[cm]?ts$/u.test(file)`,
    String.raw`/\.d\.(?:ts|mts|cts)$/u.test(file)`,
    String.raw`/\.d\.([cm]?)ts$/u.exec(file)`,
    String.raw`new RegExp("\\.d\\.[cm]?ts$")`,
    'glob("**/*.d.{ts,mts,cts}")',
  ])('go up with code that says %s', async (code) => {
    const found = read(await traced(STRAYS));
    const bundles = [{ namesDeclarations: false }, { namesDeclarations: namesDeclaration(code) }];

    expect(namesOf(carriedFiles(found, bundles))).toStrictEqual(STRAYS);
  });

  it.each([
    'e.d.then(t),e.d.current.mts',
    'r.d.call(t,"./uuid.ts")',
    '["next.config.ts","next.config.mts"]',
  ])('do not with code that says %s', async (code) => {
    const found = read(await traced(STRAYS));
    const bundles = [{ namesDeclarations: namesDeclaration(code) }, undefined];

    expect(carriedFiles(found, bundles)).toStrictEqual([]);
  });

  it('stay beside what else a Function is given', async () => {
    const more = [{ name: 'font.ttf', filePath: '/font.ttf' }];
    const found = read(await traced([...OWN, ...STRAYS]));
    const { files, withStrays } = withFiles(found, more);

    expect(namesOf(files)).toStrictEqual([...OWN, 'font.ttf']);
    expect(namesOf(withStrays?.())).toHaveLength(OWN.length + STRAYS.length + more.length);
  });

  // A chunk is compiled apart from the bundle that loads it, whose own text says nothing of it.
  it.each(['entrypoint', 'chunk', 'edge'] as const)(
    'are modules of a Function by what its own code says, in its %s',
    async (where) => {
      const assets = await traced([...OWN, ...STRAYS]);
      // As Turbopack's runtime has it, which is in every Function: no comment is in the code.
      const mentions = '/// <reference path="./runtime-types.d.ts" />\nmodule.exports = 1;';
      const opens = `module.exports = require('node:fs').readFileSync('node_modules/zod/index.d.cts');`;

      await expect(carriedBy(mentions, assets, where)).resolves.toStrictEqual(OWN);
      await expect(carriedBy(opens, assets, where)).resolves.toStrictEqual([
        'content/terms.md',
        ...STRAYS,
        'types/own.d.mts',
      ]);
    },
  );
});
