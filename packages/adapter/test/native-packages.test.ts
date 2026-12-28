import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';

import type { Plugin } from 'rolldown';
import { describe, expect, it } from 'vitest';

import type { NativeAddonEntryTrace } from '../src/native-addons.ts';
import {
  certainFailures,
  nativeAddons,
  type NativePackage,
  nativeRefusal,
  nativeStandIns,
  type NativeUse,
  possibleFailures,
} from '../src/native-packages.ts';
import { type Files, projectWith } from './packages.ts';

const APPLICATION = '.next/server/app/route.js';
/** The bytes an ELF file begins with. Nothing here loads one: where it is says what it is. */
const ADDON = new Uint8Array([0x7f, 0x45, 0x4c, 0x46]);
const GYP_BUILD: Files = {
  'node_modules/node-gyp-build/index.js': `const load = (directory) => {
    throw new Error('No native build was found in ' + directory);
  };
  module.exports = load;`,
};

/** A package whose module `addon.js` is its addon. */
const BOUND: Files = {
  ...GYP_BUILD,
  'node_modules/package/package.json': '{"name":"package","type":"module","main":"index.js"}',
  'node_modules/package/addon.js': `import load from 'node-gyp-build';
  export const { hash } = load(import.meta.dirname);`,
  'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
};

/** Where `node-gyp` builds the addon of a package. */
function addonOf(name: string): string {
  return `node_modules/${name}/build/Release/a.node`;
}

/** What a route answers, or the error it fails with. */
function answerOf(route: unknown): unknown {
  try {
    return (route as { answer(): unknown }).answer();
  } catch (error) {
    return error;
  }
}

/**
 * What the build finds of addons in an application whose routes all have the files of `files`, and
 * what a route of it answers.
 */
async function nativeUseOf(
  files: Files,
  application: string,
  routes: readonly string[] = ['/route'],
): Promise<{ readonly use: NativeUse; readonly answer: unknown }> {
  const all = { ...files, [APPLICATION]: application };
  await using project = await projectWith(all);
  const assets = Object.fromEntries(
    Object.keys(all).map((name) => [name, path.join(project.root, name)]),
  );
  const traces: NativeAddonEntryTrace[] = routes.map((id) => ({ id, assets }));
  const addons = nativeAddons(traces, project.root);
  const { chunk, file } = await project.chunk(APPLICATION, [...addons.plugins, addons.reading()]);
  const use = addons.use();
  await appendFile(path.join(project.root, file), nativeStandIns(use, chunk.fileName));
  return { use, answer: answerOf(project.load(file)) };
}

/** What is said of the packages: which there are, who brings them, and whether they fail for certain. */
function said(packages: readonly NativePackage[]) {
  return packages.map(({ name, broughtBy, fails }) => ({ name, broughtBy, fails }));
}

