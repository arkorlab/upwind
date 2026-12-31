import { readFileSync } from 'node:fs';
import {
  cp,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { type InputOptions, type Plugin, type ResolvedId, rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildCache, COMPILED_FILES } from '../src/build-cache.ts';
import { type BundleOptions, KeptBundle } from '../src/kept-bundle.ts';
import { bundleRuntimeModule, type RuntimeBundleInput } from '../src/runtime-bundle.ts';

/**
 * What a Function is bundled from is bundled once, and again only where something it was made of is
 * not what it was. Whatever was kept, the module is the one that a build with nothing kept makes,
 * which is what the tests here compare it with: that of the runtime, but where the project is to have
 * files of its own.
 */

/** The files a bundle was made of, since this was last emptied. */
const read = vi.hoisted((): string[] => []);

vi.mock(import('rolldown'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    rolldown: (options: InputOptions) => {
      const watch = {
        name: 'watch',
        transform(code: string, id: string) {
          if (code !== '' && path.isAbsolute(id)) read.push(path.basename(id));
          return null;
        },
      };
      return original.rolldown({ ...options, plugins: [options.plugins, watch] });
    },
  };
});

/** The directories that this process may not list, though it reads the files in them. */
const unlisted = vi.hoisted(() => new Set<string>());

vi.mock(import('node:fs'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    readdirSync: new Proxy(original.readdirSync, {
      apply(list, self, given: Parameters<typeof original.readdirSync>) {
        if (unlisted.has(String(given[0]))) throw new Error('EACCES: permission denied');
        return Reflect.apply(list, self, given);
      },
    }),
  };
});

/** Longer than any clock's by which a file system says when a file has changed. */
const TICK_MS = 30;

const RUNTIME = 'node_modules/runtime';
const HOST = '.upwind/deploy/cache-host.mjs';

/** A project with a runtime installed, as Upwind's is: in TypeScript, with a package beside it. */
const PROJECT = {
  'package.json': '{"name":"upwind-kept-bundle-fixture"}\n',
  '.next/package.json': '{"type":"commonjs"}\n',
  [`${RUNTIME}/package.json`]: '{"name":"runtime","type":"module"}',
  [`${RUNTIME}/src/function.ts`]: [
    "import { createCacheHost } from 'arkor:cache-host';",
    "import { load } from 'arkor:app';",
    "import { word } from 'words';",
    "import { mark } from './mark.ts';",
    "import settings from './settings.json' with { type: 'json' };",
    'declare const __ARKOR_FUNCTION_NAME__: string;',
    'declare const __ARKOR_WORKFLOW_SDK__: boolean;',
    'export default function greet(whom: string): string {',
    "  const end = __ARKOR_WORKFLOW_SDK__ ? 'with workflows' : 'without workflows';",
    '  return [word, whom, mark, settings.tone, __ARKOR_FUNCTION_NAME__, createCacheHost(), load, end].join(" ");',
    '}',
  ].join('\n'),
  [`${RUNTIME}/src/mark.ts`]: "import { how } from './how.ts';\nexport const mark: string = how;\n",
  [`${RUNTIME}/src/how.ts`]: "export const how = 'plainly';\n",
  [`${RUNTIME}/src/settings.json`]: '{"tone":"calm"}',
  'node_modules/words/package.json': '{"name":"words","type":"module","main":"./index.js"}',
  'node_modules/words/index.js': "export { word } from './word';\n",
  'node_modules/words/word.js': "export const word = 'hello';\n",
  [HOST]:
    "import { mark } from '../../node_modules/runtime/src/mark.ts';\nexport function createCacheHost() { return 'cached ' + mark; }\n",
};

/** A `tsconfig.json` that says where the module `marks` is. */
function marksIn(file: string): string {
  return JSON.stringify({ compilerOptions: { allowJs: true, paths: { marks: [file] } } });
}

/** Asks the bundler for a module, as the file that a plugin is to answer would, or as another. */
type Ask = (specifier: string, from?: string) => Promise<ResolvedId | null>;

/** A plugin that answers a request by one of these names with what it asks the bundler for itself. */
function answering(
  names: RegExp,
  answer: (ask: Ask, source: string, importer: string) => Promise<ResolvedId | null>,
): Plugin {
  return {
    name: 'answering',
    resolveId: {
      filter: { id: names },
      async handler(source, importer, options) {
        const ask: Ask = async (specifier, from = importer) =>
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
          this.resolve(specifier, from, { ...options, skipSelf: true });
        return answer(ask, source, importer ?? '');
      },
    },
  };
}

