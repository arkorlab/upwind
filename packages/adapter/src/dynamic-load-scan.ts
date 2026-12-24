/**
 * Whether a module's code could hold a use of the loader `dynamic-loads.ts` reports, read off its
 * text.
 *
 * That record is made by parsing every module rendered into a chunk and walking it, and Next.js's
 * bundled runtimes — a megabyte each — are parsed whole to find that they hold none. What the
 * record reports is narrow, though, and every case of it starts at one of two words: the
 * identifier `require`, or an `import(`. Most of what a server does with them is exactly what is
 * not reported: a `require` of one module's name, a look at the loader (`typeof require`), a
 * property read off it that resolves nothing, and a method that some other object happens to call
 * `require`. Each of those can be told from the characters around the word.
 *
 * So each place the text says `require` or `import` is looked at, and the module is parsed unless
 * every one of them is one of those shapes. Anything else — the loader called with something
 * computed, kept, passed on, read through a computed member, a module object's own loader, a
 * comment or an escape where one of the shapes would be — is left to the parse, which decides. A
 * word inside a string or a pattern is looked at as if it were code, which can only send a module
 * that holds nothing to be parsed.
 */
import { spellsByEscape } from './escaped-text.ts';
import { followsAnotherName } from './prose.ts';

const WORD = /[\w$]/u;
const SPACE = /\s/u;
const IDENTIFIER_CHARACTERS = /[A-Za-z_$]/u;
/** The properties of the loader that resolve nothing (`PASSIVE_PROPERTIES` in `dynamic-loads.ts`). */
const PASSIVE =
  /^\.(?:cache|extensions|length|main|name|toString)(?=[\s!%&()*+,\-./:;<=>?[\]^{|}~]|$)/u;
/** After `typeof require`: what leaves it the whole of what is looked at, and not `++`, a call or `<!--`. */
const LOOKED_AT = /^(?:[!&),:;=>\]|}]|<(?!!)|\?(?!\.)|\+(?!\+)|-(?!-)|$)/u;
/** `import.meta`, and not `import.defer(…)`, which loads. */
const IMPORT_META = /^\.\s*meta(?=[\s!%&()*+,\-./:;<=>?[\]^{|}~]|$)/u;
const LINE_END = /[\n\r\u{2028}\u{2029}]/u;
/** What a comment that ends with its line may begin with: a script has HTML's two, and `#!`. */
const LINE_COMMENT = /\/\/|<!--|-->|#!/u;
/** The words before `.require` that make it a module object's own loader. */
const MODULE_OBJECTS: ReadonlySet<string> = new Set(['main', 'mainModule', 'module']);
/** One module's name and nothing else: a string with no escape in it, then the end of the argument. */
const ONE_NAME = /^\(\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*[),]/u;

function isWord(character: string | undefined): boolean {
  return character !== undefined && WORD.test(character);
}

/**
 * The index of the last character before `at` that is not white space, or -1 — and -1 too where a
 * line was crossed that could end in a comment, since what is before a comment is not what is
 * before the word.
 */
function before(source: string, at: number): number {
  let index = at - 1;
  while (index >= 0 && SPACE.test(source[index] ?? '')) {
    if (LINE_END.test(source[index] ?? '')) {
      let start = index;
      while (start > 0 && !LINE_END.test(source[start - 1] ?? '')) start -= 1;
      if (LINE_COMMENT.test(source.slice(start, index))) return -1;
    }
    index -= 1;
  }
  return index;
}

/** The index of the first character at or after `at` that is not white space. */
function after(source: string, at: number): number {
  let index = at;
  while (SPACE.test(source[index] ?? '')) index += 1;
  return index;
}

/** The identifier that ends at `end`, inclusive, or an empty string where none does. */
function wordEndingAt(source: string, end: number): string {
  let start = end;
  while (start >= 0 && isWord(source[start])) start -= 1;
  return source.slice(start + 1, end + 1);
}

/** Whether `.require`, with its dot at `dot`, is read off something that is not a module object. */
function isOrdinaryMethod(source: string, dot: number): boolean {
  // A spread (`...require`) is the loader itself, handed on.
  if (source[dot - 1] === '.') return false;
  let end = before(source, dot);
  if (source[end] === '?') end = before(source, end);
  const object = wordEndingAt(source, end);
  // The dot of `1.` is the number's own, and what comes after it is another statement.
  return /^\D/u.test(object) && !MODULE_OBJECTS.has(object);
}

/**
 * Whether `word`, which ends at `end`, is the operator, and not a member that goes by its name:
 * not after a dot, nor where a comment could stand between it and one.
 */
function isTypeof(source: string, end: number, word: string): boolean {
  if (word !== 'typeof') return false;
  const start = end - word.length + 1;
  const previous = before(source, start);
  return previous === -1 ? start === 0 : source[previous] !== '.' && source[previous] !== '/';
}

/** Whether the `require` that starts at `at` is one of the uses the record leaves out. */
function isPlainRequire(source: string, at: number): boolean {
  const previous = before(source, at);
  // Where a comment could stand before the word, nothing is known of what it follows.
  if (previous === -1 ? at > 0 : source[previous] === '/') return false;
  if (source[previous] === '.') return isOrdinaryMethod(source, previous);
  const word = wordEndingAt(source, previous);
  if (followsAnotherName(source, at)) return true;
  const rest = source.slice(after(source, at + 'require'.length));
  // The first key of an object or a pattern, or a label, names something and reads nothing. Only
  // the first: after a comma it may be the last of a `case`'s values, which reads the loader.
  if (rest.startsWith(':') && source[previous] === '{') return true;
  if (rest.startsWith('(')) return word !== 'new' && ONE_NAME.test(rest);
  if (rest.startsWith('.')) return PASSIVE.test(rest);
  return isTypeof(source, previous, word) && LOOKED_AT.test(rest);
}

/** Whether the `import` that starts at `at` is anything but an `import()` of something computed. */
function isPlainImport(source: string, at: number): boolean {
  const rest = source.slice(after(source, at + 'import'.length));
  // A comment may stand before a parenthesis, for all this reads.
  if (/^(?:\/|<!--|-->)/u.test(rest)) return false;
  if (rest.startsWith('.')) return IMPORT_META.test(rest);
  return !rest.startsWith('(') || ONE_NAME.test(rest);
}

function everyUseIsPlain(
  source: string,
  word: string,
  plain: (source: string, at: number) => boolean,
): boolean {
  for (let at = source.indexOf(word); at !== -1; at = source.indexOf(word, at + 1)) {
    // A longer word that contains this one is another name.
    if (isWord(source[at - 1]) || isWord(source[at + word.length])) continue;
    if (!plain(source, at)) return false;
  }
  return true;
}

export function mayHoldDynamicLoad(source: string): boolean {
  return (
    !everyUseIsPlain(source, 'require', isPlainRequire) ||
    !everyUseIsPlain(source, 'import', isPlainImport) ||
    spellsByEscape(source, IDENTIFIER_CHARACTERS)
  );
}
