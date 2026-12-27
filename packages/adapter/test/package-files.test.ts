import { truncate } from 'node:fs/promises';
import path from 'node:path';

import type { FunctionModule } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { buildPaths } from '../src/build-paths.ts';
import { packageFiles, packagesNamed, withRoom } from '../src/package-files.ts';
import type { CarriedWasm } from '../src/wasm.ts';
import { type Files, projectWith } from './packages.ts';

const MIB = 1_048_576;

/** A module of a Function that weighs `mib`. */
function moduleOf(name: string, mib: number): FunctionModule {
  return {
    name,
    type: 'data',
    blob: { sha256: name, byteLength: mib * MIB, contentType: 'application/octet-stream' },
  };
}

/** A WebAssembly module of `mib` that a Function carries, and what for. */
function compiled(name: string, read: Partial<CarriedWasm>, mib = 10): CarriedWasm {
  return { sha256: name, globals: [], module: { ...moduleOf(name, mib), type: 'wasm' }, ...read };
}

/** The files of the packages `code` names that go with it, of an application that traces them all. */
async function carriedOf(files: Files, code: string, links: Readonly<Record<string, string>> = {}) {
  await using project = await projectWith(files);
  await project.link(links);
  const { root } = project;
  const assets = Object.fromEntries(
    Object.keys(files).map((name) => [name, path.join(root, name)]),
  );
  const { files: carried, tooLarge } = packageFiles([{ assets }], packagesNamed(code), {
    projectDir: root,
    paths: buildPaths(root, path.join(root, '.next')),
  });
  return { names: carried.map(({ name }) => name), tooLarge };
}

describe('the packages a Function’s code has a path into', () => {
  it.each([
    ['one', 'path.join("/bundle/node_modules/tiktoken", "tiktoken_bg.wasm")', ['tiktoken']],
    ['one of a scope', 'read("/bundle/node_modules/@scope/fonts/a.ttf")', ['@scope/fonts']],
    [
      'one in a store',
      'read("/bundle/node_modules/.pnpm/jsdom@27.4.0/node_modules/jsdom/lib/a.css")',
      ['store:jsdom'],
    ],
    [
      'one in Bun’s store',
      'read("/bundle/node_modules/.bun/jsdom@27.4.0+a1b2/node_modules/jsdom/lib/a.css")',
      ['store:jsdom'],
    ],
    [
      'one an application names in parts',
      "path.join(process.cwd(), 'node_modules', 'kuromoji', 'dict')",
      ['kuromoji'],
    ],
    [
      'what Prisma generates, in a directory of its own',
      'read("/bundle/node_modules/.prisma/client/schema.prisma")',
      ['.prisma'],
    ],
    ['none where it names none', 'read("/bundle/data/words.json")', []],
  ])('are %s', (_title, code, names) => {
    expect([...packagesNamed(code)]).toStrictEqual(names);
  });
});

describe('the files that go with a package', () => {
  it('are what its code may read, of the packages named and of no other', async () => {
    const { names, tooLarge } = await carriedOf(
      {
        'node_modules/fonts/index.js': '',
        'node_modules/fonts/index.d.ts': '',
        'node_modules/fonts/index.js.map': '{}',
        'node_modules/fonts/package.json': '{}',
        'node_modules/fonts/README.zh-CN.md': '',
        'node_modules/fonts/LICENSE': '',
        'node_modules/fonts/history.json': '[]',
        'node_modules/fonts/files/sans.ttf': 'font',
        'node_modules/fonts/files/shape.wasm': 'module',
        'node_modules/fonts/bin/convert': new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1]),
        'node_modules/fonts/build/Release/fonts.node': 'addon',
        'node_modules/other/data.json': '{}',
        'node_modules/next/dist/next-devtools/icon.svg': '<svg/>',
        'data/words.json': '[]',
      },
      '"/bundle/node_modules/fonts"; "/bundle/node_modules/next/dist"',
    );

    expect(names).toStrictEqual([
      'node_modules/fonts/files/sans.ttf',
      'node_modules/fonts/files/shape.wasm',
      'node_modules/fonts/history.json',
      'node_modules/fonts/package.json',
    ]);
    expect(tooLarge).toStrictEqual([]);
  });

  const STORED = 'node_modules/.pnpm/words@1.0.0/node_modules/words';
  const LINKED = {
    files: { [`${STORED}/words.json`]: '[]' },
    links: { 'node_modules/words': STORED },
  };

  it.each([
    ['where its own code is', `"/bundle/${STORED}"`, [`${STORED}/words.json`]],
    [
      'where the application names it',
      "path.join(process.cwd(), 'node_modules/words/words.json')",
      ['node_modules/words/words.json'],
    ],
    [
      'in both places, where both read it',
      `"/bundle/${STORED}"; "/bundle/node_modules/words"`,
      [`${STORED}/words.json`, 'node_modules/words/words.json'],
    ],
  ])('are, of a package linked from a store, %s', async (_title, code, expected) => {
    const { names } = await carriedOf(LINKED.files, code, LINKED.links);

    expect(names).toStrictEqual(expected);
  });

  it('are none of a package with more than a Function takes', async () => {
    await using project = await projectWith({
      'node_modules/browser/chromium.br': '',
      'node_modules/browser/package.json': '{}',
      'node_modules/words/words.json': '[]',
    });
    const packages = path.join(project.root, 'node_modules');
    const assets = {
      'browser/chromium.br': path.join(packages, 'browser', 'chromium.br'),
      'browser/package.json': path.join(packages, 'browser', 'package.json'),
      'words/words.json': path.join(packages, 'words', 'words.json'),
    };
    await truncate(assets['browser/chromium.br'], 65 * MIB);
    const { files, tooLarge } = packageFiles([{ assets }], new Set(['browser', 'words']), {
      projectDir: project.root,
      paths: buildPaths(project.root, path.join(project.root, '.next')),
    });

    expect(files.map(({ name }) => name)).toStrictEqual(['node_modules/words/words.json']);
    expect(tooLarge).toStrictEqual([{ name: 'browser', bytes: 65 * MIB + 2 }]);
  });
});

