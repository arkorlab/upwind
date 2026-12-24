/**
 * Whether a module's source could hold anything the native analysis looks for, read off its text.
 *
 * The analysis parses a module, resolves every scope in it and walks it, and it is asked of every
 * module that mentions one of a few words. The words are common: `process` is in most of a server,
 * `.node` ends `process.versions.node`, and Next.js's own bundled runtimes — the largest modules a
 * Function is built from — mention both. Once a route's trace lists a native binary, which Next.js
 * does for `sharp` beside any route that draws an image with `next/og`, nearly all of the Function
 * is parsed and resolved to learn that none of it loads anything.
 *
 * What the analysis can act on is narrower than the words, and each thing it acts on leaves a mark
 * in the text that is cheap to look for:
 *
 * - a native file is loaded by a `require` or an import whose source is a string ending `.node`;
 * - a loader package, or `worker_threads`, or `process` as a module, is named by a string that is
 *   exactly its name;
 * - `process.dlopen` is reached by that name, or through `process[…]`, or through another name
 *   `process` was given in a declaration.
 *
 * A module with none of those marks holds nothing the analysis would mark or refuse, and is not
 * parsed. Everything here errs toward the analysis: a mark is taken for the thing wherever the text
 * cannot rule it out, and a module that spells any character of those names with an escape — which
 * no source written by hand does — is always analysed, so that what a string or an identifier
 * says is what its text says.
 *
 * It is a scan of what the analysis parses, and so is not asked of a module that is lowered first
 * (`isLoweredBeforeAnalysis`): an `enum` of `'./addon.no' + 'de'` is a native file's name in the
 * code that comes of it, and in no text of its source.
 */

import { spellsByEscape, withoutIdleEscapes } from './escaped-text.ts';
import { followsAnotherName } from './prose.ts';

const PROCESS = 'process';
/** The characters the names below, and the analysis's own markers, are written with. */
const NAME_CHARACTERS = /[A-Za-z_.:-]/u;
const NATIVE_SUFFIX = '.node';
const QUOTES = new Set(['"', "'", '`']);
/** Strings that are, whole, the name of something the analysis starts from. */
const NAMED = /["'`](?:bindings|node-gyp-build|(?:node:)?worker_threads|(?:node:)?process)["'`]/u;
const WORD = /[\w$]/u;
/** What a native file is loaded by: `require(…)`, `import(…)`, `import.defer(…)`, `import.source(…)`. */
const LOADERS: ReadonlySet<string> = new Set(['defer', 'import', 'require', 'source']);
/** How far back an opening quote or a callee is looked for before the answer is "it could be". */
const REACH = 4096;

function isWord(character: string | undefined): boolean {
  return character !== undefined && WORD.test(character);
}

/** The index of the last character before `at` on its line that is not a blank, or -1. */
function before(source: string, at: number): number {
  let index = at - 1;
  while (source[index] === ' ' || source[index] === '\t') index -= 1;
  return index;
}

/** The identifier that ends at `end`, inclusive, or an empty string where none does. */
function wordEndingAt(source: string, end: number): string {
  let start = end;
  while (start >= 0 && isWord(source[start])) start -= 1;
  return source.slice(start + 1, end + 1);
}

/**
 * Whether the string that closes at `close` could be the source of a `require` or an import.
 *
 * It cannot where it is an argument of a call to some other name — `Symbol.for("….node")` — which
 * is the one shape ruled out, and only on one line, since a line before it may end in a comment. A
 * string that follows `from` or `import`, one whose opening cannot be found nearby, and one with
 * anything unexpected before it, a comment among them, all could.
 */
function couldBeLoaded(source: string, close: number): boolean {
  const quote = source[close];
  let open = close - 1;
  const limit = Math.max(0, close - REACH);
  while (open >= limit && source[open] !== quote) {
    // A string in quotes ends with its line; a template that holds an expression is not a string.
    if (quote !== '`' && source[open] === '\n') return true;
    if (quote === '`' && source[open] === '{' && source[open - 1] === '$') return true;
    open -= 1;
  }
  if (open < limit) return true;
  const parenthesis = before(source, open);
  if (source[parenthesis] !== '(') return true;
  const callee = wordEndingAt(source, before(source, parenthesis));
  return callee === '' || LOADERS.has(callee);
}

function loadsNativeFile(source: string): boolean {
  for (
    let at = source.indexOf(NATIVE_SUFFIX);
    at !== -1;
    at = source.indexOf(NATIVE_SUFFIX, at + 1)
  ) {
    const close = at + NATIVE_SUFFIX.length;
    if (QUOTES.has(source[close] ?? '') && couldBeLoaded(source, close)) return true;
  }
  return false;
}

/** After `process`: a member it names. `process.dlopen` is found by its own name. */
const NAMED_MEMBER = /\??\.[A-Za-z_$]/uy;
/** After `process`: an operator that makes it an operand, and so not the value of anything. */
const OPERATOR = /[ \t]*(?:[=!]==?(?!=)|&&|\|\||\?(?!\.)|-(?!-))/uy;
/** After `typeof process`: the comparison a minifier writes for `!== 'undefined'`. */
const COMPARED = /[ \t]*[<>][ \t]*["'`]/uy;
const TYPEOF_BEFORE = /(?<![\w$.])typeof[ \t]+$/u;
const TYPEOF_REACH = 16;

function matchesAt(pattern: RegExp, source: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(source);
}

/**
 * Whether the `process` at `at` is one of the uses the analysis does not follow. It follows a
 * member it cannot name (`process[key]`) and the whole value another name is declared with, and
 * both can be written many ways: in parentheses, past a comment, over lines. So it is the harmless
 * uses that are told here, and any other is taken to be one it follows.
 */
function isHarmless(source: string, at: number): boolean {
  const end = at + PROCESS.length;
  // Part of a longer word, or the name of a member of something else; `...process` is neither.
  if (isWord(source[at - 1]) || isWord(source[end])) return true;
  if (source[at - 1] === '.' && source[at - 2] !== '.') return true;
  if (matchesAt(NAMED_MEMBER, source, end) || matchesAt(OPERATOR, source, end)) return true;
  if (followsAnotherName(source, at)) return true;
  return (
    matchesAt(COMPARED, source, end) &&
    TYPEOF_BEFORE.test(source.slice(Math.max(0, at - TYPEOF_REACH), at))
  );
}

function usesProcess(source: string): boolean {
  for (let at = source.indexOf(PROCESS); at !== -1; at = source.indexOf(PROCESS, at + 1)) {
    if (!isHarmless(source, at)) return true;
  }
  return false;
}

export function mayHoldNativeOperation(source: string): boolean {
  // What a string says; an identifier has no such escapes, and `process` is read as it is written.
  const spoken = withoutIdleEscapes(source);
  return (
    spoken.includes('dlopen') ||
    NAMED.test(spoken) ||
    loadsNativeFile(spoken) ||
    usesProcess(source) ||
    spellsByEscape(source, NAME_CHARACTERS)
  );
}
