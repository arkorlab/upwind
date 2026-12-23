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
 */

const PROCESS = 'process';
const NATIVE_SUFFIX = '.node';
const QUOTES = new Set(['"', "'", '`']);
/** Strings that are, whole, the name of something the analysis starts from. */
const NAMED = /["'`](?:bindings|node-gyp-build|(?:node:)?worker_threads|(?:node:)?process)["'`]/u;
const WORD = /[\w$]/u;
const SPACE = /\s/u;
/** How far back an opening quote or a callee is looked for before the answer is "it could be". */
const REACH = 4096;
const HEX = 16;
const OCTAL = 8;
/** How many digits each kind of escape is written with: `\x41`, `\u0041`, `\101`. */
const HEX_DIGITS = 2;
const UNICODE_DIGITS = 4;
const OCTAL_DIGITS = 3;

function isWord(character: string | undefined): boolean {
  return character !== undefined && WORD.test(character);
}

/** The index of the last character before `at` that is not white space, or -1. */
function before(source: string, at: number): number {
  let index = at - 1;
  while (index >= 0 && SPACE.test(source[index] ?? '')) index -= 1;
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
 * is the one shape ruled out. A string that follows `from` or `import`, one whose opening cannot be
 * found nearby, and one with anything unexpected before it, a comment among them, all could.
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
  return callee === '' || callee === 'require' || callee === 'import';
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

/** Whether the `process` at `at` ends an initializer: `= process` and then nothing more of it. */
function isAliased(source: string, at: number): boolean {
  let index = before(source, at);
  while (source[index] === '(') index = before(source, index);
  if (source[index] !== '=' || '=!<>'.includes(source[index - 1] ?? '')) return false;
  let after = at + PROCESS.length;
  for (;;) {
    const character = source[after];
    // The end of the text or of the line ends a statement; so may a comment, for all this reads.
    if (character === undefined || character === '\n' || character === '/') return true;
    if (character !== ')' && !SPACE.test(character)) return ',;}]'.includes(character);
    after += 1;
  }
}

/**
 * Whether `process` is used any way the analysis follows: as the object of a member it cannot name
 * (`process[key]`, and `process?.[key]`), or as the whole value another name is declared with.
 * `process.env`, `typeof process`, a property that happens to be called `process` and a longer
 * word that contains it are none of those; `process.dlopen` is, and is found by its own name.
 */
function usesProcess(source: string): boolean {
  for (let at = source.indexOf(PROCESS); at !== -1; at = source.indexOf(PROCESS, at + 1)) {
    const end = at + PROCESS.length;
    if (isWord(source[at - 1]) || isWord(source[end]) || source[at - 1] === '.') continue;
    let after = end;
    while (SPACE.test(source[after] ?? '')) after += 1;
    const next = source[after];
    // A comment may stand before a bracket, for all this reads.
    if (next === '[' || next === '/' || (next === '?' && source[after + 1] === '.')) return true;
    if (isAliased(source, at)) return true;
  }
  return false;
}

/** The characters the names above, and the analysis's own markers, are written with. */
function spellsName(code: number): boolean {
  const character = String.fromCodePoint(code);
  return /[A-Za-z_.:-]/u.test(character);
}

/** The code point an escape that starts at `at` (after its backslash) names, where it is one. */
function escapedCodePoint(source: string, at: number): number | undefined {
  const kind = source[at];
  if (kind === 'x') return Number.parseInt(source.slice(at + 1, at + 1 + HEX_DIGITS), HEX);
  if (kind === 'u' && source[at + 1] === '{')
    return Number.parseInt(source.slice(at + 2, source.indexOf('}', at)), HEX);
  if (kind === 'u') return Number.parseInt(source.slice(at + 1, at + 1 + UNICODE_DIGITS), HEX);
  const octal = /^[0-7]{1,3}/u.exec(source.slice(at, at + OCTAL_DIGITS))?.[0];
  return octal === undefined ? undefined : Number.parseInt(octal, OCTAL);
}

/**
 * Whether the text spells a character of one of those names any way but by writing it: an escape
 * in a string or an identifier, or a string carried over a line. Text that does can say a name
 * without showing it, so it is left to the analysis, which reads what the text means.
 */
function hidesName(source: string): boolean {
  for (let at = source.indexOf('\\'); at !== -1; at = source.indexOf('\\', at + 2)) {
    const next = source[at + 1];
    if (next === '\n' || next === '\r') return true;
    const code = escapedCodePoint(source, at + 1);
    if (code !== undefined && !Number.isNaN(code) && spellsName(code)) return true;
  }
  return false;
}

export function mayHoldNativeOperation(source: string): boolean {
  return (
    source.includes('dlopen') ||
    NAMED.test(source) ||
    loadsNativeFile(source) ||
    usesProcess(source) ||
    hidesName(source)
  );
}
