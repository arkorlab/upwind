import { parseAst } from 'rolldown/parseAst';
import { describe, expect, it } from 'vitest';

import { dynamicLoadsOf } from '../src/dynamic-loads.ts';
import { spellsByEscape } from '../src/escaped-text.ts';

const LETTERS = /[A-Za-z]/u;

describe('whether a text spells a character by an escape', () => {
  it.each([
    ['a hexadecimal escape', String.raw`"\x41"`],
    ['a Unicode escape', String.raw`"\u0041"`],
    ['a braced escape', String.raw`"\u{41}"`],
    ['a braced escape with zeros before it', String.raw`"\u{000041}"`],
    ['an octal escape', String.raw`"\101"`],
    ['a string carried over a line', '"a\\\nb"'],
    ['an escape after an escaped backslash', String.raw`"\\\x41"`],
  ])('says so of %s', (_name, source) => {
    expect(spellsByEscape(source, LETTERS)).toBe(true);
  });

  it.each([
    ['no escape', '"A"'],
    ['an escape of another character', String.raw`"\u2028\x00\0\n"`],
    ['the last code point', String.raw`"\u{10ffff}"`],
    ['an escaped backslash before what would be one', String.raw`"\\x41"`],
    ['a pattern whose escape is no number', String.raw`/\u/; /\xzz/;`],
    ['a path in a comment', String.raw`/* C:\users\x */`],
  ])('says nothing of %s', (_name, source) => {
    expect(spellsByEscape(source, LETTERS)).toBe(false);
  });

  // Each is a program, and each reads as a number `String.fromCodePoint` throws on.
  it.each([
    ['a pattern repeating a letter', String.raw`x = /\u{123456}/;`],
    ['a pattern with a negative number in braces', String.raw`x = /\u{-1}/;`],
    ['a pattern with a negative number', String.raw`x = /\x-1/;`],
    ['a comment', String.raw`/* \u{ffffffff} */ x = 1;`],
    ['a comment that never closes the brace', String.raw`/* \u{fffffff */ x = 1;`],
  ])('leaves %s to the parser rather than throw', (_name, source) => {
    expect(() => parseAst(source)).not.toThrow();
    expect(spellsByEscape(source, LETTERS)).toBe(true);
    expect(dynamicLoadsOf('entry.js', source)).toStrictEqual([]);
  });
});
