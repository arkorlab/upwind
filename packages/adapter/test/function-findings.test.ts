import { describe, expect, it } from 'vitest';

import {
  auditFunction,
  type BundleDependencies,
  type FunctionDependencies,
} from '../src/dependencies.ts';

const NOTHING: BundleDependencies = {
  buildOutput: [],
  packages: {},
  other: [],
  externals: [],
  stubs: [],
  patches: [],
  wasmModules: [],
  dynamicRequires: [],
};

/** The record of a Function whose code is one bundle, of which `found` is known. */
function recordOf(
  found: Partial<BundleDependencies>,
  others: Partial<Pick<FunctionDependencies, 'edge' | 'linked'>> = {},
): FunctionDependencies {
  return { ...NOTHING, ...found, ...others, modules: [], size: { bytes: 0, gzipBytes: 0 } };
}

const TOOLKIT = { toolkit: { files: 1, bytes: 1 } };
const LOAD = 'toolkit/lib/plugins.js:7: require(name)';
const BY_NAME = 'modules loaded by a name worked out at run time';

describe('what a package has that Workers do not run', () => {
  it.each<[string, Partial<BundleDependencies>, string]>([
    [
      'a module of Node.js’s that is not known to work',
      { externals: ['node:repl'], importedBy: { 'node:repl': ['toolkit/lib/plugins.js'] } },
      'node:repl',
    ],
    [
      'one it names without its scheme',
      { externals: ['repl'], importedBy: { repl: ['toolkit/lib/plugins.js'] } },
      'node:repl',
    ],
    ['a load by a name it works out', { dynamicRequires: [LOAD] }, BY_NAME],
  ])('is told of: %s', (_title, found, what) => {
    const record = recordOf({ packages: TOOLKIT, ...found });

    expect(auditFunction('app', { app: '' }, record)).toStrictEqual([
      { package: 'toolkit', what, at: [expect.stringContaining('toolkit/lib/plugins.js')] },
    ]);
  });

  it('is told of the application’s own code too, by its file', () => {
    const at = ['.next/server/chunks/route.js:1: require(name)'];

    expect(auditFunction('app', { app: '' }, recordOf({ dynamicRequires: at }))).toStrictEqual([
      { what: BY_NAME, at },
    ]);
  });

  it('is told of once, with every place it is in', () => {
    const found = { packages: TOOLKIT, dynamicRequires: [LOAD] };
    const linked = { ...found, dynamicRequires: [LOAD, 'toolkit/lib/other.js:1: require(name)'] };
    const record = recordOf(found, { linked: { ...NOTHING, ...linked } });

    expect(auditFunction('app', { app: '', linked: '' }, record)).toStrictEqual([
      {
        package: 'toolkit',
        what: BY_NAME,
        at: [LOAD, 'toolkit/lib/other.js:1: require(name)'],
      },
    ]);
  });

  it.each<[string, Partial<BundleDependencies>]>([
    ['a load whose failure it catches', { dynamicRequires: [LOAD], guardedRequires: [LOAD] }],
    [
      'a package it does without, which nobody installed',
      { unresolved: ['faster'], importedBy: { faster: ['toolkit/lib/plugins.js'] } },
    ],
  ])('is not %s', (_title, found) => {
    const record = recordOf({ packages: TOOLKIT, ...found });

    expect(auditFunction('app', { app: '' }, record)).toStrictEqual([]);
  });
});

describe('what stops a build', () => {
  it.each<[string, Partial<BundleDependencies>]>([
    [
      'a module no Function has, asked for as it starts',
      {
        externals: ['node:sea'],
        atStart: ['node:sea'],
        importedBy: { 'node:sea': ['toolkit/index.js'] },
      },
    ],
    [
      'a package nobody installed, asked for as it starts',
      {
        unresolved: ['faster'],
        atStart: ['faster'],
        importedBy: { faster: ['toolkit/index.js'] },
      },
    ],
    [
      'a load in Next.js’s own code',
      { dynamicRequires: ['next/dist/server/next.js:1: require(name)'] },
    ],
    [
      'one in the runtime Turbopack writes',
      { dynamicRequires: ['.next/server/chunks/[turbopack]_runtime.js:1: require(name)'] },
    ],
    [
      'a module Next.js’s own code asks for',
      { externals: ['node:repl'], importedBy: { 'node:repl': ['next/dist/server/next.js'] } },
    ],
    ['a module nothing says who asks for', { externals: ['node:repl'] }],
  ])('is %s', (_title, found) => {
    const record = recordOf({ packages: TOOLKIT, ...found });

    expect(() => auditFunction('app', { app: '' }, record)).toThrow(
      'the app Function would not run',
    );
  });

  it('is the same where the build is not in `.next`', () => {
    const load = 'build/server/chunks/[turbopack]_runtime.js:1: require(name)';
    const record = recordOf({ dynamicRequires: [load] });

    expect(() => auditFunction('app', { app: '' }, record, 'build')).toThrow(load);
  });

  /** It is a module of its own there, which fails as it is imported and leaves the rest to run. */
  it('is not a module a package the runtime loads asks for', () => {
    const linked = {
      ...NOTHING,
      packages: TOOLKIT,
      externals: ['node:sea'],
      importedBy: { 'node:sea': ['toolkit/index.js'] },
    };

    expect(auditFunction('app', { app: '', linked: '' }, recordOf({}, { linked }))).toStrictEqual([
      { package: 'toolkit', what: 'node:sea', at: ['toolkit/index.js'] },
    ]);
  });
});
