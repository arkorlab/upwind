import path from 'node:path';

import { rolldown } from 'rolldown';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { functionWarnings, reportWarnings } from '../src/build-warnings.ts';
import type { DependencyWarning, FunctionDependencies } from '../src/dependencies.ts';
import { dynamicLoadsInChunk } from '../src/dynamic-loads.ts';
import type { NativePackage } from '../src/native-packages.ts';
import { type Project, projectWith } from './packages.ts';

const MIB = 1_048_576;
const BY_NAME = 'modules loaded by a name worked out at run time';
const CHUNK = '.next/server/chunks/_00kix5fl0x0a8._.js';
const NOTHING = {
  native: { packages: [], sites: new Map() },
  prerendered: undefined,
  tooLarge: [],
};

/** What the audit says of the loads in a chunk of the build made of `entry`, with its map beside it. */
async function auditedChunk(project: Project, entry: string): Promise<DependencyWarning[]> {
  await using bundle = await rolldown({
    input: path.join(project.root, entry),
    platform: 'node',
    logLevel: 'silent',
  });
  const { output } = await bundle.write({
    format: 'cjs',
    file: path.join(project.root, CHUNK),
    sourcemap: true,
    minify: { compress: true, mangle: false, codegen: { removeWhitespace: true } },
  });
  return dynamicLoadsInChunk(output[0]).map(({ text }) => {
    return {
      what: BY_NAME,
      at: [`${CHUNK}:1: ${text}`],
    };
  });
}

function native(name: string, more: Partial<NativePackage> = {}): NativePackage {
  return { name, root: `/project/node_modules/${name}`, entries: ['/route'], fails: true, ...more };
}

/** The record of a Function that goes on without `warnings`. */
function functionWith(warnings: readonly DependencyWarning[]): FunctionDependencies {
  return {
    buildOutput: [],
    packages: {},
    other: [],
    externals: [],
    stubs: [],
    patches: [],
    wasmModules: [],
    dynamicRequires: [],
    modules: [],
    size: { bytes: 0, gzipBytes: 0 },
    ...(warnings.length > 0 && { warnings }),
  };
}

