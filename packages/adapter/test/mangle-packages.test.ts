import { describe, expect, it } from 'vitest';

import { manglerGetsWrong } from '../src/mangle-packages.ts';

/** An ES module, as the runtime is: strict, and with an export to say so. */
function moduleWith(code: string): string {
  return `export function run(code, error, key) { ${code} }\n`;
}

describe('whether the mangler renames a module wrongly', () => {
  // Most modules are told by their text, without the syntax tree: every spelling there is of what
  // it gets wrong has to be in that text.
  it.each([
    ['a direct eval', 'return eval(code);'],
    ['one in parentheses', 'return (eval)(code);'],
    ['one with a comment before its call', 'return eval /* direct */ (code);'],
    ['one spelled with an escape', String.raw`return \u0065val(code);`],
    ['one spelled with a code point', String.raw`return ev\u{61}l(code);`],
    ['one spelled with a code point and zeros', String.raw`return eva\u{0006C}(code);`],
    ['a catch that takes its parameter apart', 'try { run(); } catch ({ [key]: a }) { let key; }'],
    ['one without spaces', 'try{run()}catch({message:a}){}'],
    ['one that takes a list apart', 'try { run(); } catch ([first]) {}'],
    ['one on another line', 'try { run(); } catch\n(\n{ message }) {}'],
    ['one after a comment', 'try { run(); } catch /* it */ ({ message }) {}'],
    ['one with a comment in it', 'try { run(); } catch (/* it */ { message }) {}'],
    ['one with a line comment in it', 'try { run(); } catch ( // it\n { message }) {}'],
  ])('says so of %s', (_name, code) => {
    expect(manglerGetsWrong('/runtime.js', moduleWith(code))).toBe(true);
  });

  it.each([
    ['nothing of the kind', 'return code + error;'],
    ['an indirect eval', 'return (0, eval)(code);'],
    ['a method of that name', 'return code.eval(error);'],
    ['a longer name with it', 'return revalidate(evaluate, error);'],
    ['a catch that names its error', 'try { run(); } catch (error) { return error; }'],
    ['one that names none', 'try { run(); } catch { return error; }'],
    ['one with a comment and a name', 'try { run(); } catch (/* it */ error) { return error; }'],
    ['a rejection handler', 'return error.catch(({ message }) => message);'],
    ['a function in a block, strict here', 'if (code) { function inner() {} }'],
  ])('says nothing of %s', (_name, code) => {
    expect(manglerGetsWrong('/runtime.js', moduleWith(code))).toBe(false);
  });

  it('reads sloppy code to its end, whose functions in blocks are renamed wrongly', () => {
    const inBlock = 'function run(code) { if (code) { function inner() {} } }\n';

    expect(manglerGetsWrong('/runtime.js', inBlock)).toBe(true);
    expect(manglerGetsWrong('/runtime.js', `'use strict';\n${inBlock}`)).toBe(false);
  });
});