/** Has something happen on disk once the bundler has read what it bundles. */
function meanwhile(happen: () => Promise<void>): Plugin {
  return {
    name: 'meanwhile',
    async buildEnd() {
      // A file system tells the time by the tick of a clock, which is some milliseconds.
      await delay(TICK_MS);
      await happen();
    },
  };
}

describe('a bundle that an earlier build made', () => {
  let root: string;
  let project: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-kept-bundle-'));
    root = await realpath(temporary);
    project = path.join(root, 'project');
    await written(PROJECT);
  });

  afterEach(async () => {
    unlisted.clear();
    await rm(root, { recursive: true, force: true });
  });

  /** Writes files of the project, each by its path in it. */
  async function written(files: Readonly<Record<string, string>>): Promise<void> {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(project, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    }
  }

  /** A package as pnpm installs one, with the others that it asks for beside it. */
  async function linked(name: string, words: string) {
    const beside = path.join(project, `node_modules/.pnpm/${name}/node_modules`);
    await written({
      [`node_modules/.pnpm/${name}/node_modules/${name}/package.json`]: `{"name":"${name}"}`,
      [`node_modules/.pnpm/${name}/node_modules/${name}/index.js`]:
        "exports.word = require('words').word;\n",
    });
    await rm(path.join(beside, 'words'), { recursive: true, force: true });
    await symlink(path.join(project, words), path.join(beside, 'words'), 'junction');
  }

  /** The runtime module as a build of the project makes it, and what it read to make it. */
  async function build(given: Partial<RuntimeBundleInput> = {}) {
    const outFile = path.join(root, 'index.mjs');
    read.length = 0;
    await bundleRuntimeModule({
      entry: path.join(project, RUNTIME, 'src/function.ts'),
      outFile,
      moduleName: 'index.mjs',
      kind: 'app',
      name: 'app',
      workflowSdk: false,
      modules: { app: 'app.cjs', edge: 'edge.cjs' },
      edge: false,
      cacheHostModule: path.join(project, HOST),
      distDir: path.join(project, '.next'),
      ...given,
    });
    return {
      code: await readFile(outFile, 'utf8'),
      read: read.toSorted((a, b) => a.localeCompare(b)),
    };
  }

  /** The module as a build with nothing kept makes it. */
  async function buildFromNothing(given: Partial<RuntimeBundleInput> = {}): Promise<string> {
    const { code } = await build({ ...given, distDir: undefined });
    return code;
  }

  /** What the module says when it is run, with the code of a Function beside it that says `load`. */
  async function said(code: string): Promise<unknown> {
    const directory = await mkdtemp(path.join(root, 'function-'));
    const app = "exports.load = 'loaded';\n";
    await writeFile(path.join(directory, 'app.cjs'), app);
    await writeFile(path.join(directory, 'app-2.cjs'), app);
    await writeFile(path.join(directory, 'index.mjs'), code);
    const module = (await import(pathToFileURL(path.join(directory, 'index.mjs')).href)) as {
      default: (whom: string) => unknown;
    };
    return module.default('you');
  }

  /** All that the project's runtime is made of. */
  const ALL = [
    'cache-host.mjs',
    'function.ts',
    'how.ts',
    'index.js',
    'mark.ts',
    'settings.json',
    'word.js',
  ];
  const SAID = 'hello you plainly calm app cached plainly loaded without workflows';

  it('is not made again', async () => {
    const first = await build();
    const second = await build();

    expect(first.read).toStrictEqual(ALL);
    expect(second.read).toStrictEqual([]);
    expect(second.code).toBe(first.code);
    expect(second.code).toBe(await buildFromNothing());
    await expect(said(second.code)).resolves.toBe(SAID);
  });

  it('is that of every Function of a build, each with its own name', async () => {
    const second = { name: 'app-2', modules: { app: 'app-2.cjs', edge: 'edge-2.cjs' } };
    await build();
    const built = await build(second);

    expect(built.read).toStrictEqual([]);
    expect(built.code).toContain('"./app-2.cjs"');
    expect(built.code).toBe(await buildFromNothing(second));
    await expect(said(built.code)).resolves.toBe(SAID.replace(' app ', ' app-2 '));
  });

  it('is that of another checkout of the project, which has another path', async () => {
    const first = await build();
    const before = project;
    project = path.join(root, 'elsewhere/checkout');
    await cp(before, project, { recursive: true });
    await rm(before, { recursive: true });
    const moved = await build();

    expect(moved.read).toStrictEqual([]);
    expect(moved.code).toBe(first.code);
  });

  /**
   * Builds before and after a change, which has to come to what is made with nothing kept, and to be
   * kept in its turn. What the module of it says, then.
   */
  async function changed(change: () => Promise<void>): Promise<unknown> {
    await build();
    await change();
    const built = await build();
    const again = await build();

    expect(built.read).toContain('function.ts');
    expect(built.code).toBe(await buildFromNothing());
    expect(again.read).toStrictEqual([]);
    expect(again.code).toBe(built.code);

    return said(built.code);
  }

  describe('is made again', () => {
    it('where one of its files has changed', async () => {
      const says = await changed(async () => {
        await written({ [`${RUNTIME}/src/how.ts`]: "export const how = 'twice';" });
      });

      expect(says).toBe(SAID.replaceAll('plainly', 'twice'));
    });

    it('where a file it read as data has changed', async () => {
      const says = await changed(async () => {
        await written({ [`${RUNTIME}/src/settings.json`]: '{"tone":"loud"}' });
      });

      expect(says).toBe(SAID.replace('calm', 'loud'));
    });

    it('where a package is installed nearer than the one it had', async () => {
      const says = await changed(async () => {
        const nearer = `${RUNTIME}/node_modules/words`;
        await written({
          [`${nearer}/package.json`]: '{"name":"words","type":"module","main":"./index.js"}',
          [`${nearer}/index.js`]: "export const word = 'good day';\n",
        });
      });

      expect(says).toBe(SAID.replace('hello', 'good day'));
    });

    it('where a file is now found before the one it had', async () => {
      const says = await changed(async () => {
        // Asked for as `./word`, which is a file of that name first, and only then `word.js`.
        await written({ 'node_modules/words/word': "export const word = 'good day';\n" });
      });

      expect(says).toBe(SAID.replace('hello', 'good day'));
    });

    it('where a package says something else of its files', async () => {
      const manifest = { name: 'words', type: 'module', main: './index.js', sideEffects: false };
      const index = "export { word } from './word';\nglobalThis.wordsRead = true;\n";
      await written({ 'node_modules/words/index.js': index });
      const before = await build();
      await changed(async () => {
        await written({ 'node_modules/words/package.json': JSON.stringify(manifest) });
      });
      const after = await build();

      expect(before.code).toContain('wordsRead');
      expect(after.code).not.toContain('wordsRead');
    });

    it('where a manifest is now nearer to a file than the one it had', async () => {
      const says = await changed(async () => {
        await written({ [`${RUNTIME}/src/package.json`]: '{"type":"module"}' });
      });

      expect(says).toBe(SAID);
    });

    it('where one of its files is now a link to the same file of another package', async () => {
      const mark = `${RUNTIME}/src/mark.ts`;
      const says = await changed(async () => {
        await written({
          'node_modules/other/src/mark.ts': PROJECT[mark],
          'node_modules/other/src/how.ts': "export const how = 'twice';",
        });
        await rm(path.join(project, mark));
        await symlink('../../other/src/mark.ts', path.join(project, mark));
      });

      expect(says).toBe(SAID.replaceAll('plainly', 'twice'));
    });

    it('where it is made for something else', async () => {
      await build();
      const built = await build({ workflowSdk: true });

      expect(built.read).toContain('function.ts');
      await expect(said(built.code)).resolves.toBe(SAID.replace('without', 'with'));
    });

    it('where what was kept of it cannot be read', async () => {
      const says = await changed(async () => {
        const kept = path.join(project, '.next/cache/upwind/files');
        const names = await readdir(kept);
        for (const name of names) {
          const text = await readFile(path.join(kept, name), 'utf8');
          await writeFile(path.join(kept, name), text.slice(0, text.length / 2));
        }
      });

      expect(says).toBe(SAID);
    });
  });

  it('is made in every build where a file of it is compiled as a tsconfig.json says', async () => {
    const host = path.join(project, 'cache/host.ts');
    const given = { cacheHostModule: host };
    await written({
      'cache/host.ts': [
        'class Host {',
        '  name: string;',
        '}',
        "export function createCacheHost() { return Object.hasOwn(new Host(), 'name'); }",
      ].join('\n'),
    });
    const first = await build(given);
    const lowered = { useDefineForClassFields: false };
    await written({ 'tsconfig.json': JSON.stringify({ compilerOptions: lowered }) });
    const second = await build(given);

    await expect(said(first.code)).resolves.toContain(' true ');
    await expect(said(second.code)).resolves.toContain(' false ');
  });

  it('is kept where a tsconfig.json says only where to look, which is looked into again', async () => {
    await written({
      [HOST]: "import { mark } from 'marks';\nexport function createCacheHost() { return mark; }\n",
      'one.mjs': "export const mark = 'one';\n",
      'two.mjs': "export const mark = 'two';\n",
      'tsconfig.json': marksIn('./one.mjs'),
    });
    await build();
    const second = await build();

    expect(second.read).toStrictEqual([]);
    await expect(said(second.code)).resolves.toContain(' one ');

    await written({ 'tsconfig.json': marksIn('./two.mjs') });
    const third = await build();

    await expect(said(third.code)).resolves.toContain(' two ');
  });

  describe('that has to have a reader of page bodies', () => {
    const given = { requireBundleBlobReader: true };
    const reader = 'export function createBundleBlobReader() { return undefined; }\n';

    it('is not made again where its cache host has one', async () => {
      await written({ [HOST]: `${PROJECT[HOST]}${reader}` });
      const first = await build(given);
      const second = await build(given);

      expect(second.read).toStrictEqual([]);
      expect(second.code).toBe(first.code);
    });

    it('is refused once its cache host has none', async () => {
      await written({ [HOST]: `${PROJECT[HOST]}${reader}` });
      await build(given);
      await written({ [HOST]: PROJECT[HOST] });

      await expect(build(given)).rejects.toThrow(/createBundleBlobReader/u);
    });
  });

  describe('that is made of the files of a project', () => {
    type Given = Pick<BundleOptions, 'input' | 'moduleTypes'> & { readonly plugins?: Plugin[] };

    /** What a bundle of `entry.js` comes to, and the files it was made of where it was made. */
    async function bundled(given: Given = {}, keeps = true) {
      const distDir = path.join(project, '.next');
      const options = {
        input: path.join(project, 'entry.js'),
        cwd: project,
        plugins: [],
        ...given,
      };
      const kept = keeps
        ? new KeptBundle<string>(buildCache(distDir, COMPILED_FILES), distDir, () => 'of a test')
        : undefined;
      read.length = 0;
      const recalled = await kept?.recall(options);
      if (recalled !== undefined) return { code: recalled, read: [...read] };
      await using bundle = await rolldown({
        ...options,
        plugins: [kept?.plugin, ...options.plugins],
      });
      const { output } = await bundle.generate({ format: 'cjs' });
      const [{ code }] = output;
      kept?.keep(code);
      return { code, read: [...read] };
    }

    it('is not made again', async () => {
      await written({ 'entry.js': "export { word } from 'words';\n" });
      const first = await bundled();
      const second = await bundled();

      expect(first.read).toStrictEqual(['entry.js', 'index.js', 'word.js']);
      expect(second.read).toStrictEqual([]);
      expect(second.code).toBe(first.code);
    });

    it.each<{
      where: string;
      before?: Readonly<Record<string, string>>;
      after: Readonly<Record<string, string>>;
      has: string;
    }>([
      {
        where: 'a manifest is now nearer to a file than the one it had',
        before: {
          'entry.js': "import './own/index.js';\nexport default 'only this';\n",
          'own/index.js': "globalThis.own = 'read as well';\n",
        },
        after: { 'own/package.json': '{"sideEffects":false}' },
        has: 'only this',
      },
      {
        where: 'a package has what it looked for in a directory of its own',
        before: {
          'entry.js': "export { more } from 'looks';\n",
          'node_modules/looks/package.json': '{"name":"looks","main":"index.js"}',
          'node_modules/looks/index.js':
            "try { exports.more = require('./more/word'); } catch {}\n",
          'node_modules/looks/more/README.md': '',
        },
        after: { 'node_modules/looks/more/word.js': "module.exports = 'found now';\n" },
        has: 'found now',
      },
      {
        where: 'a package has a directory with a module in it, which it asks for by its name',
        before: {
          'entry.js': "export { more } from 'looks';\n",
          'node_modules/looks/package.json': '{"name":"looks","main":"index.js"}',
          'node_modules/looks/index.js': "try { exports.more = require('./more'); } catch {}\n",
          'node_modules/looks/more/README.md': '',
        },
        after: { 'node_modules/looks/more/index.js': "module.exports = 'found now';\n" },
        has: 'found now',
      },
    ])('is made again where $where', async ({ before = {}, after, has }) => {
      await written(before);
      const first = await bundled();
      await written(after);
      const built = await bundled();
      const fromNothing = await bundled({}, false);

      expect(built.code).toContain(has);
      expect(built.code).not.toBe(first.code);
      expect(built.code).toBe(fromNothing.code);
    });

    it('is that of another checkout, whose path has a link in it as well', async () => {
      await written({ 'entry.js': "export { word } from 'words';\n" });
      const [here, elsewhere] = [project, path.join(root, 'elsewhere')];
      project = path.join(root, 'link');
      await symlink(here, project, 'junction');
      const first = await bundled();
      await cp(here, elsewhere, { recursive: true });
      project = path.join(root, 'another-link');
      await symlink(elsewhere, project, 'junction');
      const moved = await bundled();

      expect(first.read).toContain('entry.js');
      expect(moved).toStrictEqual({ ...first, read: [] });
    });

    it('is made again where the name of what it begins with is that of another file', async () => {
      const given = { input: 'entry' };
      await written({ 'entry.js': "export default 'this one';\n" });
      const first = await bundled(given);
      const second = await bundled(given);
      await written({ 'entry.ts': "export default 'another one';\n" });
      const built = await bundled(given);

      expect(second).toStrictEqual({ ...first, read: [] });
      expect(built.code).toContain('another one');
    });

    it('is made again where one of its files is now a link to the same elsewhere', async () => {
      const word = "import { how } from './how.js';\nexport const word = how;\n";
      await written({
        'entry.js': "export { word } from './own/word.js';\n",
        'own/word.js': word,
        'own/how.js': "export const how = 'plainly';\n",
        'other/word.js': word,
        'other/how.js': "export const how = 'twice';\n",
      });
      await bundled();
      await rm(path.join(project, 'own/word.js'));
      await symlink(path.join(project, 'other/word.js'), path.join(project, 'own/word.js'));
      const built = await bundled();

      expect(built.code).toContain('twice');
    });

    it.each(['one', 'two'])(
      'is made again where another package is beside one of two, for them to ask for ($0)',
      async (moved) => {
        await written({
          'entry.js': [
            "exports.one = require('./node_modules/.pnpm/one/node_modules/one');",
            "exports.two = require('./node_modules/.pnpm/two/node_modules/two');",
          ].join('\n'),
          'node_modules/.pnpm/words@2/package.json': '{"name":"words","main":"index.js"}',
          'node_modules/.pnpm/words@2/index.js': "exports.word = 'good day';\n",
        });
        await linked('one', 'node_modules/words');
        await linked('two', 'node_modules/words');
        await bundled();
        await linked(moved, 'node_modules/.pnpm/words@2');
        const built = await bundled();

        expect(built.code).toContain('good day');
      },
    );

    it.each(['one.js', 'two.js'])(
      'is made again where a file of the build is answered otherwise than another ($0)',
      async (asker) => {
        const byAsker = answering(/^words$/u, async (ask, source, importer) => {
          const own = path.join(project, 'answer.txt');
          return ask(path.basename(importer) === asker ? readFileSync(own, 'utf8') : source);
        });
        await written({
          'entry.js': "require('./.next/server/one.js');\nrequire('./.next/server/two.js');\n",
          '.next/server/one.js': "globalThis.one = require('words');\n",
          '.next/server/two.js': "globalThis.two = require('words');\n",
          'node_modules/terms/package.json': '{"name":"terms","main":"index.js"}',
          'node_modules/terms/index.js': "exports.word = 'good day';\n",
          'answer.txt': 'words',
        });
        await bundled({ plugins: [byAsker] });
        await written({ 'answer.txt': 'terms' });
        const built = await bundled({ plugins: [byAsker] });

        expect(built.code).toContain('good day');
      },
    );

    it('is made in every build where a plugin answers for a file that is there', async () => {
      const instead = answering(/^\.\/own\.js$/u, async (ask) =>
        ask(readFileSync(path.join(project, 'answer.txt'), 'utf8')),
      );
      await written({
        'entry.js': "export { word } from './own.js';\n",
        'own.js': "export const word = 'never read';\n",
        'other.js': "export const word = 'good day';\n",
        'answer.txt': 'words',
      });
      await bundled({ plugins: [instead] });
      await written({ 'answer.txt': './other.js' });
      const built = await bundled({ plugins: [instead] });

      expect(built.code).toContain('good day');
    });

    it('is made in every build where it holds a file that is not read as text', async () => {
      const given = { moduleTypes: { '.bin': 'binary' } } as const;
      await written({
        'entry.js': "export { default } from 'words/data.bin';\n",
        'node_modules/words/data.bin': 'one',
      });
      const first = await bundled(given);
      await written({ 'node_modules/words/data.bin': 'two' });
      const built = await bundled(given);

      expect(built.code).not.toBe(first.code);
      expect(built.code).toBe((await bundled(given, false)).code);
    });

    it('is made again where a package was installed as it was made', async () => {
      // Before `word.js`, which has been read by then, for whoever asks for `./word`.
      const installed = meanwhile(async () =>
        written({ 'node_modules/words/word': "export const word = 'good day';\n" }),
      );
      await written({ 'entry.js': "export { word } from 'words';\n" });
      const first = await bundled({ plugins: [installed] });
      const second = await bundled();

      expect(first.code).toContain('hello');
      expect(second.code).toContain('good day');
    });

    it('is made again where a manifest was written as it was made, and has its old time', async () => {
      const manifest = 'node_modules/words/package.json';
      await written({
        'entry.js': "import 'words';\nexport const word = globalThis.word;\n",
        'node_modules/words/index.js': "globalThis.word = 'hello';\n",
      });
      const { atime, mtime } = await stat(path.join(project, manifest));
      const patched = meanwhile(async () => {
        const text = '{"name":"words","type":"module","main":"./index.js","sideEffects":false}';
        await written({ [manifest]: text });
        await utimes(path.join(project, manifest), atime, mtime);
      });
      const first = await bundled({ plugins: [patched] });
      const second = await bundled();

      expect(first.code).toContain('hello');
      expect(second.code).not.toContain('hello');
    });

    it('is made in every build where a package may not be listed', async () => {
      await written({ 'entry.js': "export { word } from 'words';\n" });
      const first = await bundled();
      unlisted.add(path.join(project, 'node_modules/words'));
      const second = await bundled();
      const third = await bundled();

      expect(second.read).toContain('word.js');
      expect(third.read).toContain('word.js');
      expect(third.code).toBe(first.code);
    });

    it('is not made again where another project was given the same files as it was made', async () => {
      // As pnpm installs a package: every project has a link to the one copy in its store.
      const installed = meanwhile(async () => {
        await mkdir(path.join(root, 'another'));
        const manifest = 'node_modules/words/package.json';
        await link(path.join(project, manifest), path.join(root, 'another/package.json'));
      });
      await written({ 'entry.js': "export { word } from 'words';\n" });
      const first = await bundled({ plugins: [installed] });
      const second = await bundled();

      expect(second.read).toStrictEqual([]);
      expect(second.code).toBe(first.code);
    });

    describe('with a plugin that asks for modules itself, on its way to an answer', () => {
      /** `terms` is whatever `words` finds by that name, and `words` where it finds nothing. */
      const missing = answering(/^(?:terms|words)$/u, async (ask, source) => {
        const words = await ask('words');
        const own = words === null || source === 'words' ? null : await ask('terms', words.id);
        return own ?? words;
      });
      /** Refuses a name that no file may ask for, unless it is the plugin that asks. */
      const refusing = answering(/^(?:terms|not-for-a-file)$/u, async (ask, source) => {
        if (source === 'not-for-a-file') throw new Error('no file may ask for this');
        return (await ask('not-for-a-file')) ?? ask('words');
      });

      beforeEach(async () => {
        await written({ 'entry.js': "export { word } from 'terms';\n" });
      });

      it.each([
        { what: 'finds nothing', plugin: missing },
        { what: 'would refuse a file', plugin: refusing },
      ])('is not made again where that $what', async ({ plugin }) => {
        const first = await bundled({ plugins: [plugin] });
        const second = await bundled({ plugins: [plugin] });

        expect(first.read).toContain('word.js');
        expect(second.read).toStrictEqual([]);
        expect(second.code).toBe(first.code);
      });

      it('is made again once that finds something', async () => {
        await bundled({ plugins: [missing] });
        await written({
          'node_modules/terms/package.json': '{"name":"terms","main":"index.js"}',
          'node_modules/terms/index.js': "exports.word = 'good day';\n",
        });
        const second = await bundled({ plugins: [missing] });

        expect(second.code).toContain('good day');
      });
    });
  });
});