describe('the packages that need a native addon', () => {
  it.each<[string, Files]>([
    [
      'names the file',
      {
        'node_modules/package/index.js': "module.exports = require('./build/Release/a.node');",
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'names the file without its extension',
      {
        'node_modules/package/index.js': "module.exports = require('./build/Release/a');",
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'was installed and never built',
      { 'node_modules/package/index.js': "module.exports = require('./build/Release/a.node');" },
    ],
    [
      'calls `bindings`, as it is first used',
      {
        'node_modules/package/index.js': `let addon;
        module.exports = class { constructor() { addon ||= require('bindings')('a.node'); } };`,
        'node_modules/package/build/Release/a.node': ADDON,
        'node_modules/bindings/index.js': 'module.exports = (name) => require(name);',
      },
    ],
    [
      'calls `node-gyp-build`',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'calls `node-gyp-build` from an ES module',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `import load from 'node-gyp-build';
        export const { hash } = load(import.meta.dirname);`,
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'asks `node-pre-gyp` where the file is',
      {
        'node_modules/package/index.js': `const { find } = require('@mapbox/node-pre-gyp');
        module.exports = require(find(require('path').join(__dirname, './package.json')));`,
        'node_modules/package/lib/binding/a.node': ADDON,
        'node_modules/@mapbox/node-pre-gyp/index.js': 'exports.find = (manifest) => manifest;',
      },
    ],
    [
      'has a loader napi-rs wrote, with a package for each platform',
      {
        'node_modules/package/index.js': `let binding = null;
        try { binding = require('./package.linux-x64-gnu.node'); } catch (e) { }
        try { binding ??= require('@package/a-linux-x64-gnu'); } catch (e) { }
        if (!binding) throw new Error('Failed to load native binding');
        module.exports = binding;`,
        'node_modules/@package/a-linux-x64-gnu/package.json':
          '{"name":"@package/a-linux-x64-gnu","main":"a.linux-x64-gnu.node"}',
        'node_modules/@package/a-linux-x64-gnu/a.linux-x64-gnu.node': ADDON,
      },
    ],
    [
      'has the names of another module of its own',
      {
        ...BOUND,
        'node_modules/package/index.js': "export { hash } from './addon.js';",
      },
    ],
    [
      'has an `import()` of one of its own that nothing catches',
      {
        ...BOUND,
        'node_modules/package/index.js':
          "export const hash = async () => (await import('./addon.js')).hash();",
      },
    ],
    [
      'returns an `import()` with others, which a `try` does not see fail either',
      {
        ...BOUND,
        'node_modules/package/index.js': `export function load(isNative) {
          try {
            return isNative ? Promise.all([import('./addon.js'), import('node:path')]) : undefined;
          } catch { return { hash: () => 1 }; }
        }`,
      },
    ],
    [
      'makes sure that what a `try` returns is a promise, and one of an `import()`',
      {
        ...BOUND,
        'node_modules/package/index.js': `export function load(fallback) {
          try { return Promise.resolve(import('./addon.js') ?? fallback); } catch { return fallback; }
        }`,
      },
    ],
    [
      'returns what TypeScript has written for an `import()` out of a `try`',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `exports.load = () => {
          try { return Promise.resolve().then(() => require('./addon')); }
          catch { return { hash: () => 1 }; }
        };`,
        'node_modules/package/addon.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'does not wait for an `import()` in a function whose failure it catches',
      {
        ...BOUND,
        'node_modules/package/index.js': `export const warm = () => (async () => {
          import('./addon.js');
        })().catch(() => undefined);`,
      },
    ],
    [
      'keeps the promise of an `import()` for the next time, and returns it', // @smithy/node-http-handler
      {
        ...BOUND,
        'node_modules/package/index.js': `let loading;
        export const load = () => (loading ??= import('./addon.js'));`,
      },
    ],
    [
      'starts an `import()`, and goes on to something else',
      {
        ...BOUND,
        'node_modules/package/index.js':
          "export const warm = (start) => (import('./addon.js'), start());",
      },
    ],
    [
      'loads each of its addons in a list, and goes on with those that have something',
      {
        'node_modules/package/index.js': `const names = ['Release', 'Debug'];
        module.exports = names.map((each) => require('./build/' + each + '/a.node')).filter(Boolean);`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'returns an `import()` out of a `try` in a function it calls at once',
      {
        ...BOUND,
        'node_modules/package/index.js': `export const load = () => (() => {
          try { return import('./addon.js'); } catch { return { hash: () => 1 }; }
        })();`,
      },
    ],
    [
      'says more of the failure of an `import()` than its addon did',
      {
        'node_modules/package/index.js': `export const load = (file) => import(file)
          .catch((cause) => { throw new Error('Has no addon', { cause }); });`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'says more of the failure of an `import()`, by a promise that rejects', // jspdf
      {
        ...BOUND,
        'node_modules/package/index.js': `export const load = () => import('./addon.js')
          .catch((cause) => Promise.reject(new Error('Has no addon', { cause })))
          .catch(function (error) { return Promise.reject(error); });`,
      },
    ],
    [
      'keeps the loader in a `try` that is over when it is called',
      {
        'node_modules/package/index.js': `let load;
        try { load = require; } catch { load = () => 1; }
        exports.open = (file) => load(file);`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'hands an `import()` out of a `try`, which does not see it fail',
      {
        ...BOUND,
        'node_modules/package/index.js': `export function load() {
          try { return import('./addon.js'); } catch { return { hash: () => 1 }; }
        }`,
      },
    ],
    [
      'tries two builds of its addon, and throws what the second one failed with', // kerberos
      {
        'node_modules/package/index.js': `function load() {
          try { return require('./build/Release/a.node'); } catch {
            try { return require('./build/Debug/a.node'); } catch (error) { throw error; }
          }
        }
        module.exports = load();`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'finds its addon by the platform, and says more of its failure than the addon did',
      {
        'node_modules/package/index.js': `const load = (name) => {
          try { return require(name); } catch (error) {
            if (process.platform === 'win32') throw new Error('Install its runtime');
            else if (error.code === 'ERR_DLOPEN_FAILED') throw error;
            throw new Error('Cannot find ' + name, { cause: error });
          }
        };
        module.exports = load('./a.' + process.platform + '.node');`,
        'node_modules/package/a.linux.node': ADDON,
      },
    ],
    [
      'says what it tried before it throws its addon’s failure on',
      {
        'node_modules/package/index.js': `const tried = ['Release', 'Debug'];
        try { module.exports = require('./build/Release/a.node'); }
        catch (error) {
          for (const each of tried) { if (each === 'Debug') continue; error.message += each; }
          switch (error.code) { case 'ERR_DLOPEN_FAILED': error.message += '!'; break; }
          throw error;
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'cleans up whether its addon has loaded or not',
      {
        'node_modules/package/index.js': `const opened = [1, 2];
        try { module.exports = require('./build/Release/a.node'); }
        finally {
          switch (opened.length) { case 2: opened.pop(); break; default: }
          files: for (const each of opened) { for (;;) { if (each) continue files; break; } }
          opened.forEach((each) => { return each; });
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'asks `node-pre-gyp` where the file is, and returns at its top level',
      {
        'node_modules/package/index.js': `const { find } = require('@mapbox/node-pre-gyp');
        module.exports = require(find(__dirname + '/package.json'));
        if (module.exports) return;
        module.exports = 1;`,
        'node_modules/package/lib/binding/a.node': ADDON,
        'node_modules/@mapbox/node-pre-gyp/index.js': 'exports.find = (manifest) => manifest;',
      },
    ],
  ])('finds one that %s', async (_title, files) => {
    const { use } = await nativeUseOf(files, "exports.answer = () => require('package');");

    expect(said(use.packages)).toStrictEqual([
      { name: 'package', broughtBy: undefined, fails: true },
    ]);
    expect(certainFailures(use)).toMatchObject([{ name: 'package', entries: ['/route'] }]);
  });

  /** sharp's: a file of its own that fails says so to the next, and the last of them to the application. */
  it('finds one that tries an addon for each platform, and tells of it alone', async () => {
    const { use } = await nativeUseOf(
      {
        'node_modules/package/package.json':
          '{"name":"package","optionalDependencies":{"@package/linux-x64":"1.0.0"}}',
        'node_modules/package/index.js': `const paths = ['../src/build/a.node', '@package/linux-x64/a.node'];
        let addon;
        const errors = [];
        for (const path of paths) {
          try { addon = require(path); break; } catch (error) { errors.push(error); }
        }
        if (!addon) throw new Error(errors.map((error) => error.message).join());
        module.exports = addon;`,
        'node_modules/@package/linux-x64/package.json': '{"name":"@package/linux-x64"}',
        'node_modules/@package/linux-x64/a.node': ADDON,
      },
      "exports.answer = () => require('package');",
    );

    expect(certainFailures(use)).toStrictEqual([]);
    expect(said(possibleFailures(use))).toStrictEqual([
      { name: 'package', broughtBy: undefined, fails: false },
    ]);
  });

  it.each<[string, Files]>([
    [
      'has JavaScript for where its addon does not load',
      {
        'node_modules/package/index.js': `try { module.exports = require('./build/Release/a.node'); }
        catch { module.exports = require('./fallback.js'); }`,
        'node_modules/package/fallback.js': 'module.exports = 1;',
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'throws its addon’s failure in some cases only',
      {
        'node_modules/package/index.js': `try { module.exports = require('./build/Release/a.node'); }
        catch (error) {
          if (error.code !== 'ERR_DLOPEN_FAILED') throw error;
          module.exports = 1;
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'has something else for it, but where it is told not to',
      {
        'node_modules/package/index.js': `function load(isOptional) {
          try { return require('./build/Release/a.node'); }
          catch (error) { if (isOptional) return 1; throw error; }
        }
        module.exports = load(true);`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'throws an error of its own, and catches that one',
      {
        'node_modules/package/index.js': `try {
          try { module.exports = require('./build/Release/a.node'); }
          catch (cause) { throw new Error('Has no addon', { cause }); }
        } catch (error) { module.exports = error.message; }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'throws its addon’s failure on, to a `finally` that returns something else',
      {
        'node_modules/package/index.js': `function load() {
          try { return require('./build/Release/a.node'); }
          catch (error) { throw error; }
          finally { return 1; }
        }
        module.exports = load();`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'tries a second build of its addon, and has a `finally` that returns whatever came of both',
      {
        'node_modules/package/index.js': `function load() {
          let addon = () => 1;
          try { addon = require('./build/Release/a.node'); }
          catch { addon = require('./build/Debug/a.node'); }
          finally { return addon; }
        }
        module.exports = load();`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'goes on with the next of its addons, and throws the failure of the last one alone',
      {
        'node_modules/package/index.js': `for (const isLast of [false]) {
          try { module.exports = require('./build/Release/a.node'); }
          catch (error) { if (!isLast) continue; throw error; }
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'leaves a loop by its `finally`, whatever came of its addon',
      {
        'node_modules/package/index.js': `tries: for (;;) {
          try { module.exports = require('./build/Release/a.node'); }
          finally { for (;;) break tries; }
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'returns at its top level once its addon has loaded',
      {
        'node_modules/package/index.js': `try { module.exports = require('./build/Release/a.node'); return; }
        catch { module.exports = 1; }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'catches the failure of a module of its own',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `try { module.exports = require('./addon'); }
        catch (error) { module.exports = 1; }`,
        'node_modules/package/addon.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'loads a faster package where there is one',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `let mask = () => 1;
        try { mask = require('faster').mask; } catch (error) { }
        exports.mask = mask;`,
        'node_modules/faster/index.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/faster/prebuilds/linux-x64/faster.node': ADDON,
      },
    ],
    [
      'loads one behind a condition the build decides',
      {
        'node_modules/package/index.js': `if (false) exports.addon = require('./build/Release/a.node');
        exports.hash = () => 1;`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'awaits an `import()` where its failure is caught',
      {
        ...BOUND,
        'node_modules/package/index.js': `export async function hash() {
          try { return (await import('./addon.js')).hash(); } catch { return 1; }
        }`,
      },
    ],
    [
      'awaits an `import()` of each file its addon may be in',
      {
        'node_modules/package/index.js': `export async function load(files) {
          for (const file of files) {
            try { return await import(file); } catch (error) { console.log(error); }
          }
          return { hash: () => 1 };
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'awaits an `import()` with others, where the failure of any of them is caught',
      {
        ...BOUND,
        'node_modules/package/index.js': `export async function load(isNative) {
          try {
            const [addon] = await Promise.all([import('./addon.js'), import('node:path')]);
            return isNative ? addon : await (isNative ? import('./addon.js') : undefined);
          } catch { return { hash: () => 1 }; }
        }`,
      },
    ],
    [
      'returns an `import()` out of a function that is called and awaited in a `try`',
      {
        ...BOUND,
        'node_modules/package/index.js': `export async function load() {
          try { return await (() => { return import('./addon.js'); })(); }
          catch { return { hash: () => 1 }; }
        }`,
      },
    ],
    [
      'gives a handler to what it has put an `import()` in',
      {
        ...BOUND,
        'node_modules/package/index.js': `export function load() {
          try { return Promise.all([import('./addon.js')]).catch(() => [{ hash: () => 1 }]); }
          catch { return []; }
        }`,
      },
    ],
    [
      'keeps the promise of an `import()`, and awaits it where its failure is caught',
      {
        ...BOUND,
        'node_modules/package/index.js': `export async function hash() {
          const loading = Promise.resolve(import('./addon.js'));
          try { return (await loading).hash(); } catch { return 1; }
        }`,
      },
    ],
    [
      'keeps the promise of an `import()` for the next time, and awaits it in a `try`',
      {
        ...BOUND,
        'node_modules/package/index.js': `let loading;
        export async function hash() {
          loading ??= import('./addon.js');
          try { return (await loading).hash(); } catch { return 1; }
        }`,
      },
    ],
    [
      'makes a promise that rejects with its addon’s failure, and gives that a handler',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `exports.load = () => (() => {
          try { return Promise.resolve(require('./addon')); }
          catch (error) { return Promise.reject(error); }
        })().catch(() => ({ hash: () => 1 }));`,
        'node_modules/package/addon.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'makes a promise of a function that loads its addon, and gives that a handler',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `const { promisify } = require('node:util');
        exports.load = () => promisify((done) => { done(null, require('./addon')); })()
          .catch(() => ({ hash: () => 1 }));`,
        'node_modules/package/addon.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'gives a handler to each `import()` in a list',
      {
        ...BOUND,
        'node_modules/package/index.js': `const optional = (each) => each.catch(() => undefined);
        export const load = () => Promise.all(
          [import('./addon.js'), import('node:path')].map((each) => optional(each)),
        );`,
      },
    ],
    [
      'waits for an `import()` to end, however it does',
      {
        ...BOUND,
        'node_modules/package/index.js': `export async function hash() {
          const [{ value }] = await Promise.allSettled([import('./addon.js')]);
          return value === undefined ? 1 : value.hash();
        }`,
      },
    ],
    [
      'gives a handler to the function that awaits its `import()`, called at once',
      {
        ...BOUND,
        'node_modules/package/index.js': `export const loaded = (async () => {
          return await import('./addon.js');
        })().catch(() => ({ hash: () => 1 }));`,
      },
    ],
    [
      'catches the failure of an `import()` that TypeScript has written for CommonJS',
      {
        ...GYP_BUILD,
        'node_modules/package/index.js': `exports.load = async () => {
          try { return await Promise.resolve().then(() => require('./addon')); }
          catch { return { hash: () => 1 }; }
        };`,
        'node_modules/package/addon.js': "module.exports = require('node-gyp-build')(__dirname);",
        'node_modules/package/prebuilds/linux-x64/package.node': ADDON,
      },
    ],
    [
      'catches the failure of each file its addon may be in, tried at once',
      {
        'node_modules/package/index.js': `export async function load(files) {
          try { return await Promise.all(files.map((file) => import(file))); }
          catch { return [{ hash: () => 1 }]; }
        }`,
        'node_modules/package/build/Release/a.node': ADDON,
      },
    ],
    [
      'gives an `import()` a second handler, for what the first one throws',
      {
        ...BOUND,
        'node_modules/package/index.js': `export const load = () => import('./addon.js')
          .catch((cause) => { throw new Error('Has no addon', { cause }); })
          .catch((error) => ({ hash: () => error.message }));`,
      },
    ],
    [
      'returns an `import()`, but for a `finally` that returns something else',
      {
        ...BOUND,
        'node_modules/package/index.js': `export function load() {
          try { return import('./addon.js'); } finally { return { hash: () => 1 }; }
        }`,
      },
    ],
    [
      'gives an `import()` what takes its failure',
      {
        ...BOUND,
        'node_modules/package/index.js': `const fallback = () => ({ hash: () => 1 });
        export const hash = async () => (await import('./addon.js').catch(fallback)).hash();`,
      },
    ],
  ])('says nothing of a package that %s', async (_title, files) => {
    const { use } = await nativeUseOf(files, "exports.answer = () => require('package');");

    expect(use.packages).toStrictEqual([]);
  });

  it('says of one that another package loads which package it is, and does not stop for it', async () => {
    const { use } = await nativeUseOf(
      {
        'node_modules/toolkit/index.js': "exports.hash = () => require('package');",
        'node_modules/package/index.js': "module.exports = require('./build/Release/a.node');",
        'node_modules/package/build/Release/a.node': ADDON,
      },
      "exports.answer = () => require('toolkit').hash;",
    );

    expect(certainFailures(use)).toStrictEqual([]);
    expect(said(possibleFailures(use))).toStrictEqual([
      { name: 'package', broughtBy: ['toolkit'], fails: true },
    ]);
  });

  it('knows the application’s own addon by its file', async () => {
    const { use } = await nativeUseOf(
      { 'native/addon.node': ADDON },
      "exports.answer = () => require('../../../native/addon.node');",
    );

    expect(said(certainFailures(use))).toStrictEqual([
      { name: 'the native addon addon.node', broughtBy: undefined, fails: true },
    ]);
  });

  it('calls an addon nobody can tell the file of by what loads it', async () => {
    const { use } = await nativeUseOf(
      { 'native/addon.node': ADDON },
      "exports.answer = (name) => process.dlopen({ exports: {} }, '/native/' + name + '.node');",
    );

    expect(said(certainFailures(use))).toStrictEqual([
      { name: 'an addon route.js loads', broughtBy: undefined, fails: true },
    ]);
  });
});

describe('what a load of an addon fails with', () => {
  it.each<[string, string, Files, string]>([
    [
      'its package, and what to use instead',
      "exports.answer = () => require('better-sqlite3');",
      {
        'node_modules/better-sqlite3/index.js':
          "module.exports = require('./build/Release/better_sqlite3.node');",
        'node_modules/better-sqlite3/build/Release/better_sqlite3.node': ADDON,
      },
      "Workers cannot load better-sqlite3's native addon, better_sqlite3.node. D1 is SQLite on Workers",
    ],
    [
      'the same of one that was never built',
      "exports.answer = () => require('better-sqlite3');",
      {
        'node_modules/better-sqlite3/index.js':
          "module.exports = require('./build/Release/better_sqlite3.node');",
      },
      "Workers cannot load better-sqlite3's native addon, better_sqlite3.node. D1 is SQLite on Workers",
    ],
    [
      'the package alone, where the file is found as it runs',
      "exports.answer = () => require('package');",
      {
        'node_modules/package/index.js':
          "module.exports = process.dlopen(module, require('os').platform() + '.node');",
        'node_modules/package/linux.node': ADDON,
      },
      "Workers cannot load package's native addon",
    ],
    [
      'the file, of the application’s own',
      "exports.answer = () => require('../../../native/addon.node');",
      { 'native/addon.node': ADDON },
      'Workers cannot load the native addon addon.node',
    ],
  ])('says %s', async (_title, application, files, message) => {
    const { answer } = await nativeUseOf(files, application);

    expect(answer).toBeInstanceOf(Error);
    expect(answer).toMatchObject({ code: 'ERR_DLOPEN_FAILED', message });
  });

  it('is caught by a package that has something else', async () => {
    const { answer } = await nativeUseOf(
      {
        'node_modules/package/index.js': `let hash;
        try { hash = require('./build/Release/hash.node'); } catch { hash = () => 'JavaScript'; }
        module.exports = hash;`,
        'node_modules/package/build/Release/hash.node': ADDON,
      },
      "exports.answer = () => require('package')();",
    );

    expect(answer).toBe('JavaScript');
  });
});

describe('a build with native addons', () => {
  it('comes out the same, whichever of them is read first', async () => {
    const names = ['one', 'other'];
    const files: Files = {
      'node_modules/one/index.js': "module.exports = require('./build/Release/a.node');",
      'node_modules/other/index.js': "module.exports = require('./build/Release/a.node');",
      [addonOf('one')]: ADDON,
      [addonOf('other')]: ADDON,
      [APPLICATION]: "exports.answer = () => [require('one'), require('other')];",
    };
    await using project = await projectWith(files);
    const assets = Object.fromEntries(
      names.map((name) => [addonOf(name), path.join(project.root, addonOf(name))]),
    );
    const written: string[] = [];
    for (const last of names) {
      const waiting: Plugin = {
        name: 'waiting',
        async load(id) {
          await setTimeout(id.includes(`/${last}/`) ? 20 : 0);
          return null;
        },
      };
      const { plugins } = nativeAddons([{ id: '/route', assets }], project.root);
      const { chunk } = await project.chunk(APPLICATION, [waiting, ...plugins]);
      written.push(chunk.code);
    }

    expect(written[0]).toContain('node_modules/one/index.js#1');
    expect(written[0]).toContain('node_modules/other/index.js#1');
    expect(written[1]).toBe(written[0]);
  });
});

describe('the routes a native addon would fail', () => {
  const BCRYPT: Files = {
    'node_modules/bcrypt/index.js': "module.exports = require('./build/Release/bcrypt.node');",
    'node_modules/bcrypt/build/Release/bcrypt.node': ADDON,
  };
  const ROUTE = "exports.answer = () => require('bcrypt');";
  const ROUTES = ['/account', '/blog/[slug]', '/sign-in', '/sign-up', '/teams'];

  it('are every one that has it', async () => {
    const { use } = await nativeUseOf(BCRYPT, ROUTE, ROUTES);

    expect(certainFailures(use)).toMatchObject([{ name: 'bcrypt', entries: ROUTES }]);
    expect(possibleFailures(use)).toStrictEqual([]);
    expect(nativeRefusal('app', certainFailures(use))).toBe(
      [
        '@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:',
        '  - bcrypt (/account, /blog/[slug], /sign-in and 2 more): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes',
        'A Node.js server runs them: `upwind build --target=node` builds for one.',
      ].join('\n'),
    );
  });

  it('are none whose pages were all made as the application was built', async () => {
    const { use } = await nativeUseOf(BCRYPT, ROUTE, ['/', '/about']);
    const prerendered = { whole: new Set(['/', '/about']), open: new Set<string>() };

    expect(certainFailures(use, prerendered)).toStrictEqual([]);
    expect(possibleFailures(use, prerendered)).toStrictEqual([]);
  });

  it('may be one that makes a page nobody asked for before', async () => {
    const { use } = await nativeUseOf(BCRYPT, ROUTE, ['/', '/blog/[slug]']);
    const prerendered = { whole: new Set(['/']), open: new Set(['/blog/[slug]']) };

    expect(certainFailures(use, prerendered)).toStrictEqual([]);
    expect(possibleFailures(use, prerendered)).toMatchObject([
      { name: 'bcrypt', entries: ['/blog/[slug]'] },
    ]);
  });

  it('are only the others, where some were', async () => {
    const { use } = await nativeUseOf(BCRYPT, ROUTE, ['/', '/sign-in']);
    const prerendered = { whole: new Set(['/']), open: new Set<string>() };

    expect(certainFailures(use, prerendered)).toMatchObject([
      { name: 'bcrypt', entries: ['/sign-in'] },
    ]);
  });
});
