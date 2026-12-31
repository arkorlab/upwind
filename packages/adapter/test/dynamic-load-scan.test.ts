import { describe, expect, it } from 'vitest';

import { mayHoldDynamicLoad } from '../src/dynamic-load-scan.ts';
import { dynamicLoadsInModule, dynamicLoadsOf } from '../src/dynamic-loads.ts';

/**
 * Uses of the loader the record reports. Each has to reach the parse, however it is written:
 * a module the scan lets through unparsed is a load nobody was told about.
 */
const REPORTED: readonly (readonly [string, string])[] = [
  ['a computed name', 'module.exports = require(name);'],
  ['a name with something added', 'module.exports = require("./locale/" + name);'],
  ['a name added to', 'module.exports = require(prefix + "x");'],
  // eslint-disable-next-line no-template-curly-in-string -- the source under test is a template.
  ['a template with something to fill in', 'module.exports = require(`./${name}.js`);'],
  ['no name at all', 'module.exports = require();'],
  ['a name in parentheses with another', 'module.exports = require((0, name));'],
  ['the loader constructed', 'module.exports = new require("x");'],
  ['the loader kept', 'const load = require; module.exports = load("x");'],
  ['the loader passed on', 'module.exports = use(require);'],
  ['the loader spread', 'module.exports = use(...require);'],
  ['the loader in an object', 'module.exports = { require };'],
  ['the loader returned', 'module.exports = () => require;'],
  ['the resolver', 'module.exports = require.resolve("x");'],
  ['the resolver looked at', 'module.exports = typeof require.resolve;'],
  ['the loader called through call', 'module.exports = require.call(null, "x");'],
  ['the loader bound', 'module.exports = require.bind(null);'],
  ['a method named at run time', 'module.exports = require[method]("x");'],
  ['an optional method named at run time', 'module.exports = require?.[method]("x");'],
  ['a tagged template', 'module.exports = require`x`;'],
  ["a module object's loader", 'exports.load = () => module.require("x");'],
  ["a module object's loader, optionally", 'exports.load = () => module?.require("x");'],
  ["a module object's loader, on the next line", 'exports.load = () => module\n  .require("x");'],
  ["a module object's loader, after a comment", 'exports.load = () => module./* a */require("x");'],
  ["the main module's loader", 'exports.load = () => require.main.require("x");'],
  ["the main module's loader, by a string", 'exports.load = () => require["main"].require("x");'],
  ["the process's main module's loader", 'exports.load = () => process.mainModule.require("x");'],
  [
    'a method whose name only begins as a passive one',
    'module.exports = require.cache\u{E9}(name);',
  ],
  ['the same, spelled with an escape', String.raw`module.exports = require.cache\u00e9(name);`],
  ['a comment before the argument', 'module.exports = require(/* here */ name);'],
  ['a comment before the call', 'module.exports = require /* here */ (name);'],
  ['a line comment before the call', 'module.exports = require // here\n(name);'],
  ['a line comment before the loader', 'module.exports = new // here\nrequire("x");'],
  ['a block comment before the loader', 'module.exports = new /* here */ require("x");'],
  ['an import of a computed name', 'export const load = () => import(name);'],
  // eslint-disable-next-line no-template-curly-in-string -- the source under test is a template.
  ['an import of a template', 'export const load = () => import(`./${name}.js`);'],
  ['an import after a comment', 'export const load = () => import /* here */ (name);'],
  ['an import with a comment inside', 'export const load = () => import(/* here */ name);'],
  ['an import of a name added to', 'export const load = () => import("./a" + name);'],
  ['the loader after a name on the line before', 'const load = name\nrequire(name);'],
  ['the loader after a keyword', 'module.exports = function () { return require; };'],
  ['the loader as a default', 'module.exports = (load = require) => load;'],
  ['the loader in a condition', 'module.exports = flag ? require : other;'],
  ['the loader as the last value of a case', 'switch (load) { case first, require: use(); }'],
  ['the loader as a value under its own name', 'module.exports = { require: require };'],
  ['the loader counted up under typeof', 'module.exports = typeof require++;'],
  ['the loader counted down under typeof', 'module.exports = typeof require--;'],
  // Far enough that a look back of a fixed length would begin inside the word, and read `turn`.
  [
    'the loader far from what returns it',
    `module.exports = function () { return${' '.repeat(60)}require; };`,
  ],
  ['a deferred import of a computed name', 'export const load = () => import.defer(name);'],
  ['the loader spelled with an escape', String.raw`module.exports = \u0072equire(name);`],
];

