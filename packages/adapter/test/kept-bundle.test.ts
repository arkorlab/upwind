import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { InputOptions } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bundleRuntimeModule, type RuntimeBundleInput } from '../src/runtime-bundle.ts';

/**
 * The runtime of a Function is bundled once, and again only where something it was made of is not
 * what it was. Whatever was kept, the module is the one that a build with nothing kept makes, which
 * is what the tests here compare it with.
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

describe('a runtime module that an earlier build made', () => {
  let root: string;
  let project: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-kept-bundle-'));
    root = await realpath(temporary);
    project = path.join(root, 'project');
    await written(PROJECT);
  });

  afterEach(async () => {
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
});
