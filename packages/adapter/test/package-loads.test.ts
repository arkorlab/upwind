import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import { bundledLoadsPlugin } from '../src/package-loads.ts';
import { packagePathsPlugin } from '../src/package-paths.ts';
import { type Files, projectWith } from './packages.ts';

/** Has a package of these tests, which exports it, give the answer the modules it loads make. */
async function answerOf(exports: unknown): Promise<unknown> {
  return await (exports as { answer(): unknown }).answer();
}

/** What tells a package's modules where they are, and follows their loads, for a project at `root`. */
function packagePlugins(root: string) {
  return [packagePathsPlugin((file) => path.posix.join('/bundle', path.relative(root, file)))];
}

const COMMONJS = 'node_modules/package/index.js';
const ES_MODULE = 'node_modules/package/index.mjs';
const LANGUAGES: Files = {
  'node_modules/package/languages/en.js': 'module.exports = "Hello";',
  'node_modules/package/languages/ja.js': 'module.exports = "こんにちは";',
};
const DATA: Files = { 'node_modules/package/data.json': '{"from":"beside the module"}' };
const DATA_ANSWER = { from: 'beside the module' };

interface Case {
  readonly title: string;
  readonly entry: string;
  readonly source: string;
  readonly answer: unknown;
  readonly files?: Files;
}

/** By a name put together as the code runs. */
const PUT_TOGETHER: readonly Case[] = [
  {
    title: 'a name in a template',
    entry: COMMONJS,
    source: `exports.answer = () => ['en', 'ja'].map((name) => require(\`./languages/\${name}.js\`));`,
    answer: ['Hello', 'こんにちは'],
    files: LANGUAGES,
  },
  {
    title: 'a name added to a directory',
    entry: COMMONJS,
    source: "exports.answer = () => ['en', 'ja.js'].map((name) => require('./languages/' + name));",
    answer: ['Hello', 'こんにちは'],
    files: LANGUAGES,
  },
  {
    title: 'a name between a directory and an extension',
    entry: COMMONJS,
    source:
      "exports.answer = () => ['en', 'ja'].map((name) => require('./languages/' + name + '.js'));",
    answer: ['Hello', 'こんにちは'],
    files: LANGUAGES,
  },
  {
    title: 'the name of a directory',
    entry: COMMONJS,
    source: `exports.answer = () => ['one', 'two'].map((name) => require(\`./\${name}/index.js\`));`,
    answer: [1, 2],
    files: {
      'node_modules/package/one/index.js': 'module.exports = 1;',
      'node_modules/package/two/index.js': 'module.exports = 2;',
    },
  },
  {
    title: 'the name of data, from a directory beside it',
    entry: 'node_modules/package/lib/index.js',
    source: "exports.answer = () => ['data', 'data.json'].map((name) => require('../' + name));",
    answer: [DATA_ANSWER, DATA_ANSWER],
    files: DATA,
  },
];

/** By a name kept somewhere, and read from there. */
const KEPT: readonly Case[] = [
  {
    title: 'a name in a property',
    entry: ES_MODULE,
    source: `class Options { static worker = './worker.mjs'; }
    export const answer = async () => (await import(Options.worker)).default;`,
    answer: 'the worker',
    files: { 'node_modules/package/worker.mjs': 'export default "the worker";' },
  },
  {
    title: 'a list of names, with modules of Node.js in it',
    entry: COMMONJS,
    source: `const names = ['./one.js', 'node:path', './two.js'];
    exports.answer = () => names.map((name) => typeof require(name));`,
    answer: ['number', 'object', 'string'],
    files: {
      'node_modules/package/one.js': 'module.exports = 1;',
      'node_modules/package/two.js': 'module.exports = "two";',
    },
  },
  {
    title: 'a list of names to import, with a module of Node.js in it',
    entry: ES_MODULE,
    source: `const names = ['./one.mjs', 'node:path'];
    export const answer = async () => {
      const [one, path] = await Promise.all(names.map((name) => import(name)));
      return [one.default, path.join('a', 'b'), path.default.join('a', 'b')];
    };`,
    answer: [1, 'a/b', 'a/b'],
    files: { 'node_modules/package/one.mjs': 'export default 1;' },
  },
];

