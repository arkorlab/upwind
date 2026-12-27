import { truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { MAX_FUNCTION_BYTES } from '../src/dependencies.ts';
import { buildFunction, type BuildFunctionInput, type BuiltFunction } from '../src/function.ts';
import type { RuntimeBundleInput } from '../src/runtime-bundle.ts';
import { WasmCollector } from '../src/wasm.ts';
import { type Files, type Project, projectWith } from './packages.ts';

// The packages of an application, its code and its files are what is looked at here, and no runtime.
vi.mock(import('../src/runtime-bundle.ts'), () => {
  return {
    bundleRuntimeModule: async (input: RuntimeBundleInput) => {
      await writeFile(input.outFile, 'export default {};\n');
    },
  };
});

const MIB = 1_048_576;
const ROUTE = '.next/server/app/route.js';

/** The Function of an application with one route, which has every file of the project in its trace. */
async function functionOf(
  project: Project,
  files: Files,
  more: Partial<BuildFunctionInput> = {},
): Promise<BuiltFunction> {
  const { root } = project;
  const outDir = path.join(root, '.arkor');
  const blobStore = new BlobStore(outDir);
  await blobStore.init();
  const patch = {
    projectDir: root,
    distDir: path.join(root, '.next'),
    chunks: [],
    instrumentation: undefined,
    wasm: [],
  };
  const assets = Object.fromEntries(
    Object.keys(files).map((name) => [name, path.join(root, name)]),
  );
  return buildFunction({
    kind: 'app',
    projectDir: root,
    repoRoot: root,
    outDir,
    patch,
    entries: [{ id: '/route', filePath: path.join(root, ROUTE) }],
    entryTraces: [{ id: '/route', assets }],
    edgeEntries: [],
    wasm: new WasmCollector(),
    manifests: [],
    runtimeManifest: '{}',
    cacheHostModule: undefined,
    blobs: [],
    files: [],
    blobStore,
    ...more,
  });
}

/** Packages that each read a file beside them, by the names of the packages. */
function readingPackages(names: readonly string[]): Files {
  const required = names.map((name) => `require('${name}')`).join(', ');
  return {
    [ROUTE]: `exports.GET = () => [${required}];`,
    ...Object.fromEntries(
      names.flatMap((name) => {
        return [
          [`node_modules/${name}/index.js`, "module.exports = __dirname + '/words.dat';"],
          [`node_modules/${name}/words.dat`, ''],
        ];
      }),
    ),
  };
}

async function weighed(project: Project, weights: Readonly<Record<string, number>>): Promise<void> {
  for (const [name, mib] of Object.entries(weights)) {
    await truncate(path.join(project.root, `node_modules/${name}/words.dat`), mib * MIB);
  }
}

function dataOf({ spec }: BuiltFunction): string[] {
  return spec.modules.filter(({ type }) => type === 'data').map(({ name }) => name);
}

describe('a Function whose packages read more than it has room for', () => {
  const WEIGHTS = { large: 40, medium: 30, small: 1, huge: 70 };

  it('goes without the largest, and says so', async () => {
    const files = readingPackages(Object.keys(WEIGHTS));
    await using project = await projectWith(files);
    await weighed(project, WEIGHTS);
    const built = await functionOf(project, files);

    expect(dataOf(built)).toStrictEqual([
      'node_modules/medium/words.dat',
      'node_modules/small/words.dat',
    ]);
    expect(built.dependencies.size.bytes).toBeLessThan(MAX_FUNCTION_BYTES);
    expect(built.dependencies.warnings).toStrictEqual([
      { package: 'huge', what: 'the files it reads, 70 MiB: a Function has no room for them' },
      { package: 'large', what: 'the files it reads, 40 MiB: a Function has no room for them' },
    ]);
  });

  it('has all that one Function could take while its routes may yet be split', async () => {
    const files = readingPackages(Object.keys(WEIGHTS));
    await using project = await projectWith(files);
    await weighed(project, WEIGHTS);
    const built = await functionOf(project, files, { deferSizeAudit: true });

    expect(dataOf(built)).toStrictEqual([
      'node_modules/large/words.dat',
      'node_modules/medium/words.dat',
      'node_modules/small/words.dat',
    ]);
  });
});

describe('a Function with a package that needs a native addon', () => {
  const FILES: Files = {
    [ROUTE]: "exports.GET = () => require('bcrypt');",
    'node_modules/bcrypt/index.js': "module.exports = require('./build/Release/bcrypt.node');",
    'node_modules/bcrypt/build/Release/bcrypt.node': 'addon',
  };

  it('is one for a Node Container, on a host that runs them', async () => {
    await using project = await projectWith(FILES);

    await expect(functionOf(project, FILES)).rejects.toThrow('requires a native Node.js runtime');
    // Draft mode renders a page again, though all were made as the application was built.
    await expect(
      functionOf(project, FILES, { prerendered: { whole: new Set(['/route']), open: new Set() } }),
    ).rejects.toThrow('requires a native Node.js runtime');
  });

  it('is not built for a host that runs none, which is told what to use', async () => {
    await using project = await projectWith(FILES);

    await expect(functionOf(project, FILES, { nodeContainers: false })).rejects.toThrow(
      [
        '@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:',
        '  - bcrypt (/route): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes',
        'A Node.js server runs them: `upwind build --target=node` builds for one.',
      ].join('\n'),
    );
  });

  it('goes into a Container for a part of a package its route may not use, or tells of it', async () => {
    const files = {
      ...FILES,
      [ROUTE]: "exports.GET = () => require('toolkit').text();",
      'node_modules/toolkit/index.js': `exports.text = () => 'text';
      exports.hash = (text) => require('bcrypt').hash(text);`,
    };
    await using project = await projectWith(files);
    const built = await functionOf(project, files, { nodeContainers: false });

    await expect(functionOf(project, files)).rejects.toThrow('requires a native Node.js runtime');
    expect(built.dependencies.warnings).toMatchObject([
      { package: 'bcrypt', what: 'its native addon, which toolkit loads', entries: ['/route'] },
    ]);
  });

  it('is built without a word where the route was made as the application was built', async () => {
    await using project = await projectWith(FILES);
    const built = await functionOf(project, FILES, {
      nodeContainers: false,
      prerendered: { whole: new Set(['/route']), open: new Set() },
    });

    expect(built.dependencies.warnings).toBeUndefined();
  });

  it('is built, and says so, where the route may have a page left to make', async () => {
    await using project = await projectWith(FILES);
    const built = await functionOf(project, FILES, {
      nodeContainers: false,
      prerendered: { whole: new Set(), open: new Set(['/route']) },
    });

    expect(built.dependencies.warnings).toMatchObject([
      { package: 'bcrypt', what: 'its native addon', entries: ['/route'] },
    ]);
  });
});