describe('what a Function goes on without', () => {
  it('is said of the package a chunk’s code is from, and of its line there', async () => {
    await using project = await projectWith({
      'app/route.js': "import { plugin } from 'toolkit'; export const GET = () => plugin('a');",
      'node_modules/toolkit/index.js': `// Plugins, by their names.
      exports.plugin = (name) => require(name + '-plugin');`,
    });
    const audited = await auditedChunk(project, 'app/route.js');

    expect(functionWarnings({ ...NOTHING, projectDir: project.root, audited })).toStrictEqual([
      {
        package: 'toolkit',
        what: BY_NAME,
        at: [expect.stringMatching(/^toolkit\/index\.js:2: require\(name/u)],
      },
    ]);
  });

  it('is said of the application’s own file, where the code is its own', async () => {
    await using project = await projectWith({
      'lib/plugins.cjs': "module.exports = (name) => require(name + '-plugin');",
    });
    const audited = await auditedChunk(project, 'lib/plugins.cjs');

    expect(functionWarnings({ ...NOTHING, projectDir: project.root, audited })).toStrictEqual([
      { what: BY_NAME, at: [expect.stringMatching(/^lib\/plugins\.cjs:1: require\(name/u)] },
    ]);
  });

  it.each([
    { source: 'webpack://pdf.js/src/display/api.js', of: { package: 'pdf.js' } },
    { source: 'webpack://@acme/toolkit/./src/load.ts', of: { package: '@acme/toolkit' } },
    { source: 'webpack://_N_E/../../node_modules/toolkit/load.js', of: { package: 'toolkit' } },
    { source: 'webpack://_N_E/./app/route.ts', of: {} },
    { source: 'webpack:///./src/load.ts', of: {} },
  ])('is said by the name its map has for its source: $source', async ({ source, of }) => {
    await using project = await projectWith({
      [CHUNK]: 'exports.load=(name)=>import(name);',
      [`${CHUNK}.map`]: JSON.stringify({
        version: 3,
        sources: [source],
        names: [],
        mappings: 'AAAA',
      }),
    });
    const audited = [{ what: BY_NAME, at: [`${CHUNK}:1: import(name)`] }];
    const [warning] = functionWarnings({ ...NOTHING, projectDir: project.root, audited });

    expect(warning).toMatchObject({ ...of, what: BY_NAME });
    expect(warning?.at).toHaveLength(1);
    expect(Object.keys(warning ?? {})).toStrictEqual([...Object.keys(of), 'what', 'at']);
  });

  it('is said of the chunk where it has no map', async () => {
    await using project = await projectWith({ [CHUNK]: 'exports.load=(name)=>import(name);' });
    const audited = [{ what: BY_NAME, at: [`${CHUNK}:1: import(name)`] }];

    expect(functionWarnings({ ...NOTHING, projectDir: project.root, audited })).toStrictEqual(
      audited,
    );
  });

  it('is said once of a package that loads its addon by a name', () => {
    const packages = [native('sharp', { fails: false })];
    const audited = [
      { package: 'sharp', what: BY_NAME, at: ['sharp/lib/sharp.js:9: require(path)'] },
    ];

    expect(
      functionWarnings({
        ...NOTHING,
        projectDir: '/project',
        audited,
        native: { packages, sites: new Map() },
      }),
    ).toStrictEqual([
      {
        package: 'sharp',
        what: 'its native addon',
        entries: ['/route'],
        instead: '`next/image` resizes pictures without it',
      },
    ]);
  });

  it.each<[string, string[], string]>([
    ['one package', ['pdfjs-dist'], 'its native addon, which pdfjs-dist loads'],
    ['two', ['keyv', 'cacheable'], 'its native addon, which keyv and cacheable load'],
    ['what Prisma generates', ['.prisma'], 'its native addon'],
  ])('names what brings an addon: %s', (_title, broughtBy, what) => {
    const packages = [native('package', { broughtBy })];
    const [warning] = functionWarnings({
      ...NOTHING,
      projectDir: '/project',
      audited: [],
      native: { packages, sites: new Map() },
    });

    expect(warning).toStrictEqual({ package: 'package', what, entries: ['/route'] });
  });

  it('is not an addon only a page made as the application was built needs', () => {
    const said = functionWarnings({
      ...NOTHING,
      projectDir: '/project',
      audited: [],
      native: { packages: [native('sharp', { fails: false })], sites: new Map() },
      prerendered: { whole: new Set(['/route']), open: new Set() },
    });

    expect(said).toStrictEqual([]);
  });

  it('is the files of a package there is no room for', () => {
    const tooLarge = [{ name: 'wordnet-db', bytes: 34.4 * MIB }];

    expect(
      functionWarnings({ ...NOTHING, projectDir: '/project', audited: [], tooLarge }),
    ).toStrictEqual([
      {
        package: 'wordnet-db',
        what: 'the files it reads, 34 MiB: a Function has no room for them',
      },
    ]);
  });
});

describe('what a build prints of it', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is a line for each package, whichever Functions it is in, and where to read the rest', () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    const knex = { package: 'knex', what: BY_NAME, at: ['knex/lib/util.js:14: import(path)'] };
    const own = ['a', 'b', 'c', 'd'].map((name) => `lib/${name}.js:1: require(name)`);
    const sharp = {
      package: 'sharp',
      what: 'its native addon',
      entries: ['/a', '/b', '/c', '/d', '/e'],
      instead: '`next/image` resizes pictures without it',
    };
    reportWarnings(
      {
        app: functionWith([sharp, knex]),
        'app-1': functionWith([knex, { what: BY_NAME, at: own }]),
      },
      '.arkor/dependencies.json',
    );

    expect(warn.mock.calls).toStrictEqual([
      [
        [
          '@stayingupwind/adapter: Workers cannot run these parts of the packages this application uses. A route that needs one fails there, and nothing else does:',
          '  - sharp: its native addon (/a, /b, /c and 2 more). `next/image` resizes pictures without it',
          `  - knex: ${BY_NAME}`,
          `  - lib/a.js, lib/b.js, lib/c.js and 1 more: ${BY_NAME}`,
          '.arkor/dependencies.json says where each one is, under `warnings`.',
        ].join('\n'),
      ],
    ]);
  });

  it('is nothing where nothing is left out', () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    reportWarnings({ app: functionWith([]) }, '.arkor/dependencies.json');

    expect(warn).not.toHaveBeenCalled();
  });
});