/**
 * What a server mostly does with the loader, none of which the record reports. A module made
 * only of these is the one the scan exists to keep from being parsed.
 */
const NOT_REPORTED: readonly (readonly [string, string])[] = [
  ['a built-in required', 'const fs = require("node:fs"); module.exports = fs;'],
  ['a package required in single quotes', "module.exports = require('some-package');"],
  ['a name in a template', 'module.exports = require(`some-package`);'],
  ['a second argument', 'module.exports = require("some-package", extra);'],
  ['a name on the next line', 'module.exports = require(\n  "some-package"\n);'],
  ['a spaced call', 'module.exports = require ("some-package");'],
  ['a member read off what was required', 'module.exports = require("node:path").join;'],
  ['a call of what was required', 'module.exports = require("debug")("name");'],
  ['a look at the loader', 'module.exports = typeof require;'],
  ['a minified look', 'var a=typeof require<"u"&&require("node:fs");'],
  ['a guarded load', 'if (typeof require === "function") module.exports = require("x");'],
  ['the main module compared', 'module.exports = require.main === module;'],
  ['the cache read', 'module.exports = Object.keys(require.cache);'],
  [
    'webpack’s loader of chunks asked for',
    "module.exports = typeof require.ensure === 'function';",
  ],
  ['the extensions read', 'module.exports = require.extensions[".js"];'],
  ["the main module's file", 'module.exports = require.main.filename;'],
  ["another object's method", 'module.exports = loader.require(name);'],
  ["another object's method, optionally", 'module.exports = loader?.require(name);'],
  ["this object's method", 'exports.load = function () { return this.require(name); };'],
  ['a deeper method', 'module.exports = a.b.require(name);'],
  ['longer names', 'module.exports = __require(name) + requireModule(name) + prerequire(name);'],
  ['an import of one name', 'export const load = () => import("./chunk.js");'],
  ['an import chained', 'export const load = () => import("./chunk.js").then((m) => m.default);'],
  [
    'an import with attributes',
    'export const load = () => import("./a.json", { with: { type: "json" } });',
  ],
  ['a static import', 'import value from "./value.js"; export default value;'],
  ['the module meta', 'export const here = import.meta.url;'],
  ['longer import names', 'export const important = importScripts ?? imports;'],
  ['a key called require', 'module.exports = { require: true, other: 1 };'],
  ['a key taken apart', 'const { require: load } = loaders; module.exports = load;'],
  ['prose about requiring', 'throw new Error("line-height utilities require that a size be set");'],
  ['prose about the call', 'throw new Error("please require(name) first");'],
  [
    'an escape that spells no letter',
    'module.exports = require("node:fs").readFileSync + "\\u2028\\0";',
  ],
];

/**
 * Sources that hold no reported use either and are parsed all the same, because their text does
 * not show it. Each costs a parse, never a load that went unnoticed.
 */
const PARSED_ANYWAY: readonly (readonly [string, string])[] = [
  ['a message that opens with the loader', 'throw new Error("require(name) is not supported");'],
  ['a message about import', 'throw new Error("use import(name) instead");'],
  ['a second key called require', 'module.exports = { other: 1, require: (...names) => names };'],
  ['a label broken out of', 'function loop() { require: for (;;) break require; }'],
  ['a method called import', 'module.exports = loader.import(name);'],
  ['a passive property by a string', 'module.exports = require["cache"];'],
  ['a name with an escape in it', 'module.exports = require("some\\x2dpackage");'],
];

/**
 * A `require` a scope of the module binds itself, which is that scope's value and not the loader.
 * Rolldown leaves the name as it was written in an ES module chunk.
 */