describe('a Function without the room for all its packages read', () => {
  /** A file of a package, as a module and as what it was read from. */
  const CARRIED = [
    ['node_modules/small/a.json', 1],
    ['node_modules/large/a.json', 10],
    ['node_modules/large/b.json', 10],
    ['node_modules/medium/a.json', 15],
  ] as const;
  const files = CARRIED.map(([name]) => ({ name, filePath: `/project/${name}` }));

  it.each([
    ['nothing, where all of it fits', 0, []],
    ['the largest package, and no more than it has to', 45, ['large']],
    ['the next as well, where that is not enough', 55, ['large', 'medium']],
  ])('leaves out %s', (_title, code, expected) => {
    const own = [moduleOf('app.cjs', code), moduleOf('data/own.json', 1)];
    const modules = [...own, ...CARRIED.map(([name, mib]) => moduleOf(name, mib))];
    const { modules: kept, leftOut } = withRoom(modules, { packageFiles: files, wasm: [] });

    expect(leftOut.map(({ name }) => name)).toStrictEqual(expected);
    expect(kept).toStrictEqual(
      modules.filter(({ name }) =>
        expected.every((left) => !name.startsWith(`node_modules/${left}/`)),
      ),
    );
  });

  it('leaves out a package by what its WebAssembly weighs compiled as well', () => {
    const [engine, words] = ['node_modules/engine/engine.wasm', 'node_modules/words/words.dat'];
    const wasm = [compiled('engine', { files: [engine] }, 15)];
    const carried = [moduleOf(engine, 15), moduleOf(words, 20)];
    const modules = [moduleOf('app.cjs', 40), ...wasm.map(({ module }) => module), ...carried];
    const fitted = withRoom(modules, {
      packageFiles: [engine, words].map((name) => ({ name, filePath: `/project/${name}` })),
      wasm,
    });

    expect(fitted.leftOut).toStrictEqual([{ name: 'engine', bytes: 15 * MIB }]);
    expect(fitted.modules.map(({ name }) => name)).toStrictEqual(['app.cjs', words]);
  });

  it('leaves out the WebAssembly a package read, unless something else reads it', () => {
    const [file, other] = ['node_modules/engine/engine.wasm', 'node_modules/other/engine.wasm'];
    const wasm = [
      compiled('its own', { files: [file] }),
      compiled('in another package', { files: [file, other] }),
      compiled('by the code', { files: [file], globals: ['wasm_57e7'] }),
    ];
    const carried = [moduleOf(file, 20), moduleOf(other, 1)];
    const modules = [moduleOf('app.cjs', 20), ...wasm.map(({ module }) => module), ...carried];
    const fitted = withRoom(modules, {
      packageFiles: [file, other].map((name) => ({ name, filePath: `/project/${name}` })),
      wasm,
    });

    expect(fitted.leftOut).toStrictEqual([{ name: 'engine', bytes: 20 * MIB }]);
    expect(fitted.modules.map(({ name }) => name)).toStrictEqual([
      'app.cjs',
      'in another package',
      'by the code',
      other,
    ]);
    expect(fitted.wasm).toStrictEqual(wasm.slice(1));
  });
});
