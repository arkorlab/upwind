/**
 * Whether a word in a source is prose: part of a sentence in a string or a comment, not code.
 *
 * Two names side by side on one line are not a program in any syntax a module is written in, so a
 * word that directly follows another, "utilities require that…", is read by a person and never
 * run. A keyword before it is another matter, since most may stand before an expression.
 */

/** Every word that may stand directly before an expression, a type, or a name being declared. */
const KEYWORDS: ReadonlySet<string> = new Set(
  `abstract accessor as asserts async await break case catch class const continue debugger declare
  default defer delete do else enum export extends false finally for from function get global if
  implements import in infer instanceof interface is keyof let module namespace new null of out
  override package private protected public readonly return satisfies set source static super
  switch this throw true try type typeof unique using var void while with yield`.split(/\s+/u),
);
/** The word before, with only blanks between: a line's end between two names may end a statement. */
const WORD_BEFORE = /(?<![\w$.])[A-Za-z][\w$]*(?=[ \t]+$)/u;
/** Longer than any keyword and the blanks after it: past this, it is no keyword. */
const REACH = 64;

export function followsAnotherName(source: string, at: number): boolean {
  if (source[at - 1] !== ' ' && source[at - 1] !== '\t') return false;
  const word = WORD_BEFORE.exec(source.slice(Math.max(0, at - REACH), at))?.[0];
  return word !== undefined && !KEYWORDS.has(word);
}
