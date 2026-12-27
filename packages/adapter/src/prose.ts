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
const WORD = /[\w$]/u;

/** Whether the word before `at`, with only blanks between, is a name: a line's end may end code. */
export function followsAnotherName(source: string, at: number): boolean {
  let end = at;
  while (source[end - 1] === ' ' || source[end - 1] === '\t') end -= 1;
  if (end === at) return false;
  let start = end;
  while (WORD.test(source[start - 1] ?? '')) start -= 1;
  const word = source.slice(start, end);
  // A member (`a.of`) is a value whatever it is called, and a digit begins a number.
  return /^[A-Za-z]/u.test(word) && source[start - 1] !== '.' && !KEYWORDS.has(word);
}