/** Through a loader the module makes for itself. */
const MADE: readonly Case[] = [
  {
    title: 'a `require` made in an ES module',
    entry: ES_MODULE,
    source: `import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    export const answer = () => require('./data.json');`,
  },
  {
    title: 'a `require` made in an ES module, one of whose functions is given another',
    entry: ES_MODULE,
    source: `import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const from = (require) => require();
    export const answer = () => from(() => require('./data.json'));`,
  },
  {
    title: 'one made under another name, and called where it is made',
    entry: ES_MODULE,
    source: `import { createRequire as loaderFrom } from 'module';
    export const answer = () => loaderFrom(import.meta.url)('./data.json');`,
  },
  {
    title: 'one made of the path of the module',
    entry: ES_MODULE,
    source: `import * as nodeModule from 'node:module';
    const load = nodeModule.createRequire(import.meta.filename);
    export const answer = () => load('./data.json');`,
  },
  {
    title: 'one made where the module may have no URL',
    entry: ES_MODULE,
    source: `import { createRequire } from 'node:module';
    const here = import.meta.url ?? '/';
    const load = createRequire(here);
    export const answer = () => load('./data.json');`,
  },
  {
    title: 'one made in what was an ES module',
    entry: COMMONJS,
    source: `const module$1 = require('module');
    const url = typeof document === 'undefined'
      ? require('url').pathToFileURL(__filename).href
      : document.baseURI;
    const load = (0, module$1.createRequire)(url);
    exports.answer = () => load('./data.json');`,
  },
].map((each) => ({ ...each, answer: DATA_ANSWER, files: DATA }));

/** Through the loader the module is given, by a name bundlers do not look for. */
const HIDDEN: readonly Case[] = [
  {
    title: '`module.require`',
    entry: COMMONJS,
    source: "exports.answer = () => module.require('./data.json');",
    answer: DATA_ANSWER,
    files: DATA,
  },
  {
    title: '`module.require`, as wasm-bindgen writes it',
    entry: COMMONJS,
    source: "exports.answer = () => typeof (0, module.require)('node:path').join;",
    answer: 'function',
  },
  {
    title: '`require`, of a name spelled by its characters',
    entry: COMMONJS,
    source: 'exports.answer = () => typeof require(String.fromCharCode(112, 97, 116, 104)).join;',
    answer: 'function',
  },
  {
    title: 'an `eval` of its name',
    entry: COMMONJS,
    source: "exports.answer = () => eval('require')('./data.json');",
    answer: DATA_ANSWER,
    files: DATA,
  },
];

/** A chunk as Turbopack 16.5 writes one, of a package that makes a loader with `place`. */
function chunkOf(place: string): string {
  return `module.exports = [1, (e, t, r) => {
    let i = { get url() { return e.F("node_modules/package/lib/index.mjs"); } };
    var s = e.i(2);
    const load = (0, s.createRequire)(${place});
    e.s(["answer", 0, () => load("../data.json")]);
  }];`;
}