const BOUND: readonly (readonly [string, string])[] = [
  ['a parameter', 'export function refuse(require, name) { return require(name).split(name); }'],
  ['an arrow parameter', 'export const refuse = (require) => use(require);'],
  ['a parameter with a default', 'export const of = (name, require = null) => require(name);'],
  [
    'a parameter taken apart',
    'export function Auth({ user, require = null, socket }) { socket(() => refuse(require, user)); }',
  ],
  [
    'a parameter taken apart by another key',
    'export const of = ({ a: [require] }) => use(require);',
  ],
  [
    'the rest of the parameters',
    'export function all(...require) { return require.concat(name); }',
  ],
  ['a variable', 'var require = other; module.exports = require;'],
  [
    'a variable declared after it is used, in a block',
    'export function load() { use(require); if (flag) { var require = other; } }',
  ],
  ['a constant', 'export function load() { const require = other; return require(name); }'],
  [
    'a constant a call gives its value',
    "const require = options.require.split(','); export const has = (name) => require.includes(name);",
  ],
  [
    'a variable given its value after its declaration',
    'let require; if (flag) require = other; export const load = (name) => require(name);',
  ],
  ['a constant taken apart', 'export function load() { const { require } = other; use(require); }'],
  [
    'the variable of a loop',
    'export const all = () => { for (const require of list) use(require); };',
  ],
  ['a variable of a switch', 'switch (name) { case 1: let require = other; use(require); }'],
  ['a function declared', 'export const load = () => { use(require); function require() {} };'],
  ["a function's own name", 'export const load = function require() { return require; };'],
  ['a class declared', 'export const make = () => { class require {} return new require(name); };'],
  ["a class's own name", 'export const made = class require { static of() { return require; } };'],
  [
    'the error of a catch',
    'export const load = () => { try { use(); } catch (require) { use(require); } };',
  ],
  [
    'a variable of a static block',
    'export class A { static { use(require); var require = other; } }',
  ],
  ['a default import', "import require from './own.js'; export const loaded = require(name);"],
  ['an import', "import { load as require } from './own.js'; export { require };"],
  ['the namespace of an import', "import * as require from './own.js'; use(require);"],
  ['its main module', 'export const load = (require) => require.main.require(name);'],
];

/** A `require` the module binds that is a loader it made, which the bundler does not follow. */
const MADE: readonly (readonly [string, string])[] = [
  [
    'by `createRequire`',
    "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); export const load = (name) => require(name);",
  ],
  [
    'by `createRequire` under another name',
    "import { createRequire as make } from 'node:module'; const require = make(import.meta.url); export const load = (name) => require(name);",
  ],
  [
    'where there is none',
    'const require = globalThis.require ?? createRequire(import.meta.url); export const load = (name) => require(name);',
  ],
  [
    'by a method of `node:module`',
    'const require = (0, nodeModule.createRequire)(file); export const load = (name) => require(name);',
  ],
  [
    'after its declaration',
    'let require; if (flag) require = createRequire(import.meta.url); export const load = (name) => require(name);',
  ],
  [
    'in a function, over the value it had',
    'let require = null; const start = () => { require = createRequire(file); }; export const load = (name) => require(name);',
  ],
  [
    'in a function whose parameter it stands over',
    'export function load(require) { { const require = createRequire(file); return require(name); } }',
  ],
  [
    'as the default of a parameter',
    'export const load = (name, require = createRequire(import.meta.url)) => require(name);',
  ],
];

/** The loader used where a `require` the module binds is out of reach, and what the record shows. */
const OUT_OF_REACH: readonly (readonly [string, string, string])[] = [
  [
    'beside the function whose parameter it is',
    'export const split = (require) => require(name); export const load = () => require(other);',
    'require(other)',
  ],
  [
    'in a default, which a variable of the body does not reach',
    'export function load(from = require(name)) { var require = other; return require(from); }',
    'require(name)',
  ],
  [
    'after the block that declares it',
    'export function load() { { let require = other; use(require(name)); } return require(other); }',
    'require(other)',
  ],
  [
    'after the loop that declares it',
    'export function load() { for (const require of list) use(require); return require(other); }',
    'require(other)',
  ],
  [
    'in what a switch compares its cases with, one of which declares it',
    'switch (require(other)) { case 1: let require = own; use(require(name)); }',
    'require(other)',
  ],
  [
    'around the function expression named for it',
    'export const load = [function require() { return require; }, require(other)];',
    'require(other)',
  ],
  [
    'as the key of what a parameter takes apart',
    'export const load = ({ [require(other)]: own }) => own;',
    'require(other)',
  ],
  [
    'as the value of a key of the same name',
    'export const load = (use) => use({ require: require(other) });',
    'require(other)',
  ],
  [
    "through the module object, under a parameter of the loader's name",
    'export const load = (require) => module.require(other);',
    'module.require(other)',
  ],
  [
    "as an import, under a parameter of the loader's name",
    'export const load = (require) => import(other);',
    'import(other)',
  ],
];

