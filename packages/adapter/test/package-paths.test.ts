import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildPaths } from '../src/build-paths.ts';
import { packagePathsPlugin, packagePlaces } from '../src/package-paths.ts';
import { tracedFiles } from '../src/traced-files.ts';
import { type Files, projectWith } from './packages.ts';

const COMMONJS = 'node_modules/package/lib/index.js';
const ES_MODULE = 'node_modules/package/lib/index.mjs';
const DIRECTORY = '/bundle/node_modules/package/lib';

/** What a module of a project exports, once it is told where it is, as a Function holds it. */
async function toldOf(entry: string, files: Files): Promise<{ answer: unknown }> {
  await using project = await projectWith(files);
  const placed = packagePathsPlugin((file) =>
    path.posix.join('/bundle', path.relative(project.root, file)),
  );
  const { exports } = await project.bundle(entry, [placed]);
  // Read here: a module of the bundle runs as it is asked for, and the project is gone after.
  return { answer: (exports as { answer: unknown }).answer };
}

describe('where a package’s modules are', () => {
  it.each([
    ['`__dirname`', COMMONJS, 'exports.answer = __dirname;', DIRECTORY],
    ['`__filename`', COMMONJS, 'exports.answer = __filename;', `${DIRECTORY}/index.js`],
    [
      '`__dirname`, after text that is not ASCII',
      COMMONJS,
      "const text = '日本語 😀'; exports.answer = [text, __dirname];",
      ['日本語 😀', DIRECTORY],
    ],
    [
      'both, as the properties of an object',
      COMMONJS,
      'exports.answer = { __dirname, __filename };',
      { __dirname: DIRECTORY, __filename: `${DIRECTORY}/index.js` },
    ],
    [
      '`import.meta.url`',
      ES_MODULE,
      "export const answer = new URL('./data.wasm', import.meta.url).href;",
      `file://${DIRECTORY}/data.wasm`,
    ],
    [
      '`import.meta.dirname` and `import.meta.filename`',
      ES_MODULE,
      'export const answer = [import.meta.dirname, import.meta.filename];',
      [DIRECTORY, `${DIRECTORY}/index.mjs`],
    ],
    [
      '`__dirname`, in a module that returns at its top level',
      COMMONJS,
      'exports.answer = __dirname; if (exports.answer) return; exports.answer = undefined;',
      DIRECTORY,
    ],
  ])('is said by %s', async (_title, entry, source, expected) => {
    await expect(toldOf(entry, { [entry]: source })).resolves.toStrictEqual({ answer: expected });
  });

  it.each([
    [
      'the path of another module',
      "exports.answer = require.resolve('./worker.js');",
      `${DIRECTORY}/worker.js`,
    ],
    [
      'the path of a module of another package',
      "exports.answer = require('path').dirname(require.resolve('other/package.json'));",
      '/bundle/node_modules/other',
    ],
  ])('answers for %s', async (_title, source, expected) => {
    const files = {
      [COMMONJS]: source,
      'node_modules/package/lib/worker.js': '',
      'node_modules/other/package.json': '{}',
    };

    await expect(toldOf(COMMONJS, files)).resolves.toStrictEqual({ answer: expected });
  });

  it('answers through a loader an ES module makes', async () => {
    const files = {
      [ES_MODULE]: `import { createRequire } from 'node:module';
      export const answer = createRequire(import.meta.url).resolve('./worker.js');`,
      'node_modules/package/lib/worker.js': '',
    };

    await expect(toldOf(ES_MODULE, files)).resolves.toStrictEqual({
      answer: `${DIRECTORY}/worker.js`,
    });
  });

  it('leaves the names of another module', async () => {
    const files = {
      [ES_MODULE]: `import { __dirname as here } from './place.mjs';
      export { __filename } from './place.mjs';
      export * as __place from './place.mjs';
      export const answer = here;`,
      'node_modules/package/lib/place.mjs': `export const __dirname = '/theirs';
      export const __filename = '/theirs/place.mjs';`,
    };

    await expect(toldOf(ES_MODULE, files)).resolves.toStrictEqual({ answer: '/theirs' });
  });

  it.each([
    [
      'names of its own',
      'exports.answer = ((__dirname) => [__dirname, { __dirname: 1 }.__dirname])("own");',
      ['own', 1],
    ],
    ['a name it declares', "var __dirname = '/declared'; exports.answer = __dirname;", '/declared'],
    ['a name it assigns', "__dirname = '/assigned'; exports.answer = __dirname;", '/assigned'],
    ['a module of Node.js’s', "exports.answer = require.resolve('node:fs');", 'node:fs'],
  ])('leaves %s', async (_title, source, expected) => {
    await expect(toldOf(COMMONJS, { [COMMONJS]: source })).resolves.toStrictEqual({
      answer: expected,
    });
  });

  it.each([
    ['the application’s own', 'lib/index.js'],
    ['Next.js’s', 'node_modules/next/dist/server/require-hook.js'],
    [
      'Next.js’s in a store',
      'node_modules/.pnpm/next@16.5.3_react@19.3.0/node_modules/next/dist/server/require-hook.js',
    ],
  ])('leaves a module of %s', async (_title, entry) => {
    const { answer } = await toldOf(entry, { [entry]: 'exports.answer = __dirname;' });

    expect(answer).not.toMatch(/^\/bundle\//u);
  });
});

describe('where TypeScript is', () => {
  /** As `@typescript/vfs` looks for the library, by names spelled for no bundler to see them. */
  const LOOKS_FOR_LIBRARY = `const path = require(String.fromCharCode(112, 97, 116, 104));
  exports.answer = path.dirname(require.resolve('typescript'));`;

  it.each([
    ['the project', 'node_modules/typescript', ''],
    ['a store', 'node_modules/.pnpm/typescript@5.9.2/node_modules/typescript', ''],
    ['an application in a repository', 'apps/web/node_modules/typescript', 'apps/web'],
    ['the repository of an application', 'node_modules/typescript', 'apps/web'],
  ])('is beside the library the Function holds, in %s', async (_title, compiler, application) => {
    const vfs = path.join(path.dirname(compiler), '@typescript/vfs/index.js');
    const library = `${compiler}/lib/lib.d.ts`;
    await using project = await projectWith({
      [vfs]: LOOKS_FOR_LIBRARY,
      [library]: 'interface String {}',
      [`${compiler}/package.json`]: '{"name":"typescript","main":"lib/typescript.js"}',
      [`${compiler}/lib/typescript.js`]: '',
      [path.join(application, 'package.json')]: '{}',
    });
    const { root } = project;
    const projectDir = path.join(root, application);
    const distDir = path.join(projectDir, '.next');
    const assets = { [library]: path.join(root, library) };
    const files = tracedFiles([{ assets }], projectDir, distDir, root);
    const places = packagePlaces(buildPaths(projectDir, distDir), files);
    const { exports } = await project.bundle(vfs, [packagePathsPlugin(places)]);

    expect(files).toMatchObject([{ name: library }]);
    expect((exports as { answer: string }).answer).toBe(`/bundle/${compiler}/lib`);
  });
});
