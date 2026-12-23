/**
 * Whether a source says some character by an escape rather than by writing it.
 *
 * A scan that looks for a name in the text of a module — `native-source-scan.ts`,
 * `dynamic-load-scan.ts` — sees what the text shows. A string can hold a name the text does not
 * show (`'.no\x64e'`), and so can an identifier (`\u0072equire`), and a string carried over a
 * line break splits one. No source written by hand does any of that to the names those scans look
 * for, so a source that does is not scanned at all: it goes to the analysis, which reads what the
 * text means.
 */

/** What stands between the braces of `\u{…}` where it is an escape. */
const BRACED = /\{(?<digits>[0-9A-F]+)\}/iuy;
const HEX = 16;
const OCTAL = 8;
/** How many digits each kind of escape is written with: `\x41`, `\u0041`, `\101`. */
const HEX_DIGITS = 2;
const UNICODE_DIGITS = 4;
const OCTAL_DIGITS = 3;
/** What ends a line, and what a string may be carried over by a backslash before it. */
const LINE_END = /[\n\r\u{2028}\u{2029}]/u;
/** Every name character a backslash changes nothing about: not `\n`, `\t`, `\x`, `\u` and the rest. */
const SPELLS_ITSELF = /[A-Zac-eg-mo-qswyz_.:-]/u;
/** The last code point there is; `String.fromCodePoint` throws past it. */
const LAST_CODE_POINT = 0x10_ff_ff;
const NOT_A_CHARACTER = -1;

/** The code point an escape that starts at `at` (after its backslash) names, where it is one. */
function escapedCodePoint(source: string, at: number): number | undefined {
  const kind = source[at];
  if (kind === 'x') return Number.parseInt(source.slice(at + 1, at + 1 + HEX_DIGITS), HEX);
  if (kind === 'u' && source[at + 1] === '{') {
    BRACED.lastIndex = at + 1;
    const digits = BRACED.exec(source)?.groups?.['digits'];
    // Braces that hold no number are no escape: a pattern's or a comment's, for the parser to read.
    return digits === undefined ? NOT_A_CHARACTER : Number.parseInt(digits, HEX);
  }
  if (kind === 'u') return Number.parseInt(source.slice(at + 1, at + 1 + UNICODE_DIGITS), HEX);
  const octal = /^[0-7]{1,3}/u.exec(source.slice(at, at + OCTAL_DIGITS))?.[0];
  return octal === undefined ? undefined : Number.parseInt(octal, OCTAL);
}

/**
 * Whether `source` spells a character `characters` matches by an escape, or carries a string over
 * a line. An escaped backslash is two characters and spells nothing.
 *
 * Also where an escape reads as a number no character has. No string can hold one, but a comment
 * can, and so can a pattern without the `u` flag, where `\u{123456}` is a `u` repeated and `\x-1`
 * three characters: what such a text means is the parser's to say, and is not guessed at here.
 */
export function spellsByEscape(source: string, characters: RegExp): boolean {
  for (let at = source.indexOf('\\'); at !== -1; at = source.indexOf('\\', at + 2)) {
    if (LINE_END.test(source[at + 1] ?? '')) return true;
    const code = escapedCodePoint(source, at + 1);
    if (code === undefined || Number.isNaN(code)) continue;
    if (code < 0 || code > LAST_CODE_POINT) return true;
    if (characters.test(String.fromCodePoint(code))) return true;
  }
  return false;
}

/**
 * `source` with every backslash taken out that changes nothing about the character after it: in a
 * string `\d` is `d`, so `'./addon.no\de'` names a native file. Patterns are full of such pairs and
 * mean something else by them, which is why a text that holds one is not sent to the parser for
 * it, and is only read again with its strings as they are spoken.
 */
export function withoutIdleEscapes(source: string): string {
  if (!source.includes('\\')) return source;
  // In pairs from the left, so that an escaped backslash is passed over whole.
  return source.replaceAll(/\\([\s\S])/gu, (pair: string, character: string) =>
    SPELLS_ITSELF.test(character) ? character : pair,
  );
}