/**
 * What the record itself makes of a source, with nothing standing in front of it. The comment
 * appended is a use the scan cannot rule out and the parse does not read.
 */
function recorded(source: string): number {
  return dynamicLoadsOf('entry.js', `${source}\n/* require.resolve */\n`).length;
}

describe('the text marks of a use of the loader', () => {
  it.each(REPORTED)('sends %s to be parsed', (_name, source) => {
    expect(mayHoldDynamicLoad(source)).toBe(true);
  });

  it.each(PARSED_ANYWAY)('sends %s to be parsed rather than guess', (_name, source) => {
    expect(mayHoldDynamicLoad(source)).toBe(true);
  });

  it.each(NOT_REPORTED)('does not parse %s', (_name, source) => {
    expect(mayHoldDynamicLoad(source)).toBe(false);
  });
});

/**
 * The scan decides which modules are never parsed, so it is held to the record it stands in front
 * of: a module it lets through must be one the record finds nothing in.
 */
describe('the scan against the record it stands in front of', () => {
  it.each(NOT_REPORTED)('lets through only what the record finds nothing in: %s', (_n, source) => {
    expect(recorded(source)).toBe(0);
  });

  it.each(REPORTED)('is asked of sources the record does report: %s', (_name, source) => {
    expect(recorded(source)).toBeGreaterThan(0);
  });

  it('reports through the scan what it reports without it', () => {
    for (const cases of [REPORTED, NOT_REPORTED, PARSED_ANYWAY, BOUND, MADE]) {
      for (const [, source] of cases) {
        expect(dynamicLoadsOf('entry.js', source)).toHaveLength(recorded(source));
      }
    }
  });
});

describe('a `require` the module binds itself', () => {
  it.each(BOUND)('is not the loader as %s', (_name, source) => {
    expect(dynamicLoadsOf('entry.js', source)).toStrictEqual([]);
  });

  it.each(MADE)('is a loader where the module makes one %s', (_name, source) => {
    expect(dynamicLoadsOf('entry.js', source).map((load) => load.text)).toContain('require(name)');
  });

  it.each(OUT_OF_REACH)('leaves the loader what it is %s', (_name, source, text) => {
    expect(dynamicLoadsOf('entry.js', source).map((load) => load.text)).toStrictEqual([text]);
  });
});

/** What Rolldown calls the loader a CommonJS module has in a bundle of ES modules. */
describe('a `require` a bundle of ES modules makes', () => {
  it('is the loader of the modules in it', () => {
    const source = 'module.exports = (name) => [__require("node:fs"), __require$1(name)];';

    expect(dynamicLoadsInModule('entry.js', source).map((load) => load.text)).toStrictEqual([
      'require(name)',
    ]);
  });

  it('checks the argument passed to the loader a split chunk gets from Rolldown', () => {
    const source = `const events = (/* @__PURE__ */ __require())("events");
    function load(name) { return (/* @__PURE__ */ __require$1())(name); }
    try { (/* @__PURE__ */ __require())(other); } catch {}`;

    expect(dynamicLoadsInModule('entry.js', source)).toStrictEqual([
      { file: 'entry.js', line: 2, text: '(require)(name)', guarded: false },
      { file: 'entry.js', line: 3, text: '(require)(other)', guarded: true },
    ]);
  });

  it('still reports a loader passed to another function', () => {
    const source = 'wrap(/* @__PURE__ */ __require())("events");';

    expect(dynamicLoadsInModule('entry.js', source)).toHaveLength(1);
  });

  it('is a module’s own where esbuild wrote it one', () => {
    const source = `var __require = ((load) => load)((name) => { throw new Error(name); });
    export const load = (name) => __require(name);`;

    expect(dynamicLoadsInModule('entry.js', source)).toStrictEqual([]);
  });
});
