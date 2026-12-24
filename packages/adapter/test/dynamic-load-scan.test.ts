import { describe, expect, it } from 'vitest';

import { mayHoldDynamicLoad } from '../src/dynamic-load-scan.ts';
import { dynamicLoadsOf } from '../src/dynamic-loads.ts';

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
  ['an import after an HTML-like comment', 'load = () => import\n--> here\n(name);'],
  ['an import with a comment inside', 'export const load = () => import(/* here */ name);'],
  ['an import of a name added to', 'export const load = () => import("./a" + name);'],
  ['the loader after a name on the line before', 'const load = name\nrequire(name);'],
  ['the loader after a keyword', 'module.exports = function () { return require; };'],
  ['the loader declared', 'var require = other; module.exports = require;'],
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
  ['the loader after a number that ends in a dot', 'load = 1.\nrequire;'],
  ['the loader after a member named typeof', 'loader.typeof\nrequire = other;'],
  ['the loader after such a member, past a comment', 'loader?. // the\ntypeof\nrequire;'],
  ['the loader after such a member, past a short one', 'loader./* the */typeof\nrequire;'],
  ['the loader after a line that names an interpreter', '#!node typeof\nrequire;'],
  ['the loader after an HTML-like comment', 'load = <!-- typeof\nrequire;'],
  ["a module object's loader, after one", 'module\n--> the\n.require("x");'],
  ['the resolver looked at, after one', 'typeof require <!-- the\n.resolve;'],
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
    for (const cases of [REPORTED, NOT_REPORTED, PARSED_ANYWAY]) {
      for (const [, source] of cases) {
        expect(dynamicLoadsOf('entry.js', source)).toHaveLength(recorded(source));
      }
    }
  });
});