describe('the loads a package makes that no bundler follows', () => {
  it.each([PUT_TOGETHER, KEPT, MADE, HIDDEN].flat())(
    'finds the module by $title',
    async ({ entry, source, answer, files }) => {
      await using project = await projectWith({ ...files, [entry]: source });
      const { chunk, exports } = await project.bundle(entry, packagePlugins(project.root));

      await expect(answerOf(project.load(entry))).resolves.toStrictEqual(answer);
      await expect(answerOf(exports)).resolves.toStrictEqual(answer);
      expect(dynamicLoadsInChunk(chunk)).toStrictEqual([]);
    },
  );

  /** pdf.js, told by an application where its worker is, in full. */
  it('finds a module by the last part of the name it is given', async () => {
    await using project = await projectWith({
      [ES_MODULE]: `export const options = { worker: './worker.mjs' };
      export const answer = async () => (await import(options.worker)).default;`,
      'node_modules/package/worker.mjs': 'export default "the worker";',
    });
    const { exports } = await project.bundle(ES_MODULE, packagePlugins(project.root));
    (exports as { options: { worker: string } }).options.worker =
      'https://cdn.example/package@1.2.3/worker.mjs';

    await expect(answerOf(exports)).resolves.toBe('the worker');
  });

  it.each([
    ['exports', 'export { require };', 'require'],
    ['exports by another name', 'export { require as load };', 'load'],
    ['keeps by another name', 'export const load = require;', 'load'],
    ['keeps in an object', 'export const { require: load } = { require };', 'load'],
    ['hands to a function', 'export const load = ((loader) => loader)(require);', 'load'],
  ])('leaves a package the loader it makes and %s', async (_title, handedOn, name) => {
    await using project = await projectWith({
      ...DATA,
      'node_modules/package/plugin.json': '{"from":"a plugin"}',
      [ES_MODULE]: `import { createRequire } from 'node:module';
      const require = createRequire(import.meta.url);
      export const answer = () => require('./data.json');
      ${handedOn}`,
    });
    // Where the module is, for its loader to find what the bundle does not hold.
    const { exports } = await project.bundle(ES_MODULE, [packagePathsPlugin((file) => file)]);
    const load = (exports as Readonly<Record<string, (id: string) => unknown>>)[name];

    await expect(answerOf(exports)).resolves.toStrictEqual(DATA_ANSWER);
    expect(load?.('./plugin.json')).toStrictEqual({ from: 'a plugin' });
  });

  it.each([
    [
      'put together',
      "exports.answer = () => require('./languages/' + String('fr'));",
      './languages/fr',
    ],
    [
      'kept',
      "const names = ['./languages/en.js']; exports.answer = (at = 1) => require(names[at] ?? 'a-package');",
      'a-package',
    ],
  ])('says as Node.js does that there is none by a name %s', async (_title, source, name) => {
    await using project = await projectWith({ ...LANGUAGES, [COMMONJS]: source });
    const { exports } = await project.bundle(COMMONJS, packagePlugins(project.root));
    const failure = {
      code: 'MODULE_NOT_FOUND',
      message: expect.stringContaining(`Cannot find module '${name}'`) as string,
    };

    await expect(answerOf(project.load(COMMONJS))).rejects.toMatchObject(failure);
    await expect(answerOf(exports)).rejects.toMatchObject(failure);
  });

  it.each([
    [
      'a name nothing beside the module has',
      ES_MODULE,
      'export const answer = (name = "node:path") => import(name);',
      'import(name)',
    ],
    [
      'a name, in a module that names others only to load them',
      ES_MODULE,
      `import './one.mjs';
      export const answer = (name = "node:path") => import(name);`,
      'import(name)',
    ],
    [
      'a name two modules end in',
      COMMONJS,
      `const names = ['./one/index.js', './two/index.js'];
      exports.answer = () => names.map((name) => require(name));`,
      'require(name)',
    ],
  ])('leaves a load by %s, to be told of', async (_title, entry, source, text) => {
    await using project = await projectWith({
      [entry]: source,
      'node_modules/package/one.mjs': 'export default 1;',
      'node_modules/package/one/index.js': 'module.exports = 1;',
      'node_modules/package/two/index.js': 'module.exports = 2;',
    });
    const { chunk } = await project.bundle(entry, packagePlugins(project.root));

    expect(dynamicLoadsInChunk(chunk).map((load) => load.text)).toStrictEqual([
      expect.stringContaining(text),
    ]);
  });

  it.each([
    ['for another directory', "createRequire(process.cwd() + '/')"],
    ['for a place given itself', 'createRequire(place)'],
  ])('leaves a loader %s', async (_title, loader) => {
    await using project = await projectWith({
      ...DATA,
      [ES_MODULE]: `import { createRequire } from 'node:module';
      var place = place || import.meta.url;
      const load = ${loader};
      export const answer = () => load('./data.json');`,
    });
    const { chunk } = await project.bundle(ES_MODULE, packagePlugins(project.root));

    expect(chunk.code).toContain('createRequire)(');
    expect(Object.keys(chunk.modules)).not.toContain(
      path.join(project.root, 'node_modules/package/data.json'),
    );
  });

  it.each([
    [
      'tells being loaded from being run',
      "exports.answer = () => (module.parent ? 'loaded' : 'run');",
      'loaded',
    ],
    [
      'hands its loader to WebAssembly made of Rust',
      `const called = (load, on, name) => load.call(on, name);
      exports.answer = () => typeof called(module.require, module, 'crypto').randomBytes;`,
      'function',
    ],
  ])('gives a package the `module` by which it %s', async (_title, source, expected) => {
    await using project = await projectWith({ [COMMONJS]: source });
    const { exports } = await project.bundle(COMMONJS, packagePlugins(project.root));

    await expect(answerOf(project.load(COMMONJS))).resolves.toBe(expected);
    await expect(answerOf(exports)).resolves.toBe(expected);
  });
});

describe('the loaders Turbopack leaves in the chunk of a package', () => {
  it.each(['i.url', 'i.url ?? "/"'])('follows one made of `%s`', async (place) => {
    const chunk = '.next/server/chunks/route.js';
    await using project = await projectWith({ ...DATA, [chunk]: chunkOf(place) });
    const { chunk: bundled } = await project.bundle(chunk, [bundledLoadsPlugin(project.root)]);

    expect(Object.keys(bundled.modules)).toContain(
      path.join(project.root, 'node_modules/package/data.json'),
    );
    expect(bundled.code).not.toContain('load("../data.json")');
  });

  it.each([
    ['another module', '"file:///elsewhere/index.mjs"', DATA],
    ['a file that is not there', 'i.url', {}],
  ])('leaves one of %s', async (_title, place, files) => {
    const chunk = '.next/server/chunks/route.js';
    await using project = await projectWith({ ...files, [chunk]: chunkOf(place) });
    const { chunk: bundled } = await project.bundle(chunk, [bundledLoadsPlugin(project.root)]);

    expect(bundled.code).toContain('load("../data.json")');
  });
});
